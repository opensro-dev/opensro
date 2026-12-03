/*
===========================================================================

outdoorRegionLedger.mjs - what each outdoor region bundle was built from

The outdoor builder's persistent action store (SQLite, one file under
the records root) plus its immutable bundle blob store. One current
record a region - the builder that built it (outdoorBuilderHash), the
digest of the inputs it was built from, their stat signature, the
shared digest they were folded under, and the SHA-256, size and mtime
of the bundle bytes committed - and one history row for every action
ever committed, keyed by region, builder and input digest, so
returning to an earlier builder restores its bundles from the blob
store without running an importer (A -> B -> A). The builder reuses a
bundle only while its record still describes the inputs, the builder
and the output on disk (buildOutdoorWorldRegionResources.mjs), and the
resource build refuses bundles no record vouches for
(findStaleOutdoorRegions). It exists because reuse keyed on code alone
kept Baghdad's 11-15 bundle after an 11-16 import renumbered its
objects ("Missing navigation BSR 2631").

Transactional shape (#4337): pending state is never committed state. A
region's bundle bytes are generated, stored under their SHA-256 in the
blob store (blobs/), materialized at the public path by atomic rename,
verified against that hash, and only then is the region's record
committed (commitRegionRecord, one SQLite transaction). Killing the
process anywhere before the commit leaves the previous record
standing; the next run finds the output's bytes are not the record's
and rebuilds - or restores - that region alone. A damaged
materialization whose record and blob survive is restored from the
blob, never rebuilt.

Verification is by content, never by stat alone: a warm check hashes
each region's four input files (its signature) and its output file
against the record's SHA-256, because a same-size, same-mtime rewrite
is corruption, not a cache hit. The whole-set key (set record in meta)
alone never vouches: records exist under this builder, describe these
inputs, and outputs and references stand, or the region is named.

The single-file ledger this replaces (outdoor-terrain-tiles.json,
versions to v8) is never consulted: it carries no trusted output
provenance, so it cannot validate a region under any builder.

===========================================================================
*/
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir, readFile, readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { publicPathToFile } from "../shared/assetPaths.mjs";
import { publishBytesAtomically } from "../shared/atomicPublish.mjs";
import { exportsCodeHash } from "../shared/codeStamp.mjs";
import { mapWithConcurrency } from "../shared/asyncUtils.mjs";
import { sha256Hex } from "../shared/hash.mjs";
import { outdoorFileDigest } from "./outdoorFileDigests.mjs";
import { compareText } from "../shared/textOrder.mjs";
import {
	OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH,
	OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH,
	OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH
} from "./constants.mjs";
import { publishedFile } from "./io.mjs";
import { parseJmxMapObjectPlacementO2 } from "./jmx/index.mjs";
import { WORLD_LAYER_TABLE_GAME_PATH } from "./maploader/worldLayers.mjs";
import { generatedRoot, publicRoot, rebuildRoot } from "./paths.mjs";
import { variantStampPath } from "../shared/treeIdentity.mjs";
import { buildGameTree, gameReadDigest } from "../../lib/gameTree.mjs";

// The action store's home: the SQLite index, the set record inside it,
// and the bundle blob store beside it.
const OUTDOOR_RECORDS_ROOT = path.join( generatedRoot, "intermediate", "outdoor-regions" );
const OUTDOOR_STORE_NAME = "outdoor-actions.sqlite";
// The store's schema version (PRAGMA user_version). Every schema
// change lands as an explicit numbered migration in
// migrateOutdoorActionStore, never as an implicit shape drift.
const OUTDOOR_SCHEMA_VERSION = 1;
// What a game read digest says when no layer holds the file
// (lib/gameTree.mjs gameReadDigest); gameDigestOrAbsent spells it
// "absent", the ledger's long-standing marker.
const GAME_MISSING_DIGEST = "missing";

// The outdoor builder's byte code: the exports every region bundle and
// both shared stores are a function of, by file beside this one. The
// builder's identity is what these reach (codeStamp.mjs exportsCodeHash)
// and nothing else of the pass: its records, claims, locks, archives and
// logging change without rebuilding a region. A function that decides a
// byte of a bundle, a mesh file, an index or a record's derived fields
// belongs to one of these, or is named here. OUTDOOR_BYTE_CODE_STOPS below
// names the reached modules that decide no such byte; the reach stops at
// them instead.
export const OUTDOOR_BYTE_CODE = [
	// A region: its bundle and published bytes, and the tiles and public
	// paths its record keeps of them.
	{
		file: "buildOutdoorWorldRegionResources.mjs",
		names: [ "generateOutdoorRegionBundle", "outdoorRegionRecordFields" ]
	},
	// The catalogues every bundle and the object store resolve through.
	{ file: "jmx/index.mjs", names: [ "readJmxMapObjectInfo", "readJmxMapTileCatalog" ] },
	// The render store: its textures and its document.
	{ file: "outdoorSharedStores.mjs", names: [ "publishSharedRenderImages", "sharedRenderResources" ] },
	// The object store: which objects the sectors place, what is asked of
	// the resource builder, and the mesh files, index and collision
	// resources made of its answer.
	{
		file: "outdoorSharedStores.mjs",
		names: [
			"collectOutdoorObjectUsage",
			"outdoorObjectDefinitions",
			"outdoorObjectResourceRequest",
			"objectMeshPublication",
			"objectMeshFileRow",
			"objectCollisionMesh",
			"builtCollisionResources",
			"objectResourceIndex",
			"collisionResourcesFromIndex"
		]
	},
	{ file: "objects/buildTitleSectorObjectResources.mjs", names: [ "buildTitleSectorObjectResources" ] }
];

// The modules the byte-code reach stops at: reached code names each of
// them, but none can change a byte of a region bundle, a mesh file, an
// index or a record's derived fields, so the walk neither keys nor
// follows them (codeStamp.mjs exportsCodeHash). Until now the reach ran
// into the read tracker, the path resolvers and the Python launcher, and
// the builder hash moved three times in 85c1f959d..6a83c0652 on commits
// that changed no bundle byte - each move rebuilt all 3,865 regions
// (#5204 item 5). This list is a claim like OUTDOOR_BYTE_CODE itself: a
// module that learns to decide a byte leaves it, and the drift test
// holds every entry to a real file with its reason. Adding a stop moves
// the builder hash once.
export const OUTDOOR_BYTE_CODE_STOPS = [
	// What a step read, where the trees live, and how the Python helpers
	// start: observations, locations and launches.
	{
		file: "scripts/build/graph/reads.mjs",
		reason: "records what a step read for the action store; it observes the build"
	},
	// buildSettings.mjs answers a setting and stays keyed; this only notes
	// that it was read. Reached, its sink's move into runTemp (#5412)
	// rebuilt all 3,865 regions on 2026-12-04 for no byte.
	{
		file: "scripts/lib/heardSettings.mjs",
		reason: "notes which settings a step read, for its key; it observes the build"
	},
	{
		file: "scripts/lib/generatedRoot.mjs",
		reason: "where the generated tree lives; a bundle names public paths, never a root"
	},
	{
		file: "scripts/lib/stateLayout.mjs",
		reason: "where a tree's .state entries live; state locations, not output bytes"
	},
	{
		file: "scripts/build/shared/clientInputs.mjs",
		reason: "names a prepared root's archives, folders and record path; it gates the build"
	},
	{
		file: "scripts/build/shared/pythonRun.mjs",
		reason: "starts the Python helpers; a helper's own file is keyed as Python"
	},
	{
		file: "scripts/build/shared/declaredPython.mjs",
		reason: "names a Python child's reads for the tracker; the child's code is keyed itself"
	},
	// The identity machinery itself: it computes this hash.
	{
		file: "scripts/build/shared/codeStamp.mjs",
		reason: "computes this hash; identity machinery, not bundle code"
	},
	// Putting a caller's bytes into the tree, and the bookkeeping about
	// them: claims, ledgers and state files.
	{
		file: "scripts/build/shared/atomicPublish.mjs",
		reason: "replaces a public file whole from a temp file; the bytes are its caller's"
	},
	{
		file: "scripts/build/shared/publicWrite.mjs",
		reason: "writes or keeps a caller's bytes in the public tree and claims them"
	},
	{
		file: "scripts/build/shared/publicationLedger.mjs",
		reason: "records which owner produced each public asset; bookkeeping about outputs"
	},
	{
		file: "scripts/build/shared/namedPathsLedger.mjs",
		reason: "caches the paths a JSON output names for the claim audit; it audits outputs"
	},
	{
		file: "scripts/build/shared/stateFile.mjs",
		reason: "writes the stamp and state files; no output byte passes through it"
	},
	// Caches and scheduling: memoized answers and run orders, not bytes.
	{
		file: "scripts/build/shared/fileHashCache.mjs",
		reason: "answers a file's sha256 from a size-and-mtime memo; the digest is the file's own"
	},
	{
		file: "scripts/build/shared/cacheRetention.mjs",
		reason: "drops cache entries no build used lately; availability, not bytes"
	},
	{
		file: "scripts/build/shared/buildParallelism.mjs",
		reason: "how many jobs run at once; outputs never depend on it"
	},
	{
		file: "scripts/build/shared/asyncUtils.mjs",
		reason: "runs workers over items; results keep input order, so no byte depends on it"
	}
];

