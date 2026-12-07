/*
===========================================================================

preboot.mjs - what `pnpm local` settles before any child starts

The local authority brought to the current schema and the client's
published-assets verdict the doctor prints (#3081). Both used to be
discovered by a child dying at boot: the GameWorld refused an authority
one schema behind with an exact-version error, and the doctor called a
stale pack manifest "built" because its directory existed. Here they
are named, fixed where a fix is safe (an older supported schema), and
refused where it is not (a schema the offline upgrader rejects).

===========================================================================
*/
import { indexedPaths } from "../build/assetPackAliases.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectAssetPackGroups } from "../build/assetPackGroups.mjs";
import { SERVER_GAME_DATA_ROOT_ENV, resolveServerGameDataRoot } from "../build/world/paths.mjs";
import { resolveMainCheckout } from "../lib/generatedRoot.mjs";
import { resolveLocalWorldRoot } from "./worldRoot.mjs";

const repoRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", ".." );
// The offline upgrader names the copy it kept on this stdout line
// (cmd/tools/sro-authority-upgrade main.go).
const UPGRADE_BACKUP_LINE = "Upgrade backup path:";

/*
================
backupStamp

The timestamp a reset's aside-copy is named with (run.mjs --reset).
================
*/
export function backupStamp( now ) {
	const pad = n => String( n ).padStart( 2, "0" );
	return `${now.getFullYear()}${pad( now.getMonth() + 1 )}${pad( now.getDate() )}-${pad( now.getHours() )}${
		pad( now.getMinutes() )
	}${pad( now.getSeconds() )}`;
}

/*
================
authorityDirFor

The authority directory the local GameWorld opens. The server's own
order holds (internal/data/store: SRO_AUTHORITY_STATE_DIR wins, the
settings file's environment before the process's, since it reaches the
children over the process environment); with neither set it is
shards/<shard>/authority under the local world root (worldRoot.mjs),
which the runner then hands the GameWorld explicitly - the server's
own fallback is relative to its working directory, a checkout.
================
*/
export function authorityDirFor( settings, shardID, worldRoot = resolveLocalWorldRoot( repoRoot ) ) {
	const fromSettings = settings.env.get( "SRO_AUTHORITY_STATE_DIR" )?.trim();
	const fromProcess = process.env.SRO_AUTHORITY_STATE_DIR?.trim();
	return fromSettings || fromProcess || path.join( worldRoot, "shards", shardID, "authority" );
}

/*
================
authorityIsCurrent

The offline upgrader's verdict when an authority is already in the
current format (cmd/tools/sro-authority-upgrade): validation exits 0
either way, so this sentence is the classification seam. Any other
validated output is an older supported schema, and committing there is
idempotent, so a reworded third verdict degrades to a harmless commit.
================
*/
export function authorityIsCurrent( validateOutput ) {
	return validateOutput.includes( "already in the current format" );
}

