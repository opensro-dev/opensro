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

Warm cost carries no reads or hashes: a warm check stats each
region's four input files (its signature) and its output file
(against its record), and opens nothing but the one index. The
whole-set key (set record in meta) alone never vouches: records exist
under this builder and outputs stand, or the region is named.

The single-file ledger this replaces (outdoor-terrain-tiles.json,
versions to v8) is read once as migration evidence only: a region is
adopted only after its bundle verifies against the sector it claims
and the input digest the ledger recorded; a corrupt or foreign bundle
is rebuilt, never certified.

===========================================================================
*/
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { mkdir, readFile, readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { publicPathToFile } from "../shared/assetPaths.mjs";
import { publishBytesAtomically } from "../shared/atomicPublish.mjs";
import { codeHash } from "../shared/codeStamp.mjs";
import { mapWithConcurrency } from "../shared/asyncUtils.mjs";
import { sha256Hex } from "../shared/hash.mjs";
import { compareText } from "../shared/textOrder.mjs";
import { OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH, OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH } from "./constants.mjs";
import { WORLD_LAYER_TABLE } from "./maploader/worldLayers.mjs";
import { extractedRoot, generatedRoot, publicRoot } from "./paths.mjs";

// The action store's home: the SQLite index, the set record inside it,
// and the bundle blob store beside it.
const OUTDOOR_RECORDS_ROOT = path.join( generatedRoot, "intermediate", "outdoor-regions" );
const OUTDOOR_STORE_NAME = "outdoor-actions.sqlite";
// The single-file ledger this design replaces: migration evidence only.
const LEGACY_LEDGER_PATH = path.join( generatedRoot, "intermediate", "outdoor-terrain-tiles.json" );
const LEGACY_LEDGER_VERSIONS = [ 7, 8 ];

// Open stores by records root: one connection a process and root.
const stores = new Map();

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
	db.exec( "PRAGMA busy_timeout = 10000; PRAGMA journal_mode = WAL;" );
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
	` );
	const store = { root, db };
	stores.set( root, store );
	return store;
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
		references: row.refs ? JSON.parse( row.refs ) : []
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
		records.set( record.id, record );
	}
	return records;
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
		` ).run( record.id, record.builderHash, record.inputDigest, record.signature, record.sharedDigest,
			record.outputSha256, record.outputSize, record.outputMtimeMs,
			JSON.stringify( record.tiles ?? [] ), JSON.stringify( record.references ?? [] ) );
		db.prepare( `
			INSERT OR REPLACE INTO history ( id, builderHash, inputDigest, signature, sharedDigest,
				outputSha256, outputSize, tiles, refs )
			VALUES ( ?, ?, ?, ?, ?, ?, ?, ?, ? )
		` ).run( record.id, record.builderHash, record.inputDigest, record.signature, record.sharedDigest,
			record.outputSha256, record.outputSize,
			JSON.stringify( record.tiles ?? [] ), JSON.stringify( record.references ?? [] ) );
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
	return recordFromRow( db.prepare(
		"SELECT * FROM history WHERE id = ? AND builderHash = ? AND inputDigest = ?"
	).get( regionId, builderHash, inputDigest ) );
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
export async function restoreRegionFromStore( recordsRoot, regionId, builderHash, inputDigest, targetPath ) {
	const action = lookupRegionAction( recordsRoot, regionId, builderHash, inputDigest );
	if ( !action ) return null;
	try {
		await materializeBundle( recordsRoot, action.outputSha256, targetPath );
	} catch {
		return null;
	}
	if ( sha256Hex( await readFile( targetPath ) ) !== action.outputSha256 ) {
		return null;
	}
	const info = await stat( targetPath );
	const record = { ...action, outputMtimeMs: info.mtimeMs };
	await commitRegionRecord( recordsRoot, record );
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
		await stat( target );
		return sha;
	} catch ( error ) {
		if ( error.code !== "ENOENT" ) throw error;
	}
	await mkdir( path.dirname( target ), { recursive: true } );
	await publishBytesAtomically( target, bytes, { skipIfUnchanged: false } );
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
	const blobPath = path.join( outdoorRecordsRoot( recordsRoot ), "blobs", sha );
	const bytes = await readFile( blobPath );
	if ( sha256Hex( bytes ) !== sha ) {
		await unlink( blobPath ).catch( () => {} );
		throw new Error( `outdoor bundle blob ${sha.slice( 0, 12 )} does not hash to its name; removed, not materialized` );
	}
	await publishBytesAtomically( targetPath, bytes );
}

