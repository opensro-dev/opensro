/*
===========================================================================

run.mjs - `pnpm local`: the whole game on localhost, one command

Builds the Agent and one GameWorld, provisions the development world
(the existing sro-bootstrap-development), and runs both plus the Vite
dev server as plain child processes. No Nomad: the deployment contract
the processes actually read is environment plus the bootstrap state
under the local world root, and this runner supplies both. The world
(accounts, characters, cluster identity) has one home for every
checkout - the main checkout's apps/server/.state, or the directory
SRO_LOCAL_STATE_ROOT names (worldRoot.mjs) - so a run from a git
worktree plays the same characters instead of booting an empty second
world. The binaries and the minted identity stay with the checkout
that runs, under its own apps/server/.state/local. The workload
identity the GameWorld shows the Agent (a Nomad JWT in production) is
minted locally instead: the runner holds a development Ed25519 key
under .state/local, serves its JWKS on loopback, and rewrites the
GameWorld's identity file as the token ages.

Settings live in apps/server/config/local.env. Stopping is graceful
where the OS allows it: the children share this console, so a real
Ctrl+C reaches them directly and each closes its own store; POSIX
stops forward SIGTERM. A programmatic stop (the runner's stdin
closing under a harness, as the smoke test does) has no targeted
console signal on Windows - a CTRL_BREAK broadcast hits every process
on the console, parent shells included - so there it kills each
child's tree instead, GameWorld first. Either way nothing is left
orphaned: whatever is still alive after the grace period is killed.

`pnpm local --doctor` names every missing prerequisite and its fix;
`pnpm local --reset` moves the local world aside (never deletes) and
starts fresh.

Three stops name their own fix instead of dying inside a child (#3081):
the runner upgrades a local authority left behind by a schema bump
(the offline upgrader keeps its own copy and the run names it, never
for a schema its own validator refuses); the doctor compares the
assets the client requires at startup against the published pack
manifest, not just the directory's existence; and a stdin close before
ready says it was stdin, not a process that "never became ready". A
fourth: the world records the game-data bundle it was written with
(the server stamps its store at boot), and the runner resolves the
GameWorld's data root from that record - a recorded bundle that is
gone is refused by name before any child starts, instead of the
GameWorld dying on a stored row the loaded bundle does not serve
(#5771).

===========================================================================
*/

import { spawn, spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { prioritizeLocalWorld } from "./world-priority.mjs";
import {
	failStartup,
	installStopHandlers,
	prefixOutput,
	startChild,
	stopAnnouncement,
	waitReady,
	watchChildren
} from "./children.mjs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
	authorityDirFor,
	backupStamp,
	recordedGameDataRoot,
	unpublishedStartupAssets,
	upgradeLocalAuthority
} from "./preboot.mjs";
import { countWorldCharacters, describeWorld, resolveLocalWorldRoot } from "./worldRoot.mjs";
import { resolveServerGameDataRoot } from "../build/world/paths.mjs";
import { resolveGeneratedRoot, resolveMainCheckout } from "../lib/generatedRoot.mjs";
import { sharedCacheEnvironment } from "../lib/goEnvironment.mjs";

const repoRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", ".." );
const clientRoot = path.join( repoRoot, "apps", "client-next" );
const serverRoot = path.join( repoRoot, "apps", "server" );
const configDir = path.join( serverRoot, "config" );
// This checkout's own products: the binaries built from its sources and
// the identity minted for one run.
const checkoutStateDir = path.join( serverRoot, ".state" );
const localStateDir = path.join( checkoutStateDir, "local" );
const binDir = path.join( localStateDir, "bin" );
// The world every checkout shares (worldRoot.mjs).
const worldRoot = resolveLocalWorldRoot( repoRoot );
const clusterStateDir = path.join( worldRoot, "cluster" );
const shardStateRoot = path.join( worldRoot, "shards" );
const backupsDir = path.join( worldRoot, "backups" );
const catalogPath = path.join( configDir, "shards.json" );
const localEnvPath = path.join( configDir, "local.env" );
const devAccountPath = path.join( configDir, "dev-account.env" );
const exeSuffix = process.platform === "win32" ? ".exe" : "";