/*
================
runUpgradeTool

One offline-upgrader invocation with its output captured. The runner
builds the tool next to the other binaries; tests inject their own run
over a fixture authority.
================
*/
function runUpgradeTool( tool, args ) {
	const result = spawnSync( tool, args, { encoding: "utf8" } );
	return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

/*
================
upgradeLocalAuthority

Bring a local authority left behind by a schema bump to the current
schema before anything opens it: validate with the offline upgrader,
then commit. The upgrader keeps its own copy of the one file it changes
(state.db, VACUUM INTO before any write, the newest three kept) and
prints its path, which the run names. A whole-folder copy here as well
duplicated the history, the chat logs and every earlier copy on each
upgrade: one 171 MB folder in the owner's world (#5038). A schema the
validator refuses (newer than the binary, too old to convert, corrupt) is
never touched - the tool's own error stops the run.
Returns what happened: "absent" (no authority yet; provisioning
creates one), "current" or "upgraded".
================
*/
export function upgradeLocalAuthority( options ) {
	const run = options.run ?? runUpgradeTool;
	const log = options.log ?? console.log;
	if ( !existsSync( options.dir ) ) {
		return "absent";
	}
	const validated = run( options.tool, [ "-authority-dir", options.dir ] );
	if ( validated.status !== 0 ) {
		throw new Error(
			`local authority: ${
				validated.stderr.trim() || validated.stdout.trim() || "the offline upgrader refused it"
			}`
		);
	}
	if ( authorityIsCurrent( validated.stdout ) ) {
		return "current";
	}
	log( "local authority predates the current schema; upgrading it in place" );
	const committed = run( options.tool, [ "-authority-dir", options.dir, "-commit" ] );
	const backup = upgradeBackupPath( committed.stdout );
	const kept = backup ? `, the pre-upgrade copy stays at ${backup}` : ", nothing was changed";
	if ( committed.status !== 0 ) {
		throw new Error(
			`local authority upgrade failed${kept}: ${committed.stderr.trim() || committed.stdout.trim()}`
		);
	}
	for ( const line of committed.stdout.split( /\r?\n/ ) ) {
		if ( line !== "" ) {
			log( line );
		}
	}
	log( `local authority upgraded to the current schema${kept}` );
	return "upgraded";
}

/*
================
upgradeBackupPath

The copy the upgrader kept, from its own output line
(cmd/tools/sro-authority-upgrade); null when it made none, as it failed
before writing anything.
================
*/
function upgradeBackupPath( stdout ) {
	const line = stdout.split( /\r?\n/ ).find( candidate => candidate.startsWith( UPGRADE_BACKUP_LINE ) );
	return line ? line.slice( UPGRADE_BACKUP_LINE.length ).trim() : null;
}

/*
================
WORLD_DATA_RECORD_KEY

The state.db meta key the server's bundle record lives under
(apps/server/internal/data/store/game_data_bundle.go): one JSON
document {dataVersion, imports, contentDigest, bundleRoot}. The
runner reads the same key, never writes it.
================
*/
const WORLD_DATA_RECORD_KEY = "gameDataBundle";

// How much of a recorded content digest the local messages carry
// ("sha256:" plus 12 hex digits): the same short form the server's
// refusal prints (gamedata.Identity.Describe).
const BUNDLE_DIGEST_CHARS = "sha256:".length + 12;

/*
================
readWorldGameDataRecord

The game-data bundle the authority in authorityDir was written
with, read read-only out of its state.db (the server records it at
its first bind). Null when there is nothing to read: no store yet,
no record, or a store this read cannot open (an older Node without
node:sqlite) - never a guess. A null here is not "no world": the
GameWorld's own bind refuses a mismatched bundle at boot, so a
world this read cannot see is still never opened against foreign
data.
================
*/
export async function readWorldGameDataRecord( authorityDir ) {
	const database = path.join( authorityDir, "state.db" );
	if ( !existsSync( database ) ) {
		return null;
	}
	// node:sqlite announces itself as experimental on stderr once per
	// process; the runner's console is the player's, so keep it quiet
	// (worldRoot.countWorldCharacters' discipline).
	const emitWarning = process.emitWarning;
	process.emitWarning = () => {};
	try {
		const { DatabaseSync } = await import( "node:sqlite" );
		const store = new DatabaseSync( database, { readOnly: true } );
		try {
			const row = store.prepare( "SELECT value FROM meta WHERE key = ?" ).get( WORLD_DATA_RECORD_KEY );
			if ( !row || typeof row.value !== "string" ) {
				return null;
			}
			const record = JSON.parse( row.value );
			return bundleIdentity( record ) ? record : null;
		} finally {
			store.close();
		}
	} catch {
		return null;
	} finally {
		process.emitWarning = emitWarning;
	}
}

/*
================
bundleIdentity

The identity half of a bundle document (a world's record, or a
bundle's own manifest): {dataVersion, imports, contentDigest}, or
null when the document does not carry them. Both documents name
their fields alike - the record is copied from the manifest.
================
*/
export function bundleIdentity( document ) {
	if ( !document || typeof document.dataVersion !== "string" || document.dataVersion === "" ) {
		return null;
	}
	if ( typeof document.contentDigest !== "string" || document.contentDigest === "" ) {
		return null;
	}
	if ( document.imports !== undefined && !Array.isArray( document.imports ) ) {
		return null;
	}
	return {
		dataVersion: document.dataVersion,
		imports: document.imports ?? [],
		contentDigest: document.contentDigest
	};
}

/*
================
bundleIdentityAt

The identity of the bundle tree at bundleRoot, from its manifest
(manifest.json, gamedata.ManifestFilename): null when the tree is
absent or its manifest cannot say.
================
*/
export function bundleIdentityAt( bundleRoot ) {
	try {
		return bundleIdentity( JSON.parse( readFileSync( path.join( bundleRoot, "manifest.json" ), "utf8" ) ) );
	} catch {
		return null;
	}
}

/*
================
sameGameData

Whether two identities name the same data: same dataVersion and
contentDigest, imports equal as a set (their written order means
nothing; the digest moves with any real change). Mirrors
gamedata.Identity.SameData.
================
*/
export function sameGameData( left, right ) {
	if ( !left || !right || left.dataVersion !== right.dataVersion || left.contentDigest !== right.contentDigest ) {
		return false;
	}
	const held = new Set( left.imports );
	return left.imports.length === right.imports.length && right.imports.every( name => held.has( name ) );
}

/*
================
describeGameData

The one-line naming of a bundle for refusals: dataVersion, imports
(or none), and the head of the content digest. Mirrors
gamedata.Identity.Describe.
================
*/
export function describeGameData( identity ) {
	const imports = identity.imports.length > 0 ? `imports ${identity.imports.join( ", " )}` : "no imports";
	const digest = identity.contentDigest.length > BUNDLE_DIGEST_CHARS ?
		`${identity.contentDigest.slice( 0, BUNDLE_DIGEST_CHARS )}...` :
		identity.contentDigest;
	return `${identity.dataVersion} (${imports}; content ${digest})`;
}

/*
================
recordedGameDataRoot

The server game-data root the local world must load. A root the
operator names (the settings file, then the environment - the
authorityDirFor order) always wins and resolves nothing here; the
GameWorld's own bind still refuses a bundle that is not the world's
recorded one. Otherwise the world's record steers: the root it was
written from first, then the default tree (paths.mjs), each kept
only when its manifest still names the recorded data. Null when the
world records nothing (a fresh world adopts whatever loads - today
is unchanged for it). A record whose bundle is in no candidate is a
refusal naming the expected bundle, not a silent default: booting
the default tree against it died inside a child with a fortress
the tree does not serve (#5771).
================
*/
export async function recordedGameDataRoot( settings, shardID, options = {} ) {
	const env = options.env ?? process.env;
	const authorityDir = authorityDirFor( settings, shardID );
	const record = await readWorldGameDataRecord( authorityDir );
	if ( !record ) {
		return null;
	}
	const operator = settings.env.get( SERVER_GAME_DATA_ROOT_ENV )?.trim() || env[SERVER_GAME_DATA_ROOT_ENV]?.trim();
	if ( operator ) {
		return null;
	}
	const identity = bundleIdentity( record );
	const defaultRoot = options.defaultRoot ?? resolveServerGameDataRoot( {}, resolveMainCheckout( repoRoot ) );
	const candidates = [];
	for ( const candidate of [ record.bundleRoot, defaultRoot ] ) {
		if ( typeof candidate === "string" && candidate.trim() !== "" ) {
			const absolute = path.resolve( candidate );
			if ( !candidates.includes( absolute ) ) {
				candidates.push( absolute );
			}
		}
	}
	for ( const candidate of candidates ) {
		if ( sameGameData( identity, bundleIdentityAt( candidate ) ) ) {
			return candidate;
		}
	}
	throw new Error(
		`the local world at ${authorityDir} was written with game-data bundle ${describeGameData( identity )}; ` +
			`no matching bundle was found (looked in ${candidates.join( "; " ) || "no candidates"}). ` +
			`Rebuild that bundle or restore its data root, or move the world aside: pnpm local --reset`
	);
}

/*
================
unpublishedStartupAssets

Null when everything the client requires at startup is in the published
pack manifest, else the doctor fix naming the missing paths. The
requirement set is the pack collector's own startup load groups over
the built tree (build/assetPackGroups.mjs is the one owner of that
membership; the two caller lists only re-partition images between
startup groups, so empty lists still name every startup path), and the
published set mirrors the client's lookup: an exact path, or a `.json`
path served by its `.json.gz` pack entry. This is the check that must
fail when a publisher adds a startup file (e.g. #2969's
event-interface.json) and the manifest predates it.

A tree that holds only what the client reads - the packs, their
manifest and the browser-loaded files (native-assets.ts) - has no loose
build output, so nothing in it can be unpublished: a missing loose
folder there is that shape, not a failure. Until 2026-12-02 the check
refused it, which forced every local stack to carry the whole loose
tree (13 GB beside 4.5 GB of packs in the release variant, #5087).
================
*/
export async function unpublishedStartupAssets( publicRoot ) {
	const publish = "run `pnpm assets build full`";
	const manifestPath = path.join( publicRoot, "assets", "packs", "manifest.json" );
	if ( !existsSync( manifestPath ) ) {
		return `${publish} (no published pack manifest yet)`;
	}
	let index;
	try {
		index = JSON.parse( readFileSync( manifestPath, "utf8" ) );
	} catch {
		return `${publish} (the published pack manifest is unreadable)`;
	}
	const published = new Set();
	// Every served path, members and aliases (assetPackAliases.mjs).
	for ( const servedPath of indexedPaths( index ) ) {
		if ( typeof servedPath !== "string" ) {
			continue;
		}
		const key = servedPath.toLowerCase();
		published.add( key );
		if ( key.endsWith( ".json.gz" ) ) {
			published.add( key.slice( 0, -".gz".length ) );
		}
	}
	let groups;
	try {
		({ groups } = await collectAssetPackGroups( {
			publicRoot,
			uiImagePreloadPaths: [],
			missionMinimapTilePaths: [],
			includeOutdoorWorld: false
		} ));
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return null;
		return `${publish} (cannot list the built assets: ${error.message})`;
	}
	const missing = new Set();
	for ( const group of groups ) {
		if ( group.load !== "startup" ) {
			continue;
		}
		for ( const file of group.files ) {
			if ( !published.has( file.toLowerCase() ) ) {
				missing.add( file );
			}
		}
	}
	if ( missing.size === 0 ) {
		return null;
	}
	const named = [ ...missing ].sort();
	return `${publish} (the published packs lack ${named.slice( 0, 5 ).join( ", " )}${
		named.length > 5 ? ` and ${named.length - 5} more` : ""
	})`;
}