// Open stores by records root: one connection a process and root.
const stores = new Map();
const writerContext = new AsyncLocalStorage();

/*
================
withOutdoorPublicationLock

Exclusive publication ownership for the outdoor trees: one writer at
a time across the records root, the public root and the game tree's
overlay roots the action reads its inputs from,
spanning the whole action (materialization, verification, stat,
database commit).
The locks are separate small SQLite databases beside the locked roots
- a BEGIN IMMEDIATE held for the action's duration - so the action
database itself stays free for readers, and OS process death releases
the lock (no stale pid file to break). Fail fast when another writer
owns either root: a second outdoor build is an operator error, not a
queue. Nested entry points (builder -> shared stores -> routing)
inherit the outer writer's context; every other writer must cooperate
or be excluded externally.
================
*/
export async function withOutdoorPublicationLock( options, action ) {
	// The game tree's overlays are locked roots too: prepared input
	// identities established from the tree's files are only as
	// immutable as the generation that produced them, and that
	// generation is owned by holding every overlay root against
	// every other cooperating writer for the whole action. For the
	// build's tree the one overlay is the extracted root, so the
	// extraction's producers (extraction_lock.py) are excluded by
	// exactly the lock file they have always taken.
	const roots = [
		outdoorRecordsRoot( options.recordsRoot ),
		options.publicRoot ?? publicRoot,
		...buildGameTree().roots().overlayRoots
	];
	const lockPaths = [ ...new Set( roots.map( outdoorRootLockPath ) ) ].sort( compareText );
	const inherited = writerContext.getStore();
	if ( inherited?.active && lockPaths.every( ( name ) => inherited.paths.includes( name ) ) ) {
		return action();
	}
	if ( inherited?.active ) {
		throw new Error( "Nested outdoor action requested different publication roots" );
	}
	const locks = [];
	const context = { paths: lockPaths, active: true, token: randomUUID() };
	try {
		for ( const name of lockPaths ) {
			const db = new DatabaseSync( name );
			locks.push( db );
			db.exec( "PRAGMA busy_timeout = 0; BEGIN IMMEDIATE;" );
		}
		return await writerContext.run( context, action );
	} finally {
		context.active = false;
		for ( const db of locks.reverse() ) {
			db.close();
		}
	}
}

/*
================
outdoorRootLockPath

The lock database for one root: beside it, named from its canonical
path (folded to lower case on Windows, where two spellings name one
folder). extraction_lock.py names the same file for the same root,
so the Python producers of an extracted tree exclude this builder.
================
*/
export function outdoorRootLockPath( root ) {
	mkdirSync( root, { recursive: true } );
	const canonical = realpathSync.native( root );
	return path.join(
		path.dirname( canonical ),
		`.outdoor-lock-${sha256Hex( canonicalRootName( root ) ).slice( 0, 24 )}.sqlite`
	);
}

/*
================
canonicalRootName

A root's canonical path, folded to lower case on Windows, where two
spellings name one folder. The native realpath expands 8.3 short
names (RUNNER~1) as Python's os.path.realpath does; the JavaScript one
keeps them, and the two languages would then lock different files.
================
*/
function canonicalRootName( root ) {
	const canonical = realpathSync.native( root );
	return process.platform === "win32" ? canonical.toLowerCase() : canonical;
}

/*
================
producerGeneration

What the producers of the game tree's overlays say they last wrote:
for a variant, the variant build's stamp (<variant>/.state/variant-
stamp.json). A producer that rewrote an
overlay rewrote these, so identities established before it ran no
longer bind.
================
*/
function producerGeneration( overlayRoots ) {
	return overlayRoots.map( overlayProducerGeneration ).join( "\n" );
}

/*
================
overlayProducerGeneration

One overlay's producer generation: the digest of its variant stamp
("absent" for one not written). overlayProducerGeneration owns the
record list, producerRecordDigest one record's digest-or-absence.
================
*/
function overlayProducerGeneration( root ) {
	const records = [ variantStampPath( path.dirname( root ) ) ];
	return records.map( producerRecordDigest ).join( "+" );
}

/*
================
producerRecordDigest

One producer record's digest, or "absent": a producer that never
wrote the record (a game root's own overlay has no variant stamp) binds by
its absence, so writing it later moves the generation.
================
*/
function producerRecordDigest( file ) {
	try {
		return sha256Hex( readFileSync( file ) );
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return "absent";
		throw error;
	}
}

/*
================
gameTreeBinding

The game tree a prepared context was established from, as its roots
name it on disk: the archive root (empty when the tree has none) and
each overlay root, canonical as canonicalRootName folds them.
================
*/
function gameTreeBinding() {
	const { archiveRoot, overlayRoots } = buildGameTree().roots();
	return [ archiveRoot ?? "", ...overlayRoots ].map( ( root ) => root ? canonicalRootName( root ) : "" )
		.join( "+" );
}

/*
================
preparedContextBinding

What a prepared context is valid for: the action that established it
(the publication lock's token, or "unlocked" for a standalone reader),
the records root, the game tree, the public root, the parser identity
that keyed its usage rows and the producer generation of the tree's
overlays. It is part of the context's generation stamp, so a context
carried into another action, tree, parser or producer generation
fails its check.
================
*/
function preparedContextBinding( options ) {
	const action = writerContext.getStore();
	return [
		`action=${action?.active ? action.token : "unlocked"}`,
		`records=${canonicalRootName( outdoorRecordsRoot( options.recordsRoot ) )}`,
		`tree=${gameTreeBinding()}`,
		`public=${canonicalRootName( options.publicRoot ?? publicRoot )}`,
		`parser=${options.parserIdentity ?? ""}`,
		`producer=${producerGeneration( buildGameTree().roots().overlayRoots )}`
	].join( "\n" );
}

/*
================
preparedContextGeneration

The generation stamp of a prepared context: its binding, the two
producer manifests' digests, the tile catalogue and every prepared
sector's .o2 content hash.
================
*/
function preparedContextGeneration( binding, context ) {
	return sha256Hex(
		`${binding}\n${context.renderDigest}:${context.tileDigest}:${context.indexDigest}:` +
			[ ...context.o2HashById ].sort( ( [a], [b] ) => compareText( a, b ) )
				.map( ( [id, hash] ) => `${id}=${hash}` ).join( "\n" )
	);
}

/*
================
outdoorRecordsRoot

The folder holding the action store; a test hands in its own.
================
*/
export function outdoorRecordsRoot( recordsRoot ) {
	return recordsRoot ?? OUTDOOR_RECORDS_ROOT;
}

/*
================
openOutdoorActionStore

The persistent indexed action store: current records, action history
and the set record (meta), one SQLite file under the records root.
Every commit is one transaction; a killed writer leaves the last
committed state, never a torn one.
================
*/
export function openOutdoorActionStore( recordsRoot ) {
	const root = outdoorRecordsRoot( recordsRoot );
	if ( stores.has( root ) ) return stores.get( root );
	mkdirSync( root, { recursive: true } );
	const db = new DatabaseSync( path.join( root, OUTDOOR_STORE_NAME ) );
	// Concurrent builders (and the kill tests' writers) commit
	// independently: a writer waits out another's transaction instead
	// of failing it, and WAL keeps readers off the writer's path.
	db.exec( "PRAGMA busy_timeout = 10000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;" );
	migrateOutdoorActionStore( db );
	const store = { root, db };
	stores.set( root, store );
	return store;
}

/*
================
migrateOutdoorActionStore

The explicit schema migration ladder, keyed by PRAGMA user_version.
Version 0 is any store written before versioning existed (including a
brand-new file): it gains the v1 tables and indexes in one
transaction and is stamped 1. A store from a newer schema is refused,
never silently reinterpreted.
================
*/
const OUTDOOR_TABLE_COLUMNS = {
	meta: [ [ "key", "TEXT" ], [ "value", "TEXT" ] ],
	regions: [
		[ "id", "TEXT" ],
		[ "builderHash", "TEXT" ],
		[ "inputDigest", "TEXT" ],
		[ "signature", "TEXT" ],
		[ "sharedDigest", "TEXT" ],
		[ "outputSha256", "TEXT" ],
		[ "outputSize", "REAL" ],
		[ "outputMtimeMs", "REAL" ],
		[ "tiles", "TEXT" ],
		[ "refs", "TEXT" ]
	],
	history: [
		[ "id", "TEXT" ],
		[ "builderHash", "TEXT" ],
		[ "inputDigest", "TEXT" ],
		[ "signature", "TEXT" ],
		[ "sharedDigest", "TEXT" ],
		[ "outputSha256", "TEXT" ],
		[ "outputSize", "REAL" ],
		[ "tiles", "TEXT" ],
		[ "refs", "TEXT" ]
	],
	shared: [
		[ "kind", "TEXT" ],
		[ "builderHash", "TEXT" ],
		[ "inputDigest", "TEXT" ],
		[ "outputSha256", "TEXT" ],
		[ "refs", "TEXT" ]
	],
	sectorusage: [ [ "id", "TEXT" ], [ "signature", "TEXT" ], [ "ids", "TEXT" ] ]
};