// The browser client's port when local.env names none (LOCAL_CLIENT_PORT).
// The Agent's own default origins name this port, so a run on it sets
// no origin list.
const DEFAULT_CLIENT_PORT = 5180;
const MIN_CLIENT_PORT = 1024;
const MAX_CLIENT_PORT = 65535;
const tokenLifetimeMs = 2 * 60 * 60_000;
const tokenRefreshMs = 30 * 60_000;
// What --reset asks the person to type before it moves a world aside.
const resetWord = "reset";

/*
================
main
================
*/
async function main() {
	const args = process.argv.slice( 2 );
	if ( args.length > 1 || (args.length === 1 && args[0] !== "--reset" && args[0] !== "--doctor") ) {
		console.error( "usage: pnpm local [--reset | --doctor]" );
		process.exit( 2 );
	}
	const settings = loadSettings();
	if ( args[0] === "--doctor" ) {
		process.exit( await doctor( settings, true ) === 0 ? 0 : 1 );
	}
	if ( args[0] === "--reset" ) {
		await resetWorld( settings );
	}
	if ( await doctor( settings, false ) !== 0 ) {
		console.error( "pnpm local: fix the above, or run `pnpm local --doctor` any time." );
		process.exit( 1 );
	}
	await run( settings );
}

/*
================
loadSettings

apps/server/config/local.env: LOCAL_* lines steer the runner, every
other KEY=VALUE is passed to both server processes as environment.
================
*/
function loadSettings() {
	const settings = { local: new Map(), env: new Map() };
	if ( !existsSync( localEnvPath ) ) {
		return settings;
	}
	for ( const raw of readFileSync( localEnvPath, "utf8" ).split( /\r?\n/ ) ) {
		const line = raw.trim();
		if ( line === "" || line.startsWith( "#" ) ) {
			continue;
		}
		const cut = line.indexOf( "=" );
		if ( cut < 1 ) {
			continue;
		}
		const key = line.slice( 0, cut ).trim();
		let value = line.slice( cut + 1 ).trim();
		if ( value.length > 1 && value.startsWith( '"' ) && value.endsWith( '"' ) ) {
			value = value.slice( 1, -1 );
		}
		(key.startsWith( "LOCAL_" ) ? settings.local : settings.env).set( key, value );
	}
	return settings;
}

/*
================
localSetting
================
*/
function localSetting( settings, key, fallback ) {
	return settings.local.get( key ) ?? fallback;
}

/*
================
clientPort

The port Vite serves the client on: LOCAL_CLIENT_PORT in local.env,
else 5180. One run at a time still: the Agent and GameWorld ports and
the shared world are the same whatever the client port.
================
*/
function clientPort( settings ) {
	const text = localSetting( settings, "LOCAL_CLIENT_PORT", String( DEFAULT_CLIENT_PORT ) );
	const port = Number( text );
	if ( !Number.isInteger( port ) || port < MIN_CLIENT_PORT || port > MAX_CLIENT_PORT ) {
		throw new Error( `LOCAL_CLIENT_PORT=${text} is not a port from ${MIN_CLIENT_PORT} to ${MAX_CLIENT_PORT}` );
	}
	return port;
}

/*
================
agentOriginsEnvironment

The Agent's browser origins for this run, as the environment it gets.
The client calls the Agent through Vite's /api proxy, which keeps the
page's Origin, so a client on another port needs that port admitted.
On the default port the Agent keeps its own defaults (nothing is set);
on another port it admits that port's two loopback origins. A list the
settings file or the environment already names always wins.
================
*/
function agentOriginsEnvironment( settings, port ) {
	const named = settingOrEnvironment( settings, "SRO_AGENT_ALLOWED_ORIGINS", "" );
	if ( named !== "" ) {
		return { SRO_AGENT_ALLOWED_ORIGINS: named };
	}
	if ( port === DEFAULT_CLIENT_PORT ) {
		return {};
	}
	return { SRO_AGENT_ALLOWED_ORIGINS: `http://127.0.0.1:${port},http://localhost:${port}` };
}

