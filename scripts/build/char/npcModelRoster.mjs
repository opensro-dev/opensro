/*
===========================================================================

npcModelRoster.mjs - which references the mission NPC model bake covers

The bake publishes models for three sets, and this module owns all three:

- spawnable NPCs and monsters, exported by the server itself
  (sro-evidence spawnable-npcs / creatable-monsters), so bake coverage tracks
  what the server can ever stream;
- every enabled COS reference (growth pets and hidden transports) in
  characterdata, per the native action-1 routing at 582110.

buildNpcModelAssets.mjs bakes them; the asset tests check the published
manifest against these same functions.

===========================================================================
*/

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sharedCacheEnvironment } from "../../lib/goEnvironment.mjs";
import { buildStatePath } from "../../lib/generatedRoot.mjs";
import { shownCosBand, siegeEngineBand } from "../shared/cosBands.mjs";
import { dataAssetExists } from "../shared/jmxAssetIO.mjs";
import { serverSourceRoot } from "../world/paths.mjs";
import { settingsDigest } from "../../lib/buildSettings.mjs";
import { retailTextdataDir } from "../shared/textDataIo.mjs";
import { qinshiTombCombatEnabled } from "../shared/qinshiTomb.mjs";
import { TITLE_CROWD_ROSTER } from "./resolveCharRoster.mjs";
import { gitRootLines } from "../shared/treeIdentity.mjs";

// characterdata columns for the COS gate: service flag, then TypeID1..4.
const CHARACTERDATA_SERVICE = 0;
const CHARACTERDATA_REF_OBJ_ID = 1;
// The base codename a clone row borrows its model from.
const CHARACTERDATA_BASE = 4;
const CHARACTERDATA_TYPE_ID1 = 9;
const CHARACTERDATA_TYPE_ID2 = 10;
const CHARACTERDATA_TYPE_ID3 = 11;
const CHARACTERDATA_TYPE_ID4 = 12;
const ROSTER_EXPORT_MAX_BYTES = 16 * 1024 * 1024;
// The tomb switch a creatable export is given, its two words, and the
// mark of an export that runs under this process's env instead.
const QINSHI_TOMB_ENV = "SRO_QINSHI_TOMB";
const TOMB_ON = "on";
const TOMB_OFF = "off";
const INHERITED_TOMB = "";

// serverRoot -> the sro-evidence executable built from it this process.
const evidenceTools = new Map();
// One export's identity (server tree, subcommand, tomb posture) -> its
// stdout, so the lane's key and the lane read one set of exports.
const rosterExports = new Map();
const EVIDENCE_TOOL_ROOT = buildStatePath( "sro-evidence" );
const EVIDENCE_TOOL_STALE_MS = 60 * 60 * 1000;
// The prefix of a key the exports could not give (exportedOrUnexportableKey): a
// key of their inputs, never equal to an export's digest.
const UNEXPORTABLE_KEY_PREFIX = "unexportable";
// serverExportsKey under the identity of what the exports read
// (serverExportsInputs), one record per distinct inputs, whichever checkout.
// v2: the build settings' answers and the Go variables that change the
// binary replace every SRO_/GO/CGO_ variable.
const EXPORTS_KEY_CACHE_VERSION = 2;
// Hex digits of the inputs digest that name its record file.
const RECORD_NAME_LENGTH = 16;
// The Go variables that change what a tool build compiles; the rest
// (GOCACHE, GOPATH, GOMAXPROCS) say where or how fast, never what.
const GO_BINARY_VARIABLES = [ "GOFLAGS", "GOOS", "GOARCH", "GOAMD64", "GOEXPERIMENT", "GOTOOLCHAIN", "CGO_ENABLED" ];