function migrateOutdoorActionStore( db ) {
	const version = db.prepare( "PRAGMA user_version" ).get().user_version;
	if ( version > OUTDOOR_SCHEMA_VERSION ) {
		throw new Error(
			`Outdoor action store schema ${version} is newer than this build understands (${OUTDOOR_SCHEMA_VERSION})`
		);
	}
	// The version stamp alone is never trusted: a store stamped by a
	// broken or partial migration may still lack columns. The actual
	// shape is inspected, and whatever is missing is added, in one
	// transaction, before the store serves anything.
	const missing = [];
	for ( const [table, columns] of Object.entries( OUTDOOR_TABLE_COLUMNS ) ) {
		const existing = new Set( db.prepare( `PRAGMA table_info(${table})` ).all().map( ( row ) => row.name ) );
		for ( const [column] of columns ) {
			if ( existing.size && !existing.has( column ) ) missing.push( [ table, column ] );
		}
		if ( !existing.size ) missing.push( [ table, null ] );
	}
	if ( version === OUTDOOR_SCHEMA_VERSION && missing.length === 0 ) return;
	db.exec( "BEGIN" );
	try {
		db.exec( `
			CREATE TABLE IF NOT EXISTS meta ( key TEXT PRIMARY KEY, value TEXT );
			CREATE TABLE IF NOT EXISTS regions (
				id TEXT PRIMARY KEY, builderHash TEXT, inputDigest TEXT, signature TEXT,
				sharedDigest TEXT, outputSha256 TEXT, outputSize REAL, outputMtimeMs REAL,
				tiles TEXT, refs TEXT
			);
			CREATE TABLE IF NOT EXISTS history (
				id TEXT, builderHash TEXT, inputDigest TEXT, signature TEXT, sharedDigest TEXT,
				outputSha256 TEXT, outputSize REAL, tiles TEXT, refs TEXT,
				PRIMARY KEY ( id, builderHash, inputDigest )
			);
			CREATE TABLE IF NOT EXISTS shared (
				kind TEXT PRIMARY KEY, builderHash TEXT, inputDigest TEXT,
				outputSha256 TEXT, refs TEXT
			);
			CREATE TABLE IF NOT EXISTS sectorusage (
				id TEXT PRIMARY KEY, signature TEXT, ids TEXT
			);
			CREATE INDEX IF NOT EXISTS history_by_region ON history ( id );
		` );
		// CREATE TABLE IF NOT EXISTS does not migrate an existing
		// table: every column the current shape requires is added to
		// tables an earlier schema left behind.
		for ( const [table, columns] of Object.entries( OUTDOOR_TABLE_COLUMNS ) ) {
			const existing = new Set( db.prepare( `PRAGMA table_info(${table})` ).all().map( ( row ) => row.name ) );
			for ( const [column, type] of columns ) {
				if ( !existing.has( column ) ) {
					db.exec( `ALTER TABLE ${table} ADD COLUMN ${column} ${type}` );
				}
			}
		}
		db.exec( `PRAGMA user_version = ${OUTDOOR_SCHEMA_VERSION};` );
		db.exec( "COMMIT" );
	} catch ( error ) {
		db.exec( "ROLLBACK" );
		throw error;
	}
}

/*
================
closeOutdoorActionStore
================
*/
export function closeOutdoorActionStore( recordsRoot ) {
	const root = outdoorRecordsRoot( recordsRoot );
	const store = stores.get( root );
	if ( store ) {
		store.db.close();
		stores.delete( root );
	}
}

/*
================
recordFromRow
================
*/
function recordFromRow( row ) {
	if ( !row ) return undefined;
	const refs = row.refs ? JSON.parse( row.refs ) : [];
	return {
		id: row.id,
		builderHash: row.builderHash,
		inputDigest: row.inputDigest,
		signature: row.signature,
		sharedDigest: row.sharedDigest,
		outputSha256: row.outputSha256,
		outputSize: row.outputSize,
		outputMtimeMs: row.outputMtimeMs,
		tiles: row.tiles ? JSON.parse( row.tiles ) : [],
		// References persist as {paths, digests}: the digest of every
		// referenced output at commit time. Rows written before digests
		// (a bare path array) read back with referenceDigests null, and
		// null cannot certify a nonempty reference set - the region
		// rebuilds and re-commits with digests.
		references: Array.isArray( refs ) ? refs : refs.paths,
		referenceDigests: Array.isArray( refs ) ? null : refs.digests
	};
}

/*
================
readRegionRecords

Every committed region record by id, from the one index. A region the
store does not know has no record and rebuilds (or restores).
================
*/
export async function readRegionRecords( recordsRoot ) {
	const { db } = openOutdoorActionStore( recordsRoot );
	const records = new Map();
	for ( const row of db.prepare( "SELECT * FROM regions" ).all() ) {
		const record = recordFromRow( row );
		if ( record ) records.set( record.id, record );
	}
	return records;
}

/*
================
readRegionRecord

One region's committed record by indexed query: a single-region build
never loads the whole store.
================
*/
export function readRegionRecord( recordsRoot, regionId ) {
	const { db } = openOutdoorActionStore( recordsRoot );
	return recordFromRow( db.prepare( "SELECT * FROM regions WHERE id = ?" ).get( String( regionId ) ) );
}

/*
================
readSharedRecord / commitSharedRecord

The shared stores' action records, same shape as a region's: reuse is
decided by builder, dependency digest and the output standing on disk,
never by existence or a stamp.
================
*/
export function readSharedRecord( recordsRoot, kind ) {
	const { db } = openOutdoorActionStore( recordsRoot );
	const row = db.prepare( "SELECT * FROM shared WHERE kind = ?" ).get( kind );
	if ( !row ) return null;
	return {
		kind: row.kind,
		builderHash: row.builderHash,
		inputDigest: row.inputDigest,
		outputSha256: row.outputSha256,
		references: row.refs ? JSON.parse( row.refs ) : []
	};
}

export function commitSharedRecord( recordsRoot, record ) {
	const { db } = openOutdoorActionStore( recordsRoot );
	db.prepare( `
		INSERT OR REPLACE INTO shared ( kind, builderHash, inputDigest, outputSha256, refs )
		VALUES ( ?, ?, ?, ?, ? )
	` ).run(
		record.kind,
		record.builderHash,
		record.inputDigest,
		record.outputSha256,
		JSON.stringify( record.references ?? [] )
	);
}

/*
================
readSectorUsage / commitSectorUsage

One sector's object usage (ids and placement counts) under the .o2
file's stat signature: a warm shared-store build re-reads only the
sectors whose .o2 moved, and aggregates by delta instead of parsing
every sector.
================
*/
export function readSectorUsage( recordsRoot, sectorId ) {
	const { db } = openOutdoorActionStore( recordsRoot );
	const row = db.prepare( "SELECT * FROM sectorusage WHERE id = ?" ).get( String( sectorId ) );
	if ( !row ) return null;
	return { signature: row.signature, ids: JSON.parse( row.ids ) };
}

export function commitSectorUsage( recordsRoot, sectorId, usage ) {
	const { db } = openOutdoorActionStore( recordsRoot );
	const id = String( sectorId );
	// One transaction with the aggregate maintenance below: this
	// single-row writer must not independently invalidate aggregate
	// consistency, so the row and the aggregate it feeds always
	// describe the same generation.
	db.exec( "BEGIN" );
	try {
		const oldRow = db.prepare( "SELECT * FROM sectorusage WHERE id = ?" ).get( id );
		db.prepare( "INSERT OR REPLACE INTO sectorusage ( id, signature, ids ) VALUES ( ?, ?, ? )" )
			.run( id, usage.signature, JSON.stringify( usage.ids ) );
		maintainAggregateForSectorRow( db, id, oldRow, usage );
		db.exec( "COMMIT" );
	} catch ( error ) {
		db.exec( "ROLLBACK" );
		throw error;
	}
}