/*
================
settingOrEnvironment

A server setting the runner would compute, unless the settings file or
the process environment already names it (the order
preboot.authorityDirFor keeps).
================
*/
function settingOrEnvironment( settings, key, fallback ) {
	return settings.env.get( key )?.trim() || process.env[key]?.trim() || fallback;
}

/*
================
readCatalog

The enabled shard row the run serves: its transport and control URLs
address the readiness probes and the GameWorld's control listener.
================
*/
function readCatalog( settings ) {
	const shardID = localSetting( settings, "LOCAL_SHARD_ID", "global-official" );
	const catalog = JSON.parse( readFileSync( catalogPath, "utf8" ) );
	const shard = catalog.shards.find( row => row.id === shardID );
	if ( !shard ) {
		throw new Error( `shards.json has no shard ${JSON.stringify( shardID )} (LOCAL_SHARD_ID)` );
	}
	if ( !shard.enabled ) {
		throw new Error( `shard ${JSON.stringify( shardID )} is disabled in shards.json` );
	}
	return shard;
}

/*
================
readDevAccount

The login `pnpm local` prints at the end: the shared development
account from apps/server/config/dev-account.env.
================
*/
function readDevAccount() {
	const values = new Map();
	for ( const raw of readFileSync( devAccountPath, "utf8" ).split( /\r?\n/ ) ) {
		const cut = raw.indexOf( "=" );
		if ( cut > 0 ) {
			values.set( raw.slice( 0, cut ).trim(), raw.slice( cut + 1 ).trim() );
		}
	}
	return { id: values.get( "SRO_DEV_ACCOUNT_ID" ) ?? "?", password: values.get( "SRO_DEV_ACCOUNT_PASSWORD" ) ?? "?" };
}

/*
================
doctor

Every prerequisite of a local run, each with its fix. Quiet mode (used
before a start) prints only the problems; --doctor prints the passes
too and never starts anything.
================
*/
async function doctor( settings, verbose ) {
	const problems = [];
	const passes = [];
	const check = ( ok, label, fix ) => (ok ? passes : problems).push( ok ? label : `${label} - fix: ${fix}` );

	const go = spawnSync( "go", [ "version" ], { encoding: "utf8" } );
	check( go.status === 0, "Go is installed", "install Go 1.27 (apps/server/go.mod) and put it on PATH" );
	check(
		existsSync( devAccountPath ),
		"development account file exists",
		"restore apps/server/config/dev-account.env from the checkout"
	);
	check(
		existsSync( catalogPath ),
		"shard catalog exists",
		"restore apps/server/config/shards.json from the checkout"
	);

	// The resolvers own both trees (AGENTS.md "Worktrees"), overrides included:
	// the Go server reads SRO_SERVER_GAME_DATA_ROOT, so the doctor must too.
	// The world's own record steers first (preboot.mjs): the default tree
	// standing built is no answer when it is not the bundle the world was
	// written with, so a recorded bundle that is gone is refused by name
	// here instead of dying inside the GameWorld (#5771).
	const mainCheckout = resolveMainCheckout( repoRoot );
	const shardID = localSetting( settings, "LOCAL_SHARD_ID", "global-official" );
	let serverData = null;
	let serverDataRefusal = null;
	try {
		serverData = (await recordedGameDataRoot( settings, shardID )) ??
			resolveServerGameDataRoot( process.env, mainCheckout );
	} catch ( error ) {
		serverDataRefusal = error.message;
	}
	check(
		serverData !== null && existsSync( serverData ) && statSync( serverData ).isDirectory(),
		"server game data matches the local world",
		serverDataRefusal ?? "run `pnpm assets build full` then `pnpm task build server-game-data:local`"
	);
	// The client loads published assets only (the pack index), so a loose
	// tree with a stale manifest is not built enough: compare the startup
	// set against the manifest and name what it lacks.
	const clientPublic = path.join( resolveGeneratedRoot( process.env, mainCheckout ), "client-public" );
	const unpublished = await unpublishedStartupAssets( clientPublic );
	check( unpublished === null, "client startup assets are published", unpublished ?? "" );

	if ( problems.length === 0 ) {
		const shard = readCatalog( settings );
		const agentAddr = localSetting( settings, "LOCAL_AGENT_ADDR", "127.0.0.1:8787" );
		const ports = [
			[ "Agent", portOf( agentAddr ) ],
			[ "GameWorld transport", portOf( shard.transportUrl ) ],
			[ "GameWorld control", portOf( shard.controlUrl ) ],
			[ "Vite", clientPort( settings ) ]
		];
		for ( const [label, port] of ports ) {
			check(
				await portFree( port ),
				`${label} port ${port} is free`,
				`stop what is using it (another \`pnpm local\`, or \`sro-nomad stop\` plus the dev agent)`
			);
		}
	}
	for ( const label of verbose ? passes : [] ) {
		console.log( `ok    ${label}` );
	}
	for ( const label of problems ) {
		console.error( `MISS  ${label}` );
	}
	return problems.length;
}