/*
================
evidenceTool

sro-evidence built once per process and server tree, into the build
state folder (not the system temp, where Defender has quarantined Go
binaries and a sweep chases them), removed when the process exits. The
npc bake asks it for three rosters; three `go run`s linked the tool three
times (about 1.3 s each, against 0.6 s for one build and 0.6 s per run
of the binary). A run that died before its exit hook leaves its binary
behind; the next build prunes those (pruneEvidenceTools).
================
*/
function evidenceTool( serverRoot ) {
	const known = evidenceTools.get( serverRoot );
	if ( known ) return known;
	if ( evidenceTools.size === 0 ) pruneEvidenceTools();
	const extension = process.platform === "win32" ? ".exe" : "";
	fs.mkdirSync( EVIDENCE_TOOL_ROOT, { recursive: true } );
	const tool = path.join( EVIDENCE_TOOL_ROOT, `sro-evidence-${process.pid}-${evidenceTools.size}${extension}` );
	const build = spawnSync( "go", [ "build", "-o", tool, "./cmd/tools/sro-evidence" ], {
		cwd: serverRoot,
		// Compiled once for every checkout (goEnvironment.mjs).
		env: sharedCacheEnvironment( process.env ),
		encoding: "utf8"
	} );
	if ( build.error || build.status !== 0 ) {
		throw new Error(
			`[npc] go build ./cmd/tools/sro-evidence failed in ${serverRoot}: ${build.error ?? ""} ${
				build.stderr ?? ""
			}`
				.trim()
		);
	}
	process.once( "exit", () => fs.rmSync( tool, { force: true } ) );
	evidenceTools.set( serverRoot, tool );
	return tool;
}

/*
================
pruneEvidenceTools

Removes binaries other runs left behind. A build running alongside
holds a binary for its own few seconds of exports, so only one older
than EVIDENCE_TOOL_STALE_MS is taken: an hour is far past any run's use.
================
*/
function pruneEvidenceTools() {
	let names;
	try {
		names = fs.readdirSync( EVIDENCE_TOOL_ROOT );
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return;
		throw error;
	}
	const cutoff = Date.now() - EVIDENCE_TOOL_STALE_MS;
	for ( const name of names ) {
		if ( !name.startsWith( "sro-evidence-" ) ) continue;
		const file = path.join( EVIDENCE_TOOL_ROOT, name );
		try {
			if ( fs.statSync( file ).mtimeMs < cutoff ) fs.rmSync( file, { force: true } );
		} catch {
			// Another run removed it, or Windows still holds it open: the next build tries again.
		}
	}
}

/*
================
loadServerRoster

Monster roster: DERIVED from the server, never hand maintained. The retail
client has no roster at all - CICMonster spawn
(CICMonster_DeserializeSpawnPacket 0x861B00) binds the refObjId to its
characterdata record and loads the record's .bsr on demand
(LoadVisualModelAndCacheBounds 0x853e70); the offline-bake analog is "bake
every monster the server can create". That set is
monster.LoadTemplate().CreatableRefs() - every characterdata row behind the
binary-pinned CICMonster TypeID gate, populated or not, so GM LOADMONSTER
and quest script spawns draw too (#369) - exported by server sro-evidence
creatable-monsters and consumed here at bake time. The classifier lives in
Go ONLY; duplicating the TypeID gate here was rejected as cross-plane drift
risk.

History: the previous hand-enumerated list missed MOB_CH_WHITETIGER_CLON and
the human saw a permanent peg (monster-live board seq693/695).

_CLON rows have NO .bsr of their own: characterdata col[4] links the base
codename and col[48] carries the scale percent (tiger 100 vs tiger_clon 80) -
resolveNpcModel follows the guarded base chain and the clone's manifest
entry reuses the base GLB.
================
*/
function loadServerRoster( subcommand, expectedFormat, label, tomb = INHERITED_TOMB ) {
	const roster = JSON.parse( exportRoster( subcommand, label, tomb ) );
	if (
		roster.format !== expectedFormat ||
		!Array.isArray( roster.refs ) ||
		roster.refs.length === 0 ||
		roster.count !== roster.refs.length
	) {
		throw new Error(
			`[npc] ${label} roster export returned an unexpected shape ` +
				`(format=${roster.format}, count=${roster.count}, refs=${roster.refs?.length})`
		);
	}
	const codenames = new Set();
	const refObjIds = new Set();
	for ( const ref of roster.refs ) {
		if (
			!ref?.codename ||
			!Number.isInteger( ref.refObjId ) ||
			ref.refObjId <= 0 ||
			codenames.has( ref.codename ) ||
			refObjIds.has( ref.refObjId )
		) {
			throw new Error(
				`[npc] ${label} roster contains an invalid or duplicate identity ` +
					`(codename=${ref?.codename}, refObjId=${ref?.refObjId})`
			);
		}
		codenames.add( ref.codename );
		refObjIds.add( ref.refObjId );
	}
	console.log( `[npc] ${label} roster: ${roster.refs.length} entries from ${roster.source}` );
	return roster.refs;
}