/*
================
maintainAggregateForSectorRow

Keep the stored usage aggregate consistent with one sector row
being (re)written outside a collection pass, inside the caller's
transaction. No aggregate is a consistent state (the next pass
reconstructs it). An aggregate for this row's builder is adjusted:
the sector's old contribution is subtracted only when the sector
belongs to that aggregate and the old row verifies against its
recorded hash. Anything else - another builder's aggregate, or an
old row that does not verify - drops the aggregate rather than
letting it certify pairs it no longer describes; the next pass
reconstructs it from verified rows.
================
*/
function maintainAggregateForSectorRow( db, sectorId, oldRow, usage ) {
	const raw = db.prepare( "SELECT value FROM meta WHERE key = ?" ).get( "objectUsageAggregate" );
	if ( !raw ) return;
	const drop = () => db.prepare( "DELETE FROM meta WHERE key = ?" ).run( "objectUsageAggregate" );
	const aggregate = JSON.parse( raw.value );
	const separator = typeof usage.signature === "string" ? usage.signature.lastIndexOf( ":" ) : -1;
	const builderHash = separator > 0 ? usage.signature.slice( 0, separator ) : null;
	const contentHash = separator > 0 ? usage.signature.slice( separator + 1 ) : null;
	if (
		!builderHash || !aggregate.counts || !aggregate.sectorHashes ||
		aggregate.builderHash !== builderHash
	) {
		drop();
		return;
	}
	const counts = new Map( aggregate.counts );
	const apply = ( pairs, sign ) => {
		for ( const [objectId, count] of pairs ) {
			const next = (counts.get( objectId ) ?? 0) + sign * count;
			if ( next > 0 ) counts.set( objectId, next );
			else counts.delete( objectId );
		}
	};
	const recorded = aggregate.sectorHashes[sectorId];
	if ( recorded !== undefined ) {
		if ( !oldRow || oldRow.signature !== `${builderHash}:${recorded}` ) {
			drop();
			return;
		}
		apply( JSON.parse( oldRow.ids ), -1 );
	}
	aggregate.sectorHashes[sectorId] = contentHash;
	apply( usage.ids, 1 );
	aggregate.counts = [ ...counts ].sort( ( left, right ) => left[0] - right[0] );
	db.prepare( "INSERT OR REPLACE INTO meta ( key, value ) VALUES ( ?, ? )" )
		.run( "objectUsageAggregate", JSON.stringify( aggregate ) );
}

/*
================
readObjectUsageAggregate / commitSectorUsageDelta

The object-usage aggregate, maintained transactionally by delta:
one row in meta holding the builder it belongs to, every sector's
.o2 content hash, and the world's placement count per object. A
collection pass adjusts it only by the sectors whose content hash
moved (their old pairs come from the sector-usage rows read before
the pass), adds new sectors and subtracts departed ones - it never
re-sums the world. The changed sector rows and the adjusted
aggregate commit in ONE transaction, so a killed pass leaves rows
and aggregate describing the same generation; the next pass sees
the old hashes in both and redoes the delta. readObjectUsageAggregate
is the producer manifest later phases consume instead of rescanning
sectors.
================
*/
export function readObjectUsageAggregate( recordsRoot ) {
	return readMeta( recordsRoot, "objectUsageAggregate" );
}

export function commitSectorUsageDelta( recordsRoot, changedRows, aggregate ) {
	const { db } = openOutdoorActionStore( recordsRoot );
	db.exec( "BEGIN" );
	try {
		const insert = db.prepare(
			"INSERT OR REPLACE INTO sectorusage ( id, signature, ids ) VALUES ( ?, ?, ? )"
		);
		for ( const [sectorId, usage] of changedRows ) {
			insert.run( String( sectorId ), usage.signature, JSON.stringify( usage.ids ) );
		}
		db.prepare( "INSERT OR REPLACE INTO meta ( key, value ) VALUES ( ?, ? )" )
			.run( "objectUsageAggregate", JSON.stringify( aggregate ) );
		db.exec( "COMMIT" );
	} catch ( error ) {
		db.exec( "ROLLBACK" );
		throw error;
	}
}

/*
================
commitRegionRecord

The one commit point of a region: its current record and its history
row, in one transaction. Called only after the region's bundle has
been generated, materialized and verified against the hash the record
names, so a committed record always describes a bundle that stood
verified at commit time. A signature is persisted only here - after a
successful build - so it can never vouch for inputs a failed or
interrupted build merely saw.
================
*/
export async function commitRegionRecord( recordsRoot, record ) {
	// A region is never committed (and so never reused) without the
	// shared dependency identity it was built under: a null identity
	// means its consumed shared subset was never established.
	if ( !record || typeof record.sharedDigest !== "string" || record.sharedDigest.length === 0 ) {
		throw new Error(
			`outdoor ${record?.id}: refusing to commit a region record with no shared dependency identity`
		);
	}
	const { db } = openOutdoorActionStore( recordsRoot );
	db.exec( "BEGIN" );
	try {
		db.prepare( `
			INSERT INTO regions ( id, builderHash, inputDigest, signature, sharedDigest,
				outputSha256, outputSize, outputMtimeMs, tiles, refs )
			VALUES ( ?, ?, ?, ?, ?, ?, ?, ?, ?, ? )
			ON CONFLICT ( id ) DO UPDATE SET builderHash = excluded.builderHash,
				inputDigest = excluded.inputDigest, signature = excluded.signature,
				sharedDigest = excluded.sharedDigest, outputSha256 = excluded.outputSha256,
				outputSize = excluded.outputSize, outputMtimeMs = excluded.outputMtimeMs,
				tiles = excluded.tiles, refs = excluded.refs
		` ).run(
			record.id,
			record.builderHash,
			record.inputDigest,
			record.signature,
			record.sharedDigest,
			record.outputSha256,
			record.outputSize,
			record.outputMtimeMs,
			JSON.stringify( record.tiles ?? [] ),
			referencesJson( record )
		);
		db.prepare( `
			INSERT OR REPLACE INTO history ( id, builderHash, inputDigest, signature, sharedDigest,
				outputSha256, outputSize, tiles, refs )
			VALUES ( ?, ?, ?, ?, ?, ?, ?, ?, ? )
		` ).run(
			record.id,
			record.builderHash,
			record.inputDigest,
			record.signature,
			record.sharedDigest,
			record.outputSha256,
			record.outputSize,
			JSON.stringify( record.tiles ?? [] ),
			referencesJson( record )
		);
		db.exec( "COMMIT" );
	} catch ( error ) {
		db.exec( "ROLLBACK" );
		throw error;
	}
}

/*
================
lookupRegionAction

The history row of one exact action (region, builder, inputs), or
null: what an A -> B -> A return restores from.
================
*/
export function lookupRegionAction( recordsRoot, regionId, builderHash, inputDigest ) {
	const { db } = openOutdoorActionStore( recordsRoot );
	return recordFromRow(
		db.prepare(
			"SELECT * FROM history WHERE id = ? AND builderHash = ? AND inputDigest = ?"
		).get( regionId, builderHash, inputDigest )
	);
}

/*
================
restoreRegionFromStore

Bring one region back to an earlier committed action without running
its importer: materialize the history row's blob at the target,
verify the bytes, then commit the row as the region's current record
(with the target's fresh stat). Returns the committed record, or null
when the action was never committed, its blob is gone, or its blob no
longer hashes to its name (the blob is removed; the region rebuilds).
================
*/
export async function restoreRegionFromStore(
	recordsRoot,
	regionId,
	builderHash,
	inputDigest,
	targetPath,
	options = {}
) {
	const action = lookupRegionAction( recordsRoot, regionId, builderHash, inputDigest );
	if ( !action ) return null;
	try {
		await materializeBundle( recordsRoot, action.outputSha256, targetPath );
	} catch ( error ) {
		if ( error.code === "ENOENT" || error.code === "SRO_CORRUPT_BLOB" ) return null;
		throw error;
	}
	if ( sha256Hex( await readFile( targetPath ) ) !== action.outputSha256 ) {
		return null;
	}
	const info = await stat( targetPath );
	// The restored signature is the caller's current one when it hands
	// it in: the action is keyed by input digest, and committing the
	// historical signature would re-digest this region on every later
	// run even though its content never moved.
	const record = {
		...action,
		signature: options.signature ?? action.signature,
		outputSize: info.size,
		outputMtimeMs: info.mtimeMs
	};
	// The caller may still owe dependency validation (the tile images
	// and referenced outputs the bundle names must stand before
	// anything commits): commit only with commit: true, after that
	// validation. The default commits nothing.
	if ( options.commit === true ) {
		await commitRegionRecord( recordsRoot, record );
	}
	return record;
}

/*
================
pruneRegionRecords

Remove the current records of regions the world no longer has. Full
runs only: a partial run knows nothing about the regions it did not
select. History rows stay: a region that returns restores from them.
================
*/
export async function pruneRegionRecords( recordsRoot, keepIds ) {
	const { db } = openOutdoorActionStore( recordsRoot );
	const keep = new Set( [ ...keepIds ].map( String ) );
	const gone = db.prepare( "SELECT id FROM regions" ).all()
		.map( ( row ) => row.id ).filter( ( id ) => !keep.has( id ) );
	const remove = db.prepare( "DELETE FROM regions WHERE id = ?" );
	for ( const id of gone ) remove.run( id );
	return gone.length;
}