/*
================
portOf
================
*/
function portOf( address ) {
	const url = new URL( address.includes( "://" ) ? address : `http://${address}` );
	return Number( url.port );
}

/*
================
portFree
================
*/
function portFree( port ) {
	return new Promise( resolve => {
		const probe = net.createServer();
		probe.once( "error", () => resolve( false ) );
		probe.once( "listening", () => probe.close( () => resolve( true ) ) );
		probe.listen( port, "127.0.0.1" );
	} );
}

/*
================
resetWorld

--reset: move the local world aside (the reset of GETTING_STARTED
section 6) after asking, then fall through to a normal start, which
provisions a fresh one.
================
*/
async function resetWorld( settings ) {
	const shard = readCatalog( settings );
	const agentAddr = localSetting( settings, "LOCAL_AGENT_ADDR", "127.0.0.1:8787" );
	for ( const port of [ portOf( agentAddr ), portOf( shard.transportUrl ), clientPort( settings ) ] ) {
		if ( !await portFree( port ) ) {
			console.error( `pnpm local --reset: port ${port} is in use; stop the running game first.` );
			process.exit( 1 );
		}
	}
	// The prompt names what is at stake: where the world is and how many
	// characters it holds. A bare y is not enough to put them aside.
	const characters = await countWorldCharacters( authorityDirFor( settings, shard.id ) );
	console.log( describeWorld( worldRoot, checkoutStateDir, characters ) );
	const answer = await ask(
		`Move this world (accounts, characters, cluster state) aside and start an empty one? Type ${resetWord} to confirm: `
	);
	if ( answer.toLowerCase() !== resetWord ) {
		console.log( "reset cancelled" );
		process.exit( 0 );
	}
	const backup = path.join( backupsDir, `local-reset-${backupStamp( new Date() )}` );
	let moved = 0;
	const parts = [
		...[ "cluster", "shards", "agent" ].map( name => [ name, path.join( worldRoot, name ) ] ),
		[ "local", localStateDir ]
	];
	for ( const [name, from] of parts ) {
		if ( existsSync( from ) ) {
			mkdirSync( backup, { recursive: true } );
			renameSync( from, path.join( backup, name ) );
			moved++;
		}
	}
	console.log( moved === 0 ? "nothing to move aside; starting fresh" : `moved the old world to ${backup}` );
}

/*
================
ask
================
*/
function ask( question ) {
	return new Promise( resolve => {
		const rl = createInterface( { input: process.stdin, output: process.stdout } );
		rl.question( question, answer => {
			rl.close();
			resolve( answer.trim() );
		} );
	} );
}