/*
================
exportRoster

One sro-evidence export's stdout, run once per process for each server
tree, subcommand and tomb word: "on" or "off" given to the child as
SRO_QINSHI_TOMB, or INHERITED_TOMB for an export that runs under this
process's env.
================
*/
function exportRoster( subcommand, label, tomb = INHERITED_TOMB ) {
	const serverRoot = serverSourceRoot();
	const identity = [ serverRoot, subcommand, tomb ].join( "\n" );
	const env = tomb === INHERITED_TOMB ? process.env : { ...process.env, [QINSHI_TOMB_ENV]: tomb };
	const known = rosterExports.get( identity );
	if ( known !== undefined ) return known;
	const result = spawnSync( evidenceTool( serverRoot ), [ subcommand, "-textdata-dir", retailTextdataDir() ], {
		cwd: serverRoot,
		env,
		encoding: "utf8",
		maxBuffer: ROSTER_EXPORT_MAX_BYTES
	} );
	if ( result.error || result.status !== 0 ) {
		throw new Error(
			`[npc] ${label} roster export failed (sro-evidence ${subcommand} in ${serverRoot}): ` +
				`${result.error ?? ""} ${result.stderr ?? ""}`.trim()
		);
	}
	rosterExports.set( identity, result.stdout );
	return result.stdout;
}

/*
================
serverRosterKey

The npc lane's key for what it reads from the server: the three roster
exports' bytes, not the server's sources. Keyed on the sources (all of
cmd/ and internal/), any Go change reran the 18-84 s bake: r204m's
caravan code (#4353) did, though no roster moved. The exports are what
the bake reads of the server (loadServerRoster is its only door), so
equal exports bake equal models. About 2 s: one tool build from the
shared Go cache and three runs, which the lane then reuses.
================
*/
export function serverRosterKey() {
	const hash = createHash( "sha256" );
	for ( const [subcommand, env] of rosterExportSet() ) {
		hash.update( `${subcommand}\n` ).update( exportRoster( subcommand, subcommand, env ) ).update( "\n" );
	}
	return hash.digest( "hex" );
}

/*
================
serverExportsKey

Everything the resource build reads of the server's Go code, as bytes:
the npc bake's roster exports (serverRosterKey) and the unique-nest
table. The whole-build fingerprint keys on this instead of the sources
behind them (resourceBuildFingerprint.mjs, #4337), through the same
exports the lanes then reuse.
================
*/
export function serverExportsKey() {
	return createHash( "sha256" )
		.update( serverRosterKey() )
		.update( "\n" )
		.update( exportRoster( "unique-nests", "unique-nests" ) )
		.digest( "hex" );
}

/*
================
rosterExportSet

Every export the bake reads, each with the tomb word it runs under.
================
*/
function rosterExportSet() {
	return [
		[ "creatable-monsters", creatableTombWord() ],
		[ "spawnable-npcs", INHERITED_TOMB ],
		[ "fortress-structures", INHERITED_TOMB ]
	];
}

/*
================
creatableTombWord

The bake's effective tomb posture as the word the creatable export is
given (loadCreatableMobRoster).
================
*/
function creatableTombWord() {
	return qinshiTombCombatEnabled() ? TOMB_ON : TOMB_OFF;
}

/*
================
loadCreatableMobRoster

The export is a Go child that reads only its env (monster.
QinShiTombFromEnv), so the bake's effective tomb posture
(shared/qinshiTomb.mjs: the build env, else the shard's deployed
posture) is materialized into the child's env here. Without this the
posture stops at the JS seams: with SRO_QINSHI_TOMB unset the export
omits the 78 tomb monsters, the modelled roster plans none of them,
and a default data build ships a client that cannot draw them (#2024).
================
*/
export function loadCreatableMobRoster() {
	return loadServerRoster(
		"creatable-monsters",
		"sro-creatable-monster-roster",
		"creatable monster",
		creatableTombWord()
	);
}