/*
================
storeBundleBlob

The immutable blob for these bundle bytes, named by their SHA-256:
written once (temp file and rename), never rewritten. A kill mid-write
leaves at most a temp file; the blob a record names either holds
exactly its bytes or does not exist.
================
*/
export async function storeBundleBlob( recordsRoot, bytes ) {
	const sha = sha256Hex( bytes );
	const target = path.join( outdoorRecordsRoot( recordsRoot ), "blobs", sha );
	try {
		// Existence is not the blob: a same-named file whose bytes are
		// not its name is repaired from the known bytes, never trusted.
		if ( sha256Hex( await readFile( target ) ) === sha ) return sha;
	} catch ( error ) {
		if ( error.code !== "ENOENT" ) throw error;
	}
	await mkdir( path.dirname( target ), { recursive: true } );
	await publishBytesAtomically( target, bytes, { skipIfUnchanged: false, claim: false } );
	return sha;
}

/*
================
materializeBundle

Put a stored blob's bytes at the region's public path by atomic rename
(publishBytesAtomically claims the file and leaves an identical target
untouched). The blob is hashed as it is read: a blob whose bytes are
not its name is corrupt, is removed so the next attempt rebuilds it,
and is never laid down.
================
*/
export async function materializeBundle( recordsRoot, sha, targetPath ) {
	if ( !/^[0-9a-f]{64}$/.test( sha ) ) {
		throw Object.assign( new Error( "Invalid blob digest" ), { code: "SRO_CORRUPT_BLOB" } );
	}
	const blobPath = path.join( outdoorRecordsRoot( recordsRoot ), "blobs", sha );
	const bytes = await readFile( blobPath );
	if ( sha256Hex( bytes ) !== sha ) {
		// Never laid down, and not unlinked either: another writer may
		// have just repaired it (storeBundleBlob), so the corrupt verdict
		// is reported and the caller rebuilds, which repairs the blob
		// from known bytes.
		throw Object.assign(
			new Error( `outdoor bundle blob ${sha.slice( 0, 12 )} does not hash to its name; not materialized` ),
			{ code: "SRO_CORRUPT_BLOB" }
		);
	}
	await publishBytesAtomically( targetPath, bytes );
}

/*
================
regionOutputStands

Whether the file at targetPath is the output the record committed:
its bytes hash to the record's SHA-256. Size is only a cheap reject.
Stat never vouches: a rewrite preserving size and mtime is exactly
the corruption this check exists to catch, so content decides, every
time. Anything else - replaced, truncated, gone - does not stand,
and the region rebuilds or restores.
================
*/
export async function regionOutputStands( record, targetPath ) {
	let info;
	try {
		info = await stat( targetPath );
	} catch ( error ) {
		if ( error.code === "ENOENT" ) return false;
		throw error;
	}
	if ( info.size !== record.outputSize ) {
		return false;
	}
	return (await outdoorFileDigest( targetPath, info )) === record.outputSha256;
}

/*
================
referencesJson

The persisted shape of a record's references: the public paths plus
the SHA-256 of each one's bytes at commit time.
================
*/
function referencesJson( record ) {
	return JSON.stringify( {
		paths: record.references ?? [],
		digests: record.referenceDigests ?? null
	} );
}

/*
================
fingerprintRegionReferences

The [path, sha256] pairs of the outputs a bundle references, as they
stand under the public root now. A missing referenced output fails:
the caller is about to commit a record naming it.
================
*/
// The shared stores' own public files are validated by the
// shared-store gate against their committed records, and their
// per-region subsets by regionSharedDigest. They are not immutable
// per-region references: folding the whole object index into every
// region's reference set would rebuild every region on any index
// change, which is exactly the world-global invalidation the subset
// digests exist to remove.
const GLOBAL_SHARED_REFERENCE_PATHS = new Set( [
	OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH,
	OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH
] );

export async function fingerprintRegionReferences( references, root, digestCache = new Map() ) {
	const digests = [];
	for ( const reference of [ ...new Set( references ?? [] ) ].sort( compareText ) ) {
		if ( GLOBAL_SHARED_REFERENCE_PATHS.has( reference ) ) continue;
		// A commit-time fingerprint always reads the bytes as they
		// stand now: one read serves the digest, and no stat taken
		// before or after it is paired with those bytes (a stat from
		// a different generation than the read would certify bytes
		// nobody hashed).
		digests.push( [ reference, await referencedDigest( reference, root, digestCache ) ] );
	}
	return digests;
}

/*
================
referenceCacheKey / referencedDigest / invalidateReferencedDigests

One referenced output's content hash. The caller's cache coalesces
reads only while they are in flight: regions validated concurrently
that name the same texture share the one read already running, and
the entry is dropped the moment that read settles. A completed read
is never believed again - the next lookup reads the file as it
stands. No stat reading can stand in for that read: an in-place
rewrite that restores the old size and mtime (and, on Windows, the
old ctime, which is the creation time) leaves every stat field
unchanged, so a generation token built from stat fields certifies
bytes nobody hashed. Validation therefore hashes actual bytes, and
the only digests trusted without a read are the producer manifests'
own (the shared stores, verified in prepareRegionSharedContext).
A failed read is never kept: the entry is dropped as the rejection
propagates, so a file restored later in the run is read again.
Publication and repair also invalidate explicitly
(invalidateReferencedDigests), which drops even an in-flight entry:
a caller after the repair starts a fresh read instead of joining
the one that began before it.
================
*/
function referenceCacheKey( root, reference ) {
	return `${root}\0${reference}`;
}

async function referencedDigest( reference, root, digestCache ) {
	const key = referenceCacheKey( root, reference );
	const inFlight = digestCache.get( key );
	if ( inFlight ) {
		return inFlight;
	}
	const pending = outdoorFileDigest( publishedFile( reference, root ) );
	digestCache.set( key, pending );
	try {
		return await pending;
	} finally {
		if ( digestCache.get( key ) === pending ) {
			digestCache.delete( key );
		}
	}
}

export function invalidateReferencedDigests( digestCache, root, references ) {
	for ( const reference of references ?? [] ) {
		digestCache.delete( referenceCacheKey( root, reference ) );
	}
}

/*
================
regionReferencesStand

Whether every output the record's bundle references still holds the
bytes the record committed. Existence is not evidence: contents are
hashed. A record whose references predate digests (referenceDigests
null) cannot certify a nonempty set and does not stand.
================
*/
export async function regionReferencesStand( record, root, digestCache = new Map() ) {
	const references = [ ...new Set( record.references ?? [] ) ]
		.filter( ( reference ) => !GLOBAL_SHARED_REFERENCE_PATHS.has( reference ) )
		.sort( compareText );
	if ( !references.length ) return true;
	if ( !Array.isArray( record.referenceDigests ) ) {
		return false;
	}
	const committed = new Map();
	for ( const pair of record.referenceDigests ) {
		if ( !Array.isArray( pair ) || typeof pair[0] !== "string" || !/^[0-9a-f]{64}$/.test( pair[1] ?? "" ) ) {
			return false;
		}
		committed.set( pair[0], pair[1] );
	}
	for ( const reference of references ) {
		const digest = committed.get( reference );
		if ( !digest ) return false;
		try {
			if ( (await referencedDigest( reference, root, digestCache )) === digest ) continue;
			// referencedDigest read the bytes as they stand (a
			// completed read is never cached), so a disagreement here
			// is genuine: the bytes are not the committed bytes.
			return false;
		} catch ( error ) {
			if ( error.code === "ENOENT" ) return false;
			throw error;
		}
	}
	return true;
}

/*
================
readOutdoorSetRecord / writeOutdoorSetRecord

The whole-set voucher a completed full run leaves in meta: the
builder, the shared scope (one key over every region's consumed
shared subset, outdoorSharedScopeDigest), and one key over every
region's input signature. While a later run reproduces them, every
region's signature stands. The set record never vouches on its own:
findStaleOutdoorRegions still checks that every region's record
exists under this builder, describes these inputs, and that its
output and references stand.
================
*/
function readMeta( recordsRoot, key ) {
	const { db } = openOutdoorActionStore( recordsRoot );
	const row = db.prepare( "SELECT value FROM meta WHERE key = ?" ).get( key );
	return row ? JSON.parse( row.value ) : null;
}

function writeMeta( recordsRoot, key, value ) {
	const { db } = openOutdoorActionStore( recordsRoot );
	db.prepare( "INSERT OR REPLACE INTO meta ( key, value ) VALUES ( ?, ? )" ).run( key, JSON.stringify( value ) );
}

export async function readOutdoorSetRecord( recordsRoot ) {
	return readMeta( recordsRoot, "set" );
}

export async function writeOutdoorSetRecord( recordsRoot, setRecord ) {
	writeMeta( recordsRoot, "set", setRecord );
}

/*
================
readTerrainTileLedger

The terrain tiles each committed record's bundle names (a reused region
re-publishes its tiles from here, so a bundle can never be "current"
while the images it names are missing).
================
*/
export async function readTerrainTileLedger( recordsRoot ) {
	const records = await readRegionRecords( recordsRoot );
	const tiles = new Map();
	for ( const [id, record] of records ) {
		if ( Array.isArray( record.tiles ) ) tiles.set( id, record.tiles );
	}
	return tiles;
}