/*
================
run
================
*/
async function run( settings ) {
	const shard = readCatalog( settings );
	mkdirSync( binDir, { recursive: true } );
	buildBinaries();
	// Before provisioning and before any child opens the store: an
	// authority left behind by a schema bump is upgraded in place (the
	// upgrader keeps its own copy and names it), never discovered by the
	// GameWorld's exact-version refusal.
	const authorityDir = authorityDirFor( settings, shard.id );
	const worldLine = describeWorld( worldRoot, checkoutStateDir, await countWorldCharacters( authorityDir ) );
	console.log( worldLine );
	try {
		upgradeLocalAuthority( {
			dir: authorityDir,
			tool: path.join( binDir, `sro-authority-upgrade${exeSuffix}` )
		} );
	} catch ( error ) {
		console.error( `pnpm local: ${error.message}` );
		process.exit( 1 );
	}
	provision();
	// The world's own record of the bundle it was written with steers
	// the GameWorld's data root (preboot.mjs). The doctor already
	// refused a recorded bundle that is gone, so a refusal here is a
	// race with another run changing the world in between.
	let gameDataRoot = null;
	try {
		gameDataRoot = await recordedGameDataRoot( settings, shard.id );
	} catch ( error ) {
		console.error( `pnpm local: ${error.message}` );
		process.exit( 1 );
	}
	const identity = await prepareIdentity( shard );
	const agentAddr = localSetting( settings, "LOCAL_AGENT_ADDR", "127.0.0.1:8787" );
	const vitePort = clientPort( settings );
	const origins = agentOriginsEnvironment( settings, vitePort );
	// A page on any other origin gets 403 from every session call; say which
	// origins are in, so a bench bundle on another port is not a mystery.
	console.log( `agent origins: ${origins.SRO_AGENT_ALLOWED_ORIGINS ?? "the Agent's defaults"}` );

	const agent = startChild( "agent", path.join( binDir, `sro-agent${exeSuffix}` ), [], {
		cwd: serverRoot,
		env: {
			SRO_SHARD_CATALOG_PATH: catalogPath,
			SRO_AGENT_ACCOUNTS_PATH: path.join( clusterStateDir, "accounts.json" ),
			SRO_AGENT_ACCOUNTS_DB_PATH: path.join( worldRoot, "agent", "accounts.db" ),
			SRO_AGENT_DIRECTORY_STATE_PATH: path.join( worldRoot, "agent", "shard-leases.json" ),
			SRO_AGENT_PROVISIONING_TOKEN_PATH: path.join( clusterStateDir, "agent-provisioning-token" ),
			SRO_AGENT_SESSION_KEYRING_PATH: path.join( clusterStateDir, "agent-session-keys.json" ),
			SRO_AGENT_API_ADDR: agentAddr,
			SRO_NOMAD_IDENTITY_ISSUER: identity.issuer,
			SRO_NOMAD_JWKS_URL: `${identity.issuer}/jwks.json`,
			SRO_NOMAD_NAMESPACE: "local",
			...origins
		},
		settings
	} );
	// The GameWorld takes its shard lease from the Agent once on boot and
	// retries only a contended lease (shard.Reporter.Acquire), so an Agent
	// still opening its listener ends the boot; a warm world boots faster
	// than the Agent listens. The Agent's watcher and the stop handlers are
	// on before that wait, so an Agent that dies or a Ctrl+C ends it.
	const children = [ agent ];
	const state = { stopping: false, consoleStop: false, stopReason: null, failed: null };
	watchChildren( children, state );
	installStopHandlers( children, state );
	try {
		await waitReady( `http://${agentAddr}/readyz`, "Agent", children, state );
	} catch ( error ) {
		await failStartup( error, children, state );
	}
	const gameworld = startChild( "gameworld", path.join( binDir, `sro-gameworld${exeSuffix}` ), [], {
		cwd: serverRoot,
		env: {
			SRO_SHARD_CATALOG_PATH: catalogPath,
			SRO_SHARD_ID: shard.id,
			SRO_AGENT_URL: `http://${agentAddr}`,
			SRO_AGENT_URL_REQUIRE: "1",
			SRO_AGENT_IDENTITY_FILE: identity.tokenPath,
			SRO_AGENT_SESSION_PUBLIC_KEYS_PATH: identity.sessionKeysPath,
			SRO_GAMEWORLD_CONTROL_ADDR: hostPortOf( shard.controlUrl ),
			SRO_AUTHORITY_REQUIRE: "1",
			// The GameWorld would otherwise resolve both under its working
			// directory, which is this checkout, not the world.
			SRO_AUTHORITY_STATE_DIR: authorityDir,
			// The world's recorded bundle, resolved above; unset keeps
			// the GameWorld's own default (an operator's named root
			// reaches it through the settings merge, as before).
			...(gameDataRoot ? { SRO_SERVER_GAME_DATA_ROOT: gameDataRoot } : {}),
			TRANSPORT_CERT_DIR: settingOrEnvironment(
				settings,
				"TRANSPORT_CERT_DIR",
				path.join( clusterStateDir, "dev-certs" )
			)
		},
		settings
	} );
	prioritizeLocalWorld( gameworld.pid );
	const vite = startVite( vitePort );

	// The same array the handlers above hold: a stop or a failure from
	// here on reaches all three.
	children.push( gameworld, vite );
	watchChildren( children, state, [ gameworld, vite ] );

	try {
		await waitReady( `${shard.transportUrl}/transport/readyz`, "GameWorld", children, state );
		await waitReady( `http://127.0.0.1:${vitePort}/`, "Vite", children, state );
	} catch ( error ) {
		await failStartup( error, children, state );
	}
	const account = readDevAccount();
	console.log(
		`Local game is ready: open http://127.0.0.1:${vitePort}/ and log in as ${account.id} / ${account.password} (apps/server/config/dev-account.env).`
	);
	console.log( worldLine );
	console.log( "Ctrl+C stops the client, the GameWorld and the Agent." );

	const code = await new Promise( resolve => {
		state.onStopped = resolve;
	} );
	process.exit( code );
}