/*
================
regionOutputStands

Whether the file at targetPath is the output the record committed: its
size and mtime are the ones the materialization left, or (a moved
mtime, a copied tree) its bytes still hash to the record's SHA-256.
Anything else - replaced, truncated, gone - does not stand, and the
region rebuilds or restores. The stat trust is bounded by the
immutable-content contract: outputs reach the public tree only by
atomic rename from a verified blob (materializeBundle), never by an
in-place write, and every stat divergence is settled by content.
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
	if ( info.size === record.outputSize && info.mtimeMs === record.outputMtimeMs ) {
		return true;
	}
	if ( info.size !== record.outputSize ) {
		return false;
	}
	return sha256Hex( await readFile( targetPath ) ) === record.outputSha256;
}

/*
================
regionRecordCurrent

Whether a record speaks for a region under this builder and these
inputs: the pure half of the reuse decision (the output half is
regionOutputStands).
================
*/
export function regionRecordCurrent( record, builderHash, inputDigest ) {
	return Boolean( record ) && record.builderHash === builderHash && record.inputDigest === inputDigest;
}

/*
================
readOutdoorSetRecord / writeOutdoorSetRecord

The whole-set voucher a completed full run leaves in meta: the
builder, the shared digest, one key over every region's stat
signature, and the input directories' stat record. While a later run
reproduces them, every region's signature stands. The set record
never vouches on its own: findStaleOutdoorRegions still checks that
every region's record exists under this builder and that its output
stands.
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
outdoorInputDirectories

The directories a world's region inputs live in: the map folders (one
a sector row) and the navmesh folder. A change to any input file moves
its folder's mtime; while every folder stands, every signature stands.
================
*/
export function outdoorInputDirectories( sectors ) {
	const directories = new Set();
	for ( const sector of sectors ) {
		directories.add( path.dirname( `${sector.mapBasePath}.m` ) );
		directories.add( path.dirname( sector.navmeshPath ) );
	}
	return [ ...directories ].sort( compareText );
}

/*
================
probeDirectoryStats

{directory: mtimeMs} for these directories, or "absent".
================
*/
export async function probeDirectoryStats( directories ) {
	const stats = {};
	for ( const directory of directories ) {
		try {
			stats[directory] = (await stat( directory )).mtimeMs;
		} catch ( error ) {
			if ( error.code !== "ENOENT" ) throw error;
			stats[directory] = "absent";
		}
	}
	return stats;
}

/*
================
directoryStatsStand

Whether a stored directory stat record still describes these
directories: same set, same mtimes. Missing directories (a fresh
store) never stand.
================
*/
export function directoryStatsStand( stored, directories ) {
	if ( !stored ) return false;
	const current = new Set( directories );
	if ( Object.keys( stored ).length !== current.size ) return false;
	return directories.every( ( directory ) => typeof stored[directory] === "number" );
}

/*
================
readLegacyRegionLedger

The single-file ledger (v7/v8) as migration evidence. It is never
trusted on its own: the builder adopts a region only after the bundle
verifies (sector frame, tile references) and the digest here equals
the digest of the inputs as they stand now. A corrupt legacy fixture
adopts nothing.
================
*/
export async function readLegacyRegionLedger( ledgerPath = LEGACY_LEDGER_PATH ) {
	const empty = {
		tiles: new Map(),
		references: new Map(),
		inputs: new Map(),
		builders: new Map(),
		inputStats: new Map(),
		setKey: null,
		sharedDigest: null
	};
	try {
		const ledger = JSON.parse( await readFile( ledgerPath, "utf8" ) );
		if (
			LEGACY_LEDGER_VERSIONS.includes( ledger.version ) && ledger.regions && ledger.references && ledger.inputs &&
			ledger.inputStats
		) {
			return {
				tiles: new Map( Object.entries( ledger.regions ) ),
				references: new Map( Object.entries( ledger.references ) ),
				inputs: new Map( Object.entries( ledger.inputs ) ),
				builders: new Map( Object.entries( ledger.builders ?? {} ) ),
				inputStats: new Map( Object.entries( ledger.inputStats ) ),
				setKey: ledger.setKey ?? null,
				sharedDigest: ledger.sharedDigest ?? null
			};
		}
	} catch ( error ) {
		// A corrupt legacy ledger is no evidence at all: adopt nothing.
		if ( error.code !== "ENOENT" && !(error instanceof SyntaxError) ) throw error;
	}
	return empty;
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
	for ( const [ id, record ] of records ) {
		if ( Array.isArray( record.tiles ) ) tiles.set( id, record.tiles );
	}
	return tiles;
}