/*
================
outdoorBuilderHash

The builder identity every region and shared-store record is keyed by:
what the builder's byte code reaches (OUTDOOR_BYTE_CODE) plus the
seasonal layer table's bytes, which change the bundles' layer tags
without touching any code. It names what built a region; it forces
nothing.

Until 2026-12-02 it was the code closure of the whole builder program,
so a change to anything the pass reached rebuilt every region: a fix to
the claim audit's path walker cost 2,123 regions (#5087). The reach now
also stops at OUTDOOR_BYTE_CODE_STOPS; naming them moved this hash once
(#5204 item 5).
================
*/
export async function outdoorBuilderHash() {
	const directory = path.dirname( fileURLToPath( import.meta.url ) );
	const byteCode = await exportsCodeHash(
		OUTDOOR_BYTE_CODE.map( ( { file, names } ) => ({ file: path.join( directory, file ), names }) ),
		rebuildRoot,
		OUTDOOR_BYTE_CODE_STOPS.map( ( { file } ) => path.join( rebuildRoot, file ) )
	);
	const layerTable = await gameFileBytesOrEmpty( WORLD_LAYER_TABLE_GAME_PATH );
	return sha256Hex( `${byteCode}:${sha256Hex( layerTable )}` );
}

/*
================
gameFileBytesOrEmpty

A game file's bytes through the tree the build reads, or an empty
buffer when no layer holds it (the layer table is optional).
================
*/
async function gameFileBytesOrEmpty( gamePath ) {
	try {
		return buildGameTree().read( gamePath );
	} catch ( error ) {
		if ( error.code === "ENOENT" ) return Buffer.alloc( 0 );
		throw error;
	}
}

/*
================
outdoorSharedInputDigest

The digest of what every region bundle resolves through: the map object
and tile catalogues, the seasonal layer table, and the shared object
and render stores as published. Any change rebuilds every region whose
record folded the old digest, because a bundle embeds object ids and
collision rows from them.
================
*/
export async function outdoorSharedInputDigest( publicRootPath = publicRoot ) {
	const gameFiles = [ "Map/object.ifo", "Map/tile2d.ifo", WORLD_LAYER_TABLE_GAME_PATH ];
	const publicFiles = [
		publicPathToFile( OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH, publicRootPath ),
		publicPathToFile( OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH, publicRootPath )
	];
	const digests = [
		...(await Promise.all( gameFiles.map( ( gamePath ) => gameDigestOrAbsent( gamePath ) ) )),
		...(await Promise.all( publicFiles.map( fileDigestOrAbsent ) ))
	];
	return sha256Hex( digests.join( ":" ) );
}

/*
================
gameDigestOrAbsent

A game file's SHA-256 through the tree the build reads, or a fixed
marker when no layer holds it, so adding or removing it changes the
digest. Overlay files hash through the build's file-digest cache
(outdoorFileDigest), as the fs reads they replace did.
================
*/
async function gameDigestOrAbsent( gamePath ) {
	const digest = await gameReadDigest( gamePath, ( file ) => outdoorFileDigest( file ) );
	return digest === GAME_MISSING_DIGEST ? "absent" : digest;
}

/*
================
outdoorRegionInputDigest

The digest of one sector's own source files (outdoorRegionInputPaths)
under the shared digest. Equal digests mean the builder would read the
same bytes.
================
*/
export async function outdoorRegionInputDigest( sector, sharedDigest ) {
	return outdoorRegionInputDigestFromSignature( await outdoorRegionInputSignature( sector ), sharedDigest );
}

/*
================
outdoorRegionInputDigestFromSignature

The input digest of a sector whose content signature is already
computed: the digest is a pure fold of the signature's per-file
hashes under the shared identity, so a caller holding the signature
(the builder's loop, the stale check) never hashes the same four
files a second time to learn it. One read generation serves both.
================
*/
export function outdoorRegionInputDigestFromSignature( signature, sharedDigest ) {
	return sha256Hex( `${sharedDigest}:${signature}` );
}

/*
================
outdoorRegionInputSignature

One sector's input files as content: each file's SHA-256, or absent.
Equal signatures mean the files hold the bytes the recorded digest
was computed from, so the digest still describes them. Stat is never
trusted here: a content change preserving size and mtime must move
the signature, because it moves what the builder would read. A
signature is only ever persisted inside a region's record at commit
time, after its bundle exists - a signature recorded before a
successful build could vouch for inputs the old bundle never saw.
================
*/
export async function outdoorRegionInputSignature( sector, knownO2Hash = null ) {
	// knownO2Hash is the .o2 content hash from the one read this run
	// already made of that file (prepareRegionSharedContext's
	// o2HashById, or a producer's handover): the signature folds that
	// read generation in instead of hashing the .o2 a second time.
	const parts = await Promise.all(
		outdoorRegionInputPaths( sector ).map( ( gamePath, index ) =>
			index === 2 && knownO2Hash ? knownO2Hash : gameDigestOrAbsent( gamePath )
		)
	);
	return parts.join( ":" );
}

/*
================
outdoorInputSetKey

One key for the whole input set: the builder and the shared digest
over every region's stat signature, regions in id order. While it
matches the set record's, the recorded digests vouch for every bundle;
on a miss it names the regions whose signatures moved.
================
*/
export function outdoorInputSetKey( builderHash, sharedDigest, signaturesByRegion ) {
	const lines = [ ...signaturesByRegion ].sort( ( [a], [b] ) => compareText( a, b ) )
		.map( ( [regionId, signature] ) => `${regionId}=${signature}` );
	return sha256Hex( `${builderHash}:${sharedDigest}:${lines.join( "\n" )}` );
}

/*
================
outdoorRegionInputPaths

The game paths one sector's bundle is built from: discovery requires
all four.
================
*/
function outdoorRegionInputPaths( sector ) {
	return [ `${sector.mapBasePath}.m`, `${sector.mapBasePath}.t`, `${sector.mapBasePath}.o2`, sector.navmeshPath ];
}

/*
================
fileDigestOrAbsent

A file's SHA-256, or a fixed marker when it does not exist (the layer
table is optional), so adding or removing it changes the digest.
================
*/
async function fileDigestOrAbsent( file ) {
	try {
		return await outdoorFileDigest( file );
	} catch ( error ) {
		if ( error.code === "ENOENT" ) return "absent";
		throw error;
	}
}

/*
================
prepareRegionSharedContext / regionSharedDigest

What one region's bundle actually consumes from the shared stores,
per region: the shared render identity and the tile catalogue (every
bundle embeds them), plus - for exactly the objects this sector
places - their index rows and, following each row's own dependency
links (meshPaths and materialPaths, through compound branches), the
mesh files and material sets those rows name. A placement-count
change in an unrelated sector moves no other region's digest, because
placement counts are excluded and only the sector's own objects enter
its subset.

The content identities consumed here are the producers' own, and
the validation contract is explicit: both producer manifests are
verified against the actual files, once, here - the object index's
bytes must hash to the object store record's committed outputSha256,
and the shared render file's bytes must hash to the render store
record's committed outputSha256. A record's stored digest alone
never vouches for a file this context has not hashed. Each mesh then
enters by the sha256 the verified index itself carries. No shared
file is re-hashed per region. The lookup maps are built once, here,
not once per region. Sector usage keys are the full parser/content
key ("<parser identity>:<.o2 content hash>"): a row written by a
different parser, or for different bytes, is re-parsed from the
buffer at hand. Returns a context whose regionSharedDigest is null
for a sector with no usage, no trusted manifest, or a row whose
links do not resolve: such a region has no shared identity and is
never committed or reused. parserIdentity names the parser that
wrote the usage rows (the builder's identity) and is required
whenever sectors are named: a caller that cannot name its parser
re-parses every sector by accident, so that is refused instead of
silently paid. preparedUsage, when a producer in this same action
already read the .o2 files (the object store's collector), hands
their content hashes - and optionally their parsed usage - straight
to this context: those bytes are not read a second time. The
context also carries each sector's .o2 content hash (o2HashById),
so a caller computing input signatures reuses the same single read
generation instead of hashing the .o2 again.
================
*/
/**
 * @param {string} recordsRoot
 * @param {string} [publicRootPath]
 * @param {any[]} [sectors]
 * @param {string | null} [parserIdentity]
 * @param {Map<string, string | { contentHash: string, ids?: any[] }> | null} [preparedUsage]
 */