/*
================
buildBinaries

The Go programs a local run needs, into this checkout's .state/local/bin.
================
*/
function buildBinaries() {
	// A local run from any checkout reuses what another already compiled.
	const env = sharedCacheEnvironment();
	for (
		const [name, pkg] of [
			[ "sro-agent", "./cmd/services/sro-agent" ],
			[ "sro-gameworld", "./cmd/services/sro-gameworld" ],
			[ "sro-bootstrap-development", "./cmd/operations/sro-bootstrap-development" ],
			[ "sro-authority-upgrade", "./cmd/tools/sro-authority-upgrade" ]
		]
	) {
		console.log( `building ${name}...` );
		const out = path.join( binDir, name + exeSuffix );
		const result = spawnSync( "go", [ "build", "-o", out, pkg ], { cwd: serverRoot, stdio: "inherit", env } );
		if ( result.status !== 0 ) {
			console.error( `pnpm local: go build ${pkg} failed` );
			process.exit( 1 );
		}
	}
}

/*
================
provision

The existing development bootstrap: cluster identity, the shared dev
account and an empty authority per enabled shard. Idempotent. Both
state directories are named, so it provisions the world and not the
checkout it runs from.
================
*/
function provision() {
	const result = spawnSync(
		path.join( binDir, `sro-bootstrap-development${exeSuffix}` ),
		[ "-state-dir", clusterStateDir, "-shard-state-root", shardStateRoot ],
		{ cwd: serverRoot, stdio: "inherit" }
	);
	if ( result.status !== 0 ) {
		console.error( "pnpm local: development provisioning failed" );
		process.exit( 1 );
	}
}