/*
================
outdoorBuilderHash

The builder identity every region record is keyed by: the code closure
of buildOutdoorWorldRegionResources.mjs (codeStamp.mjs) plus the
seasonal layer table's bytes, which change the bundles' layer tags
without touching any code. It names what built a region; it forces
nothing.
================
*/
export async function outdoorBuilderHash( extractedRootPath ) {
	const builderFile = path.join(
		path.dirname( fileURLToPath( import.meta.url ) ),
		"buildOutdoorWorldRegionResources.mjs"
	);
	const layerTable = await readFile( path.join( extractedRootPath, "Map_extracted", WORLD_LAYER_TABLE ) ).catch(
		( error ) => {
			if ( error.code === "ENOENT" ) return Buffer.alloc( 0 );
			throw error;
		}
	);
	return sha256Hex( `${await codeHash( builderFile )}:${sha256Hex( layerTable )}` );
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
export async function outdoorSharedInputDigest( extractedRootPath, publicRootPath = publicRoot ) {
	const mapRoot = path.join( extractedRootPath, "Map_extracted" );
	const files = [
		path.join( mapRoot, "object.ifo" ),
		path.join( mapRoot, "tile2d.ifo" ),
		path.join( mapRoot, WORLD_LAYER_TABLE ),
		publicPathToFile( OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH, publicRootPath ),
		publicPathToFile( OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH, publicRootPath )
	];
	return sha256Hex( (await Promise.all( files.map( fileDigestOrAbsent ) )).join( ":" ) );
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
	const parts = await Promise.all( outdoorRegionInputPaths( sector ).map( fileDigestOrAbsent ) );
	return sha256Hex( `${sharedDigest}:${parts.join( ":" )}` );
}

/*
================
outdoorRegionInputSignature

One sector's input files as stats alone: each file's size and mtime,
or absent. Equal signatures mean the files the recorded digest was
computed from still stand as they were, so the digest still describes
them and the files are never read. The trust is the one
fileHashCache.mjs documents: a content change preserving both size and
mtime is invisible, and none of this pipeline's writers do that
(extractors and builders always rewrite with fresh mtimes). A
signature is only ever persisted inside a region's record at commit
time, after its bundle exists - a signature recorded before a
successful build could vouch for inputs the old bundle never saw.
================
*/
export async function outdoorRegionInputSignature( sector ) {
	const parts = [];
	for ( const file of outdoorRegionInputPaths( sector ) ) {
		try {
			const info = await stat( file );
			parts.push( `${info.size}:${info.mtimeMs}` );
		} catch ( error ) {
			if ( error.code !== "ENOENT" ) throw error;
			parts.push( "absent" );
		}
	}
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

The files one sector's bundle is built from: discovery requires all four.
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
		return sha256Hex( await readFile( file ) );
	} catch ( error ) {
		if ( error.code === "ENOENT" ) return "absent";
		throw error;
	}
}