export async function prepareRegionSharedContext(
	recordsRoot,
	publicRootPath = publicRoot,
	sectors = [],
	parserIdentity = null,
	preparedUsage = null
) {
	if ( sectors.length > 0 && !parserIdentity ) {
		throw new Error( "prepareRegionSharedContext requires the parser identity that keyed the sector usage rows" );
	}
	const tree = buildGameTree();
	let index = null;
	let indexDigest = null;
	try {
		const indexBytes = await readFile( publicPathToFile( OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH, publicRootPath ) );
		const objectRecord = readSharedRecord( recordsRoot, "object-index" );
		// The index is a producer manifest: consume its embedded
		// content identities only while the manifest itself is the one
		// its producer committed. A hand-edited or foreign index has no
		// standing here.
		if ( objectRecord && objectRecord.outputSha256 === sha256Hex( indexBytes ) ) {
			index = JSON.parse( indexBytes.toString( "utf8" ) );
			indexDigest = objectRecord.outputSha256;
		}
	} catch ( error ) {
		if ( error.code !== "ENOENT" ) throw error;
	}
	// The render identity is verified the same way: the record's
	// stored digest counts only while the file on disk hashes to it.
	// A corrupted render file therefore yields no identity (every
	// region is stale), never a trusted stored digest.
	let renderDigest = null;
	const renderRecord = readSharedRecord( recordsRoot, "render-assets" );
	if ( renderRecord && /^[0-9a-f]{64}$/.test( renderRecord.outputSha256 ?? "" ) ) {
		try {
			const renderBytes = await readFile(
				publicPathToFile( OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH, publicRootPath )
			);
			if ( sha256Hex( renderBytes ) === renderRecord.outputSha256 ) {
				renderDigest = renderRecord.outputSha256;
			}
		} catch ( error ) {
			if ( error.code !== "ENOENT" ) throw error;
		}
	}
	const bsrById = new Map();
	const meshBySourcePath = new Map();
	const materialBySourcePath = new Map();
	if ( index ) {
		for ( const row of index.bsr ?? [] ) bsrById.set( row.objectId, row );
		for ( const mesh of index.meshFiles ?? [] ) meshBySourcePath.set( sharedPathKey( mesh.sourcePath ), mesh );
		for ( const set of index.materialSets ?? [] ) materialBySourcePath.set( sharedPathKey( set.sourcePath ), set );
	}
	// Sector usage is verified against the actual .o2 bytes, from the
	// same single read that hashes them: a cached row counts only
	// while its signature names these bytes; anything else is parsed
	// from the buffer just read, never trusted from the row alone.
	// A sector whose producer already read its .o2 in this action
	// (preparedUsage) is not read again: its handed-over content hash
	// keys the same row check, and handed-over usage stands as the
	// parse of exactly those bytes.
	const usageById = new Map();
	const o2HashById = new Map();
	// Without both trusted producer manifests no sector can have a
	// shared identity at all (regionSharedDigest is null), so usage
	// established here could certify nothing: the .o2 files are not
	// even read. This is the cold-store case - records exist but the
	// shared stores were never committed under this builder.
	const usageCertifiable = Boolean( index && renderDigest );
	for ( const sector of usageCertifiable ? sectors : [] ) {
		const id = String( sector.id );
		// The sector's own base names its .o2; a sector carrying only
		// coordinates names it by them (discovery sets both to agree).
		const o2GamePath = sector.mapBasePath ?
			`${sector.mapBasePath}.o2` :
			`Map/${sector.sectorY}/${sector.sectorX}.o2`;
		const prepared = preparedUsage?.get( id );
		const preparedHash = typeof prepared === "string" ? prepared : prepared?.contentHash;
		if ( preparedHash ) {
			o2HashById.set( id, preparedHash );
			if ( prepared && typeof prepared === "object" && Array.isArray( prepared.ids ) ) {
				usageById.set( id, { signature: `${parserIdentity}:${preparedHash}`, ids: prepared.ids } );
				continue;
			}
			const handedRow = readSectorUsage( recordsRoot, id );
			if ( handedRow && handedRow.signature === `${parserIdentity}:${preparedHash}` ) {
				usageById.set( id, handedRow );
				continue;
			}
		}
		let bytes;
		try {
			bytes = tree.read( o2GamePath );
		} catch ( error ) {
			if ( error.code !== "ENOENT" ) throw error;
			usageById.set( id, null );
			o2HashById.set( id, "absent" );
			continue;
		}
		const contentHash = sha256Hex( bytes );
		o2HashById.set( id, contentHash );
		const cached = readSectorUsage( recordsRoot, id );
		// The full parser/content key: a row counts only when it was
		// written by this parser for exactly these bytes. A suffix
		// match would let a foreign parser's row (or a row keyed by
		// another identity entirely) vouch for contents it never saw.
		if ( cached && parserIdentity && cached.signature === `${parserIdentity}:${contentHash}` ) {
			usageById.set( id, cached );
		} else {
			const counts = new Map();
			for ( const placement of parseJmxMapObjectPlacementO2( bytes, o2GamePath ).placements ) {
				counts.set( placement.objectId, (counts.get( placement.objectId ) ?? 0) + 1 );
			}
			usageById.set( id, {
				signature: parserIdentity ? `${parserIdentity}:${contentHash}` : `unkeyed:${contentHash}`,
				ids: [ ...counts ].sort( ( left, right ) => left[0] - right[0] )
			} );
		}
	}
	const tileDigest = await gameDigestOrAbsent( "Map/tile2d.ifo" );
	// The generation stamp of everything this context verified: the
	// two producer manifests' digests, the tile catalogue and every
	// prepared sector's .o2 content hash. A consumer handed this
	// context re-derives the stamp from the context's own fields
	// before trusting it (findStaleOutdoorRegions), so a context
	// assembled from mixed generations has no standing.
	const binding = preparedContextBinding( {
		recordsRoot,
		publicRoot: publicRootPath,
		parserIdentity
	} );
	const generation = preparedContextGeneration( binding, { renderDigest, tileDigest, indexDigest, o2HashById } );
	return {
		recordsRoot,
		index,
		indexDigest,
		bsrById,
		meshBySourcePath,
		materialBySourcePath,
		usageById,
		o2HashById,
		renderDigest,
		tileDigest,
		generation
	};
}

/*
================
sharedPathKey

The lookup key of a shared source path: separators folded, case
folded, as the path matching elsewhere in this pipeline does.
================
*/
function sharedPathKey( sourcePath ) {
	return String( sourcePath ?? "" ).replaceAll( "\\", "/" ).toLowerCase();
}

/*
================
semanticSharedValue

A BSR row as the region semantically consumes it: placement counts
removed at every depth (the top row's, and each compound branch's),
because a count is world usage, not this region's dependency. A mesh
or material change keeps its full weight.
================
*/
function semanticSharedValue( value ) {
	if ( Array.isArray( value ) ) return value.map( semanticSharedValue );
	if ( value && typeof value === "object" ) {
		return Object.fromEntries(
			Object.entries( value )
				.filter( ( [key] ) => key !== "placementCount" )
				.map( ( [key, entry] ) => [ key, semanticSharedValue( entry ) ] )
		);
	}
	return value;
}

/*
================
collectDependencyLinks

The mesh and material source paths one BSR row actually links to: its
own meshPaths/materialPaths and, for a compound, every branch's. The
row's own sourcePath is not a mesh link - a foo.bsr naming foo.bms
through meshPaths consumes that mesh; one that does not, does not.
================
*/
function collectDependencyLinks( node, links ) {
	if ( !node || typeof node !== "object" ) return;
	for ( const meshPath of node.meshPaths ?? [] ) links.mesh.add( sharedPathKey( meshPath ) );
	for ( const materialPath of node.materialPaths ?? [] ) links.material.add( sharedPathKey( materialPath ) );
	for ( const branch of node.branches ?? [] ) collectDependencyLinks( branch, links );
}

export function regionSharedDigest( context, sectorId ) {
	if ( !context.index || !context.renderDigest ) return null;
	// Only usage the context itself established counts: a sector the
	// context never prepared has no verified usage here, and reading
	// its stored row directly would trust a signature nobody checked
	// against the .o2 bytes and the parser that wrote it.
	if ( !context.usageById.has( String( sectorId ) ) ) return null;
	const usage = context.usageById.get( String( sectorId ) );
	if ( !usage ) return null;
	const ids = [ ...new Set( usage.ids.map( ( [objectId] ) => objectId ) ) ].sort( ( a, b ) => a - b );
	const parts = [];
	for ( const objectId of ids ) {
		const row = context.bsrById.get( objectId );
		if ( !row ) return null;
		parts.push( JSON.stringify( semanticSharedValue( row ) ) );
		const links = { mesh: new Set(), material: new Set() };
		collectDependencyLinks( row, links );
		for ( const meshKey of [ ...links.mesh ].sort( compareText ) ) {
			const mesh = context.meshBySourcePath.get( meshKey );
			if ( !mesh || !/^[0-9a-f]{64}$/.test( mesh.sha256 ?? "" ) ) return null;
			parts.push( `mesh:${mesh.sourcePath}:${mesh.sha256}` );
		}
		for ( const materialKey of [ ...links.material ].sort( compareText ) ) {
			const set = context.materialBySourcePath.get( materialKey );
			if ( !set ) return null;
			parts.push( `material:${set.sourcePath}:${JSON.stringify( semanticSharedValue( set ) )}` );
		}
	}
	return sha256Hex( `${context.renderDigest}:${context.tileDigest}:${parts.join( "\n" )}` );
}