/*
================
prepareIdentity

The local workload identity. A development Ed25519 key lives in this
checkout's .state/local (created once); the runner serves its JWKS on an
ephemeral loopback port for the run, mints the GameWorld's control
token from it (refreshed as it ages; the GameWorld re-reads the file
per call), and derives the session public keys the GameWorld verifies
player sessions with from the bootstrap's key ring.
================
*/
async function prepareIdentity( shard ) {
	mkdirSync( localStateDir, { recursive: true } );
	const keyPath = path.join( localStateDir, "workload-key.json" );
	let stored;
	if ( existsSync( keyPath ) ) {
		stored = JSON.parse( readFileSync( keyPath, "utf8" ) );
	} else {
		const pair = generateKeyPairSync( "ed25519" );
		const jwk = pair.privateKey.export( { format: "jwk" } );
		stored = { kid: `local-${Date.now().toString( 36 )}`, jwk };
		writeFileSync( keyPath, JSON.stringify( stored ), { mode: 0o600 } );
	}
	const privateKey = createPrivateKey( { key: stored.jwk, format: "jwk" } );
	const publicJwk = {
		...createPublicKey( privateKey ).export( { format: "jwk" } ),
		kid: stored.kid,
		alg: "EdDSA",
		use: "sig"
	};

	const jwks = http.createServer( ( request, response ) => {
		if ( request.url === "/jwks.json" ) {
			response.writeHead( 200, { "content-type": "application/json" } );
			response.end( JSON.stringify( { keys: [ publicJwk ] } ) );
		} else {
			response.writeHead( 404 ).end();
		}
	} );
	await new Promise( resolve => jwks.listen( 0, "127.0.0.1", resolve ) );
	const issuer = `http://127.0.0.1:${jwks.address().port}`;

	const tokenPath = path.join( localStateDir, "gameworld.jwt" );
	const mint = () =>
		writeFileSync( tokenPath, mintToken( privateKey, stored.kid, issuer, shard.id ), { mode: 0o600 } );
	mint();
	setInterval( mint, tokenRefreshMs ).unref();

	const ring = JSON.parse( readFileSync( path.join( clusterStateDir, "agent-session-keys.json" ), "utf8" ) );
	const sessionKeysPath = path.join( localStateDir, "agent-session-public-keys.json" );
	writeFileSync(
		sessionKeysPath,
		JSON.stringify( {
			keys: ring.keys.map( key => ({
				id: key.id,
				publicKey: Buffer.from( key.privateKey, "base64url" ).subarray( 32 ).toString( "base64url" ),
				createdAt: key.createdAt
			}) )
		} )
	);
	return { issuer, tokenPath, sessionKeysPath };
}

/*
================
mintToken

The GameWorld's workload token, shaped exactly as the Agent's control
authorization reads it: namespace, job id and task name the claims
from internal/agent/server (sro-gameworld-<shard>, task gameworld).
================
*/
function mintToken( privateKey, kid, issuer, shardID ) {
	const now = Math.floor( Date.now() / 1000 );
	const encode = value => Buffer.from( JSON.stringify( value ) ).toString( "base64url" );
	const head = encode( { alg: "EdDSA", kid, typ: "JWT" } );
	const body = encode( {
		iss: issuer,
		aud: "sro-agent",
		iat: now,
		exp: now + Math.floor( tokenLifetimeMs / 1000 ),
		nomad_namespace: "local",
		nomad_job_id: `sro-gameworld-${shardID}`,
		nomad_allocation_id: "local",
		nomad_task: "gameworld"
	} );
	const signature = sign( null, Buffer.from( `${head}.${body}` ), privateKey ).toString( "base64url" );
	return `${head}.${body}.${signature}`;
}

/*
================
startVite

The browser client's dev server, spawned as vite.js under this same
Node with apps/client-next as root (its vite.config owns the port and
the /api proxy; the flags mirror its dev script). Going through the
pnpm shim instead would make the child a launcher that can exit ahead
of the server on Windows and orphan the port holder, so the runner
starts the process that actually holds the client port.
================
*/
function startVite( vitePort ) {
	const require = createRequire( path.join( repoRoot, "package.json" ) );
	const viteBin = path.join( path.dirname( require.resolve( "vite/package.json" ) ), "bin", "vite.js" );
	const child = spawn(
		process.execPath,
		[ viteBin, "--host", "127.0.0.1", "--port", String( vitePort ), "--strictPort" ],
		{
			cwd: clientRoot,
			env: process.env,
			stdio: [ "ignore", "pipe", "pipe" ],
			windowsHide: false
		}
	);
	child.sroName = "vite";
	child.sroTail = [];
	prefixOutput( child, "vite", child.sroTail );
	return child;
}

/*
================
hostPortOf
================
*/
function hostPortOf( url ) {
	const parsed = new URL( url );
	return `${parsed.hostname}:${parsed.port}`;
}

// The stop announcement and the client port rules are importable so
// their tests run without a stack (the pre-boot checks are
// preboot.mjs); the runner itself
// starts only when this file is the program.
export { agentOriginsEnvironment, clientPort, stopAnnouncement };

if ( process.argv[1] && path.resolve( process.argv[1] ) === fileURLToPath( import.meta.url ) ) {
	main().catch( error => {
		console.error( `pnpm local: ${error.message}` );
		process.exit( 1 );
	} );
}