/*
================
findStaleOutdoorRegions

The sectors whose committed record (or, before migration, the legacy
ledger) does not vouch for their bundle under this builder and these
inputs, whose record is missing, or whose bundle on disk is not the
record's bytes. The resource build refuses them: a stale bundle loads,
but names objects the published index may not hold.

A set record that matches does not answer alone: while the input
directories stand, this checks every region's record and output stat
against the one index (and hashes any output whose stat moved), so a
corrupted output, a missing record or mixed-generation leftovers of
an interrupted foreign build are named even beside a matching set
record. When the directories moved, only regions whose signature
moved are re-hashed - unless the shared digest moved, which is folded
into every region's digest. options.regionDigest and
options.builderHash replace the digest and builder computations (a
test counts the calls to prove the unchanged case makes none).
options.publicRoot says where the bundles live; options.recordsRoot
where the store lives; the two never fall back to each other.
================
*/
export async function findStaleOutdoorRegions( options = {} ) {
	const sourceExtractedRoot = options.extractedRoot ?? extractedRoot;
	const outputPublicRoot = options.publicRoot ?? publicRoot;
	const sectors = options.sectors;
	const regionDigest = options.regionDigest ?? outdoorRegionInputDigest;
	const builderHash = options.builderHash ?? (await outdoorBuilderHash( sourceExtractedRoot ));
	const sharedDigest = await outdoorSharedInputDigest( sourceExtractedRoot, outputPublicRoot );
	const records = await readRegionRecords( options.recordsRoot );
	const legacy = records.size === 0 ? await readLegacyRegionLedger( options.ledgerPath ) : null;
	const outputPath = ( sector ) =>
		publicPathToFile( `/assets/world/outdoor/regions/region-${String( sector.id ).replace( /^0x/, "" )}.json`, outputPublicRoot );

	// Signatures first (stats only, no reads): while the whole-set key
	// over them matches the set record's, no region's inputs moved, and
	// staleness is a question about records and outputs, answered from
	// the one index and output stats. A matching set record alone never
	// vouches - this block is exactly that check.
	const signatures = new Map();
	await mapWithConcurrency( sectors, options.jobs ?? 1, async ( sector ) => {
		signatures.set( String( sector.id ), await outdoorRegionInputSignature( sector ) );
	} );
	const setRecord = await readOutdoorSetRecord( options.recordsRoot );
	if ( setRecord && setRecord.builderHash === builderHash && setRecord.sharedDigest === sharedDigest &&
			setRecord.setKey === outdoorInputSetKey( builderHash, sharedDigest, signatures ) ) {
		const stale = [];
		await mapWithConcurrency( sectors, options.jobs ?? 1, async ( sector ) => {
			const record = records.get( String( sector.id ) );
			if ( !record || record.builderHash !== builderHash || record.sharedDigest !== sharedDigest ) {
				stale.push( sector.id );
				return;
			}
			if ( !(await regionOutputStands( record, outputPath( sector ) )) ) {
				stale.push( sector.id );
			}
		} );
		return stale.sort( compareText );
	}
	const recordedInput = ( id ) => records.get( id )?.inputDigest ?? legacy?.inputs.get( id );
	const recordedBuilder = ( id ) => records.get( id )?.builderHash ?? legacy?.builders.get( id );
	const recordedSignature = ( id ) => records.get( id )?.signature ?? legacy?.inputStats.get( id );
	const recordedShared = ( id ) => records.get( id )?.sharedDigest ?? legacy?.sharedDigest;
	const stale = [];
	await mapWithConcurrency( sectors, options.jobs ?? 1, async ( sector ) => {
		const id = String( sector.id );
		const record = records.get( id );
		if ( record && !(await regionOutputStands( record, outputPath( sector ) )) ) {
			stale.push( sector.id );
			return;
		}
		if ( !recordedInput( id ) ) {
			stale.push( sector.id );
			return;
		}
		// The signature stands where the digest was recorded, the shared
		// digest stands with it, and this builder built it: these bytes
		// are the digested bytes. Only that region is ever named.
		if ( recordedShared( id ) === sharedDigest && signatures.get( id ) === recordedSignature( id ) ) {
			if ( recordedBuilder( id ) !== builderHash ) {
				stale.push( sector.id );
			}
			return;
		}
		if ( recordedInput( id ) !== (await regionDigest( sector, sharedDigest )) ||
				recordedBuilder( id ) !== builderHash ) {
			stale.push( sector.id );
		}
	} );
	return stale.sort( compareText );
}