/*
================
outdoorSharedScopeDigest

One key over every listed region's consumed shared subset, in id
order: the set record's shared scope. Semantic subsets, never the
shared files themselves - an unrelated sector's placement-count
change moves no region's subset, so it moves no scope either. Null
when any region has no shared identity.
================
*/
export function outdoorSharedScopeDigest( context, sectorIds ) {
	const lines = [];
	for ( const sectorId of [ ...sectorIds ].map( String ).sort( compareText ) ) {
		const digest = regionSharedDigest( context, sectorId );
		if ( !digest ) return null;
		lines.push( `${sectorId}=${digest}` );
	}
	return sha256Hex( lines.join( "\n" ) );
}

/*
================
findStaleOutdoorRegions

The sectors whose committed record does not vouch for their bundle
under this builder and these inputs, whose record is missing, or
whose bundle or referenced outputs on disk are not the record's
bytes. The resource build refuses them: a stale bundle loads, but
names objects the published index may not hold. Only committed
region records vouch - no legacy ledger is consulted.

Every branch applies the same integrity checks: the record exists
under this builder, its output hashes to the record, and every
referenced output still holds its committed bytes. A matching set
record only skips the per-region input digests; it never skips
record, output or reference integrity. A region with no shared
dependency identity (regionSharedDigest null) is stale. options.regionDigest and
options.builderHash replace the digest and builder computations (a
test counts the calls to prove the unchanged case makes none).
options.publicRoot says where the bundles live; options.recordsRoot
where the store lives; the two never fall back to each other.
================
*/
export async function findStaleOutdoorRegions( options = {} ) {
	const outputPublicRoot = options.publicRoot ?? publicRoot;
	const sectors = options.sectors;
	const regionDigest = options.regionDigest ?? outdoorRegionInputDigest;
	const builderHash = options.builderHash ?? (await outdoorBuilderHash());
	// Records load by indexed query, one region at a time: validating
	// one region (or a world) never loads the whole store into memory.
	const recordCache = new Map();
	const recordFor = ( regionId ) => {
		const id = String( regionId );
		if ( !recordCache.has( id ) ) {
			recordCache.set( id, readRegionRecord( options.recordsRoot, id ) ?? null );
		}
		return recordCache.get( id ) ?? undefined;
	};
	const outputPath = ( sector ) =>
		publishedFile(
			`${OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH}/region-${String( sector.id ).replace( /^0x/, "" )}.json`,
			outputPublicRoot
		);
	const referenceCache = new Map();

	// Changed-only scheduling: a sector with no committed record is
	// stale by that fact alone, so its input files are never hashed
	// and its .o2 never parsed in this check. The shared context is
	// prepared for exactly the sectors that can still be vouched
	// for - every sector when a set record exists (its scope keys
	// every region's subset), otherwise only the record-bearing
	// ones. The context reads each prepared sector's .o2 once, and
	// signatures fold that read's hash in (signatureFor), so no
	// sector's .o2 is read twice in one check - not even a sector
	// whose usage row is missing and must be parsed. Signatures are
	// likewise lazy: computed for a sector only when a record (or
	// the set record's key) actually asks for them. While the
	// whole-set key over the signatures and the shared scope match
	// the set record's, no region's inputs or consumed shared
	// subsets moved, and staleness is a question about records,
	// outputs and references. A matching set record alone never
	// vouches - this block is exactly that check.
	const setRecord = await readOutdoorSetRecord( options.recordsRoot );
	// Immutable input-generation ownership: a caller that already
	// established this action's verified identities under the
	// publication lock (the builder handing its shared context and
	// sector usage to the publication gate) passes them in, and
	// they flow through instead of being re-derived - no .o2 is
	// re-read and no usage re-parsed here. A standalone caller
	// (the production loader) brings neither and establishes its
	// own, exactly as before. Prepared identities are only ever
	// consumed inside the lock that owns their generation (the
	// lock covers the overlay roots they were established from),
	// and a prepared context must re-derive its own generation
	// stamp: identities assembled from mixed generations - or
	// offered by a caller holding no lock - have no standing here.
	if ( options.preparedSharedContext || options.preparedSectorUsage ) {
		if ( !writerContext.getStore()?.active ) {
			throw new Error( "prepared outdoor identities require the publication lock that owns their generation" );
		}
		const prepared = options.preparedSharedContext;
		if ( prepared ) {
			const binding = preparedContextBinding( {
				recordsRoot: options.recordsRoot,
				publicRoot: outputPublicRoot,
				parserIdentity: builderHash
			} );
			if ( preparedContextGeneration( binding, prepared ) !== prepared.generation ) {
				throw new Error(
					"prepared outdoor shared context is not this action's verified generation " +
						"(another action, root, parser or producer generation)"
				);
			}
		}
	}
	const preparedSectors = setRecord ?
		sectors :
		sectors.filter( ( sector ) => recordFor( sector.id ) );
	const sharedContext = options.preparedSharedContext ??
		(await prepareRegionSharedContext(
			options.recordsRoot,
			outputPublicRoot,
			preparedSectors,
			builderHash,
			options.preparedSectorUsage ?? null
		));
	const signatures = new Map();
	const signatureFor = async ( sector ) => {
		const id = String( sector.id );
		if ( !signatures.has( id ) ) {
			signatures.set(
				id,
				await outdoorRegionInputSignature( sector, sharedContext.o2HashById.get( id ) )
			);
		}
		return signatures.get( id );
	};
	const sharedScope = setRecord ?
		outdoorSharedScopeDigest( sharedContext, sectors.map( ( sector ) => sector.id ) ) :
		null;
	if ( sharedScope && setRecord.builderHash === builderHash && setRecord.sharedDigest === sharedScope ) {
		await mapWithConcurrency(
			sectors,
			options.jobs ?? 1,
			async ( sector ) => signatureFor( sector )
		);
	}
	if (
		sharedScope && setRecord && setRecord.builderHash === builderHash && setRecord.sharedDigest === sharedScope &&
		setRecord.setKey === outdoorInputSetKey( builderHash, sharedScope, signatures )
	) {
		const stale = [];
		await mapWithConcurrency( sectors, options.jobs ?? 1, async ( sector ) => {
			const record = recordFor( sector.id );
			// The record must describe these inputs, not merely exist
			// under this builder: a partial build under another input
			// generation (signature B) leaves its record behind when the
			// inputs return to A and the set key matches A again. Only
			// the signature comparison catches that; the bundle B record
			// would otherwise validate A's set.
			if (
				!record || record.builderHash !== builderHash ||
				record.sharedDigest !== regionSharedDigest( sharedContext, String( sector.id ) ) ||
				record.signature !== signatures.get( String( sector.id ) )
			) {
				stale.push( sector.id );
				return;
			}
			if (
				!(await regionOutputStands( record, outputPath( sector ) )) ||
				!(await regionReferencesStand( record, outputPublicRoot, referenceCache ))
			) {
				stale.push( sector.id );
			}
		} );
		return stale.sort( compareText );
	}
	const stale = [];
	await mapWithConcurrency( sectors, options.jobs ?? 1, async ( sector ) => {
		const id = String( sector.id );
		const record = recordFor( id );
		if ( !record ) {
			stale.push( sector.id );
			return;
		}
		// A region with no shared identity is stale however its
		// output stands, so that verdict comes first: hashing the
		// bundle and its references could not change it.
		const regionShared = regionSharedDigest( sharedContext, id );
		if ( !regionShared ) {
			stale.push( sector.id );
			return;
		}
		// Reference integrity applies here exactly as in the matching
		// branch: a corrupted texture is stale whichever way the set
		// key fell.
		if (
			!(await regionOutputStands( record, outputPath( sector ) )) ||
			!(await regionReferencesStand( record, outputPublicRoot, referenceCache ))
		) {
			stale.push( sector.id );
			return;
		}
		// The signature stands where the digest was recorded, the
		// region's consumed shared subset stands with it, and this
		// builder built it: these bytes are the digested bytes. Only
		// that region is ever named. The signature is computed here,
		// for this record-bearing sector only (signatureFor).
		const signature = await signatureFor( sector );
		if ( record.sharedDigest === regionShared && signature === record.signature ) {
			if ( record.builderHash !== builderHash ) {
				stale.push( sector.id );
			}
			return;
		}
		// Without a test seam, the digest derives from the signature
		// just computed: the same four files are not hashed a second
		// time to learn what the signature already says.
		const currentDigest = options.regionDigest ?
			await regionDigest( sector, regionShared ) :
			outdoorRegionInputDigestFromSignature( signature, regionShared );
		if (
			record.inputDigest !== currentDigest ||
			record.builderHash !== builderHash
		) {
			stale.push( sector.id );
		}
	} );
	return stale.sort( compareText );
}