/*
================
loadModelledMobRoster

The creatable monsters drawn from a BSR: every one but the thieves and
hunters, which 861720 dresses from the trade equipment table (the server's
tradeAppearance mark, MonsterRef.TradeAppearance).
================
*/
export function loadModelledMobRoster() {
	const roster = loadCreatableMobRoster();
	const modelled = roster.filter( ( ref ) => !ref.tradeAppearance );
	console.log( `[npc] ${roster.length - modelled.length} trade-appearance thieves and hunters dress at spawn` );
	return modelled;
}

/*
================
loadSpawnableNpcRoster
================
*/
export function loadSpawnableNpcRoster() {
	return loadServerRoster( "spawnable-npcs", "sro-spawnable-npc-roster", "spawnable NPC" );
}

/*
================
loadFortressStructureRoster

Every fortress structure reference (sro-evidence fortress-structures): a
guild may install any of them, and the level-0 bases without hit points
stand on every unbuilt site.
================
*/
export function loadFortressStructureRoster() {
	return loadServerRoster( "fortress-structures", "sro-fortress-structure-roster", "fortress structure" );
}

/*
================
enabledCosReferences

Every enabled COS reference the world can spawn, in every TypeID4 band: 1
riding mounts (COS_C_*), 2 transports (COS_T_*), 3 attack and 4 pickup pets,
5 guild soldiers, 6 quest companions and the port-only siege engines
(shared/cosBands.mjs); in service with TypeID 1/2/3.
CICCos and CICRide resolve the spawned reference's model like any actor's,
so a band left out has no model: a summoned riding horse was invisible, and
so was the rider attached to it. 582110 routes action 1 of growth pets and
hidden transports to state 50, so each enabled reference is published,
sharing the native BSR bake across levels.

A reference is a model only when its row, or the base row it links to (col
4, one hop like the _CLON rows), names a BSR resource that the client data
ships. Guild mercenaries (COS_GUILD_*, band 5) name only a scroll icon and
link to themselves; characterdata also enables a few references whose BSR
the v1.150 Data.pk2 does not hold (COS_C_DONKEY, COS_C_CAMEL*, COS_T_COW2..).
The client has no model for either, and cannot draw them.

References the title crowd roster already publishes (TITLE_CROWD_ROSTER,
its rideable COS_T_* mounts) stay with that owner: two rows for one RefObj
would leave the client catalog to whichever manifest loads last. `rows` is
loadCharacterDataRows' codename -> columns map.
================
*/
export function enabledCosReferences( rows ) {
	const crowd = new Set( TITLE_CROWD_ROSTER );
	const shipped = cols => {
		const value = cols?.find( value => /\.(?:bsr|cpd)$/i.test( value ) );
		return !!value && dataAssetExists( `res/${value}` );
	};
	const modelled = ( codename, cols ) =>
		shipped( cols ) || !!cols[CHARACTERDATA_BASE] && cols[CHARACTERDATA_BASE] !== codename &&
			shipped( rows.get( cols[CHARACTERDATA_BASE] ) );
	return [ ...rows ].filter( ( [codename, cols] ) =>
		!crowd.has( codename ) && modelled( codename, cols ) &&
		Number( cols[CHARACTERDATA_SERVICE] ) === 1 &&
		Number( cols[CHARACTERDATA_TYPE_ID1] ) === 1 &&
		Number( cols[CHARACTERDATA_TYPE_ID2] ) === 2 &&
		Number( cols[CHARACTERDATA_TYPE_ID3] ) === 3 &&
		shownCosBand( Number( cols[CHARACTERDATA_TYPE_ID4] ) )
	).map( ( [codename, cols] ) => ({ codename, refObjId: Number( cols[CHARACTERDATA_REF_OBJ_ID] ) }) );
}

/*
================
siegeEngineReference

Whether a characterdata row (its columns) is a fortress war's catapult or ram.
================
*/
export function siegeEngineReference( cols ) {
	return siegeEngineBand( Number( cols?.[CHARACTERDATA_TYPE_ID4] ) );
}

/*
================
serverExportsInputs

The identity of everything the exports read: the server tree's sources
(git), the textdata they parse (each file's size and mtime: 170 files),
the Go toolchain on PATH, the build settings' answers and the Go
variables that change the binary. null
when the server tree is outside a git work tree: then the exports run.
================
*/
async function serverExportsInputs( serverRoot ) {
	const sources = await gitRootLines( { label: "server", absolutePath: serverRoot } );
	if ( sources === null ) return null;
	const hash = createHash( "sha256" );
	for ( const line of sources.sort() ) {
		hash.update( `${line}
` );
	}
	// The laid folder is named by its content's digest.
	hash.update( `textdata|${path.basename( retailTextdataDir() )}\n` );
	const extension = process.platform === "win32" ? ".exe" : "";
	for ( const folder of (process.env.PATH ?? "").split( path.delimiter ) ) {
		const go = path.join( folder, `go${extension}` );
		if ( !folder || !fs.existsSync( go ) ) continue;
		const goStat = fs.statSync( go, { bigint: true } );
		hash.update( `go|${go}|${goStat.size}|${goStat.mtimeNs}
` );
		break;
	}
	// An export is a Go child: it reads whichever shard switches it reads
	// from its env, which no scope hears, so every setting's answer keys
	// it (the tomb posture its env is given among them).
	hash.update( `settings|${settingsDigest()}\n` );
	for ( const name of GO_BINARY_VARIABLES ) hash.update( `go-env|${name}=${process.env[name] ?? ""}\n` );
	return hash.digest( "hex" );
}

/*
================
exportedOrUnexportableKey

serverExportsKey, or, when the exports refuse the textdata they are run
on, a key of their inputs. A release keys its steps before any of them
runs, so the exports read the textdata the previous build laid: a switch
that adds rows to the build (SRO_BATTLE_ARENA's arena kinds, 2026-12-06)
makes the export refuse that older tree for lacking them, and the release
stopped before the build that would lay them. The inputs key moves with
every switch, source and textdata change, so the steps it keys rerun;
the build runs the same exports again after its imports, where a real
export fault still stops it.
================
*/
function exportedOrUnexportableKey( inputs ) {
	try {
		return serverExportsKey();
	} catch ( error ) {
		process.stderr.write(
			`[npc] server exports unavailable on this textdata; keying on their inputs: ${error.message}
`
		);
		return `${UNEXPORTABLE_KEY_PREFIX}|${inputs}`;
	}
}

/*
================
cachedServerExportsKey

serverExportsKey, kept beside the identity of its inputs: building the
tool and running four exports cost 3.3 s of every fingerprint (#4337),
for a key that moves only when the server's sources, the textdata, the
toolchain or the flags do. A miss runs the exports and records the key.
================
*/
export async function cachedServerExportsKey() {
	const serverRoot = serverSourceRoot();
	const inputs = await serverExportsInputs( serverRoot );
	if ( inputs === null ) return serverExportsKey();
	// The record is named by its inputs, which name the server's files by
	// relative path and blob, never by where the checkout sits: named by the
	// server root's absolute path, every new freeze worktree missed and ran
	// the four exports again (12 s of every release's step keys, 2026-12-04).
	// One registered folder holds them; a record is a few hundred bytes.
	const recordPath = buildStatePath( "server-exports-key", `${inputs.slice( 0, RECORD_NAME_LENGTH )}.json` );
	try {
		const recorded = JSON.parse( fs.readFileSync( recordPath, "utf8" ) );
		if ( recorded.version === EXPORTS_KEY_CACHE_VERSION && recorded.inputs === inputs ) return recorded.key;
	} catch {
		// No record, or a torn one: run the exports.
	}
	const key = exportedOrUnexportableKey( inputs );
	// Only an export's own key is kept: the next build, run on the data
	// this one lays, asks the exports again.
	if ( key.startsWith( UNEXPORTABLE_KEY_PREFIX ) ) return key;
	fs.mkdirSync( path.dirname( recordPath ), { recursive: true } );
	const temporary = `${recordPath}.${process.pid}.tmp`;
	fs.writeFileSync(
		temporary,
		`${JSON.stringify( { version: EXPORTS_KEY_CACHE_VERSION, inputs, key } )}
`
	);
	fs.renameSync( temporary, recordPath );
	return key;
}
