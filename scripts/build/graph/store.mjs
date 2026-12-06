/*
===========================================================================

store.mjs - the action cache: records by key, outputs by content

	<root>/records/<kk>/<key>.json   what an action with that key wrote
	<root>/objects/<ss>/<sha256>     each output's bytes, once
	<root>/by-name/<hash>.json       the last two runs of one action name:
	                                 their keys, key parts and outputs, so
	                                 the waste report (wasteReport.mjs) can
	                                 name what moved when a rerun wrote the
	                                 bytes the store already held

The root is the build state beside the generated tree (generatedRoot.mjs
buildStatePath), so every worktree that shares the tree shares the cache:
a fresh release worktree finds what the last build stored.

A record is published only after every output it names is in the object
store, so a reader that finds a record finds its bytes. Both are written
through a temp name and a rename (stateFile.mjs for records, the same rule
for objects), and an object's name is its content, so two builds storing
the same action at once each publish complete, identical files and the
cache needs no lock of its own. (The plan's per-action rebuildLock would
also not exclude another worktree: only the generated-assets lock lives
beside the shared tree; every other lock lives in its own checkout.)

Materialization copies by default. A hard link is faster, but a tool that
later writes an output in place through the link would rewrite the stored
object, and every other path linked to it, without a trace; read-only
objects do not help on Windows, where they make the tools' own rm fail.
An action whose outputs are only ever replaced whole asks for links
(action.link): runGraph removes every declared output before a run, so
the run itself always writes new files, and the action vouches that no
later step writes its outputs in place. A linked action stores each
output once for the store and the tree together; until 2026-12-02 only
the images did, and every other action's outputs were held twice (#5087). Either way a target that already
holds the recorded bytes is left alone, and an object whose size or time
moved since it was stored (an in-place write through a link) is not
trusted: the record is dropped and the action runs again.

===========================================================================
*/
import { linkRefused, placeObject, replaceWithLink, sameFile } from "../shared/fileLink.mjs";
import { link, mkdir, readdir, rename, rm, stat, utimes } from "node:fs/promises";
import path from "node:path";
import { buildStatePath, sharedCachePath } from "../../lib/generatedRoot.mjs";
import { mapWithConcurrency } from "../shared/asyncUtils.mjs";
import { isIdle } from "../shared/cacheRetention.mjs";
import { codeClosure, codeHashAndDigests } from "../shared/codeStamp.mjs";
import { pythonToolchain } from "../shared/pythonRun.mjs";
import { openFileHashCache } from "../shared/fileHashCache.mjs";
import { sha256File, sha256Hex } from "../shared/hash.mjs";
import { readJsonOrUndefined } from "../shared/jsonOut.mjs";
import { writeStateJson } from "../shared/stateFile.mjs";
import {
	actionKey,
	actionKeyParts,
	discoveredName,
	GAME_ROOT,
	MISSING_DIGEST,
	namedRead,
	outputPath
} from "./action.mjs";
import { gameReadDigest } from "../../lib/gameTree.mjs";
import { isNamedRead } from "./reads.mjs";
import { readDigest } from "./readDigests.mjs";

export const RECORD_FORMAT = "sro-action-record";
export const RECORD_VERSION = 1;
// The last two runs of each action, by name (noteByName): the waste
// report (wasteReport.mjs) diffs a rerun against the run it replaced.
export const BY_NAME_FORMAT = "sro-action-by-name";
export const BY_NAME_VERSION = 1;
// The folder of those by-name notes, under the store root (wasteReport.mjs reads them).
export const BY_NAME_FOLDER = "by-name";
// Records are named by key and objects by content, so trees may share them
// (generatedRoot.mjs sharedCachePath).
export const DEFAULT_STORE_ROOT = sharedCachePath( "actions", buildStatePath( "actions" ) );
const FAN_OUT_CHARS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;
const HASH_CACHE_NAME = "file-hash-cache.json";
// When the store was last swept (pruneActionStoreDaily), beside its records.
const PRUNE_STAMP_NAME = "last-prune.json";
// A sweep at most once a day (#5204 item 8): a hit marks its record used
// only once a day (markRecordUsed) and an entry goes after
// CACHE_MAX_IDLE_MS, so sweeping daily lets an entry live at most a day
// past the retention period. Every build swept, reading every record and
// object to drop what had crossed the bound since the last one: 77 s on
// the hub's 39,809 records and 28,425 objects, dropping nothing.
const PRUNE_INTERVAL_MS = DAY_MS;
// Files a sweep stats or reads at once. One at a time, the 164,240 records
// and 51,960 objects of the shared store took 262 s at the end of a release
// rehearsal's asset build (2026-12-05), and a 5,000-record sample read
// 10x faster with 64 in flight.
const SWEEP_CONCURRENCY = 64;
// A code closure holding one of these runs under the installed Python
// toolchain, which joins its hash (pythonToolchain).
const PYTHON_SOURCE = ".py";

/*
================
openStore

Init for the cache. root defaults to the shared build state; hashCache
defaults to a file hash cache of the store's own (tests pass theirs). Not
the asset build's: a cache saves whole, so two owners of one file in one
build would each drop the other's entries. Call shutdown() once the build
is done: it saves the hash cache. codeHashOf and codeFilesOf replace the
code closure's hash and files, toolchainOf the Python toolchain line
(tests); a store given only codeHashOf names each entry as its own one
file and has no toolchain. codeDigestsOf replaces the per-file digests
of a closure (codeStamp.mjs codeFileDigests); with only a codeHashOf,
each entry is its own one file and its digest is the hash.
================
*/
export async function openStore( options = {} ) {
	const root = path.resolve( options.root ?? DEFAULT_STORE_ROOT );
	const hashCache = options.hashCache ?? (await openFileHashCache( path.join( root, HASH_CACHE_NAME ) ));
	// One closure walk per entry answers both its hash and its per-file
	// digests (codeStamp.mjs codeHashAndDigests).
	const codeStamps = new Map();
	const stampOf = entry => {
		if ( !codeStamps.has( entry ) ) codeStamps.set( entry, codeHashAndDigests( entry ) );
		return codeStamps.get( entry );
	};
	const codeHashOf = options.codeHashOf ?? (entry => stampOf( entry ).then( stamp => stamp.hash ));
	const codeFilesOf = options.codeFilesOf ?? (options.codeHashOf ? entry => [ entry ] : codeClosure);
	const toolchainOf = options.toolchainOf ?? (options.codeHashOf ? async () => "" : pythonToolchain);
	const codeDigestsOf = options.codeDigestsOf ??
		(options.codeHashOf ?
			async entry => [ [ entry, await codeHashOf( entry ) ] ] :
			entry => stampOf( entry ).then( stamp => stamp.digests ));
	const codeHashes = new Map(), codeFiles = new Map(), codeDigests = new Map();
	const store = {
		root,
		hashFile: absolutePath => hashCache.hashFile( absolutePath ).catch( missingAsUndefined ),
		codeHash( entry ) {
			// One closure walk per entry per build, however many actions share it.
			if ( !codeHashes.has( entry ) ) {
				codeHashes.set( entry, toolchainHash( store, entry, { codeHashOf, toolchainOf } ) );
			}
			return codeHashes.get( entry );
		},
		codeFiles( entry ) {
			// The files that hash covers: what an action's run may read (graph.mjs).
			if ( !codeFiles.has( entry ) ) codeFiles.set( entry, codeFilesOf( entry ) );
			return codeFiles.get( entry );
		},
		codeFileDigests( entry ) {
			// The per-file digests that hash covers (keyPartsOf).
			if ( !codeDigests.has( entry ) ) codeDigests.set( entry, codeDigestsOf( entry ) );
			return codeDigests.get( entry );
		},
		toolchainOf,
		async shutdown() {
			await hashCache.save();
		}
	};
	return store;
}

/*
================
toolchainHash

The entry's code hash; for a closure holding Python, the hash of that
and the installed toolchain, so a Pillow upgrade reruns exactly the
actions that run Python (#5204).
================
*/
async function toolchainHash( store, entry, { codeHashOf, toolchainOf } ) {
	const code = await codeHashOf( entry );
	const files = await store.codeFiles( entry );
	if ( !files.some( file => file.endsWith( PYTHON_SOURCE ) ) ) return code;
	return sha256Hex( `${code}\n${await toolchainOf()}` );
}

/*
================
keyOf
================
*/
export function keyOf( store, action ) {
	return actionKey( action, {
		hashInput: file => store.hashFile( file ),
		codeHashOf: entry => store.codeHash( entry )
	} );
}

/*
================
keyPartsOf

The key's parts for the record (action.mjs actionKeyParts), with the
Python toolchain's digest when any closure holds Python: toolchainHash
folds it into the code hash, so it is a part of the key in its own right.
================
*/
export async function keyPartsOf( store, action ) {
	const parts = await actionKeyParts( action, {
		hashInput: file => store.hashFile( file ),
		codeHashOf: entry => store.codeHash( entry ),
		codeDigestsOf: entry => store.codeFileDigests( entry )
	} );
	const files = [];
	for ( const entry of action.code ) files.push( ...await store.codeFiles( entry ) );
	parts.toolchain = files.some( file => file.endsWith( PYTHON_SOURCE ) ) ?
		sha256Hex( await store.toolchainOf() ) :
		null;
	return parts;
}

/*
================
byNamePath
================
*/
function byNamePath( store, name ) {
	return path.join( store.root, BY_NAME_FOLDER, `${sha256Hex( name )}.json` );
}

/*
================
readByName

The by-name note of an action's last two runs, or undefined when there
is none or it does not parse as one.
================
*/
export async function readByName( store, name ) {
	const noted = await readJsonOrUndefined( byNamePath( store, name ) );
	if ( noted?.format !== BY_NAME_FORMAT || noted.version !== BY_NAME_VERSION ) return undefined;
	return noted;
}

/*
================
noteByName

Notes a run under its action's name, keeping the run it replaces: the
next rerun's waste row diffs the two. Bookkeeping only — a failed note
costs a missing report row, never the build.
================
*/
async function noteByName( store, action, record ) {
	const before = await readByName( store, action.name ).catch( () => undefined );
	const run = {
		key: record.key,
		outputs: record.outputs.map( output => [ output.name, output.sha256 ] ),
		parts: record.parts,
		discovered: record.discovered ?? null,
		seconds: record.seconds ?? null
	};
	await writeStateJson( byNamePath( store, action.name ), {
		format: BY_NAME_FORMAT,
		version: BY_NAME_VERSION,
		name: action.name,
		at: Date.now(),
		current: run,
		previous: before?.current ?? null
	} ).catch( () => {} );
}

/*
================
recordPath / objectPath
================
*/
function recordPath( store, key ) {
	return path.join( store.root, "records", key.slice( 0, FAN_OUT_CHARS ), `${key}.json` );
}

export function objectPath( store, sha256 ) {
	return path.join( store.root, "objects", sha256.slice( 0, FAN_OUT_CHARS ), sha256 );
}

/*
================
readRecord

The record for a key, or undefined when there is none, it is malformed,
or one of its objects is missing or moved since it was stored.

A record that carries discovered reads (reads.mjs) holds only while each
of them still has its recorded digest under action's discoverRoots: a
changed, deleted or newly present file is a miss. Without the action
such a record cannot be checked, and is not used. The digests come from
the file hash cache, so an unchanged tree costs a stat per read.
================
*/
export async function readRecord( store, key, action ) {
	const record = await readJsonOrUndefined( recordPath( store, key ) );
	if ( record?.format !== RECORD_FORMAT || record.version !== RECORD_VERSION || record.key !== key ) return undefined;
	if ( !Array.isArray( record.outputs ) ) return undefined;
	for ( const output of record.outputs ) {
		const info = await statOrUndefined( objectPath( store, output.sha256 ) );
		if ( !info || info.size !== output.size || info.mtimeMs !== output.objectMtimeMs ) return undefined;
	}
	if ( record.discovered !== undefined && !(await discoveredReadsHold( store, action, record.discovered )) ) {
		return undefined;
	}
	await markRecordUsed( store, key );
	return record;
}

/*
================
markRecordUsed

A hit marks its record used (the record file's mtime) for pruneActionStore,
at most once a day so a warm build writes almost nothing. Only the record:
an object's mtime is part of what a record vouches (readRecord), and a
linked object's mtime is the published file's too.
================
*/
async function markRecordUsed( store, key, now = Date.now() ) {
	const file = recordPath( store, key );
	const info = await statOrUndefined( file );
	if ( !info || now - info.mtimeMs < DAY_MS ) return;
	await utimes( file, new Date( now ), new Date( now ) ).catch( () => {} );
}

/*
================
pruneActionStore

The store's retention (cacheRetention.mjs), run once at the end of a full
build. A record no build has hit for CACHE_MAX_IDLE_MS goes; then every object no remaining record names goes
once idle itself (the idle age spares an object another build stored a
moment ago and is about to record). Until 2026-12-02 neither ever left:
every action of every build stayed, whatever replaced it (#5087).
Returns { records, objects, bytes } removed.

Only an idle object can go, so the live records are read for the objects
they name only when some object is idle: a store younger than the
retention period has none, and its sweep stats files without reading one.
================
*/
export async function pruneActionStore( store, now = Date.now() ) {
	const swept = { records: 0, objects: 0, bytes: 0 };
	const live = await sweepIdleRecords( path.join( store.root, "records" ), now, swept );
	const idleObjects = (await mapWithConcurrency(
		await filesBelow( path.join( store.root, "objects" ) ),
		SWEEP_CONCURRENCY,
		async file => ({ file, info: await statOrUndefined( file ) })
	)).filter( ( { info } ) => info && isIdle( info.mtimeMs, now ) );
	if ( idleObjects.length === 0 ) return swept;
	const named = await namedObjects( live );
	await mapWithConcurrency( idleObjects, SWEEP_CONCURRENCY, async ( { file, info } ) => {
		if ( named.has( path.basename( file ) ) ) return;
		await rm( file, { force: true } );
		swept.objects += 1;
		swept.bytes += info.size;
	} );
	return swept;
}

/*
================
sweepIdleRecords

Removes the records under root no build hit for the retention period,
counting them in swept.records, and returns the files left.
================
*/
async function sweepIdleRecords( root, now, swept ) {
	const kept = await mapWithConcurrency( await filesBelow( root ), SWEEP_CONCURRENCY, async file => {
		const info = await statOrUndefined( file );
		if ( !info ) return null;
		if ( !isIdle( info.mtimeMs, now ) ) return file;
		await rm( file, { force: true } );
		swept.records += 1;
		return null;
	} );
	return kept.filter( Boolean );
}

/*
================
namedObjects

The object names (sha256) the given record files name. A file that does
not parse is a write in progress (stateFile.mjs temp name) and names
nothing yet: a later sweep reads it.
================
*/
async function namedObjects( files ) {
	const named = new Set();
	await mapWithConcurrency( files, SWEEP_CONCURRENCY, async file => {
		const record = file.endsWith( ".json" ) ? await readJsonOrUndefined( file ) : undefined;
		if ( record?.format !== RECORD_FORMAT || !Array.isArray( record.outputs ) ) return;
		for ( const output of record.outputs ) named.add( output.sha256 );
	} );
	return named;
}

/*
================
sinceLastSweep

How long ago the store was last swept, from its stamp: Infinity when there
is none, it does not read, or it lies in the future (a clock that moved
back), so any doubt sweeps.
================
*/
async function sinceLastSweep( store, now ) {
	const stamp = await readJsonOrUndefined( path.join( store.root, PRUNE_STAMP_NAME ) );
	const at = stamp?.at;
	if ( typeof at !== "number" || at > now ) return Infinity;
	return now - at;
}

/*
================
pruneActionStoreDaily

pruneActionStore unless the store was swept within PRUNE_INTERVAL_MS. A
sweep that finishes stamps the store; one that throws leaves the stamp
as it was, so the next build sweeps. Returns pruneActionStore's counts,
plus sinceLastSweepMs when it skipped.
================
*/
export async function pruneActionStoreDaily( store, now = Date.now() ) {
	const since = await sinceLastSweep( store, now );
	if ( since < PRUNE_INTERVAL_MS ) return { records: 0, objects: 0, bytes: 0, sinceLastSweepMs: since };
	const swept = await pruneActionStore( store, now );
	await writeStateJson( path.join( store.root, PRUNE_STAMP_NAME ), { at: now } );
	return swept;
}

/*
================
pruneSharedActionStore

pruneActionStoreDaily over the shared store, opened and shut here: the
full build's last step (resourceBuild.mjs), once every pass has read it.
Either line says what happened, a skip included.
================
*/
export async function pruneSharedActionStore() {
	const store = await openStore();
	try {
		const swept = await pruneActionStoreDaily( store );
		console.log( sweepLine( swept ) );
		return swept;
	} finally {
		await store.shutdown();
	}
}

/*
================
sweepLine
================
*/
function sweepLine( swept ) {
	if ( swept.sinceLastSweepMs !== undefined ) {
		const hours = (swept.sinceLastSweepMs / 3600000).toFixed( 1 );
		return `build caches: action store not swept: swept ${hours} h ago, once a day is enough (#5204)`;
	}
	return `build caches: action store dropped ${swept.records} record(s) and ${swept.objects} object(s) ` +
		`(${(swept.bytes / 1048576).toFixed( 1 )} MB)`;
}

/*
================
filesBelow

The files one fan-out level below root (records/<kk>/*, objects/<ss>/*).
================
*/
async function filesBelow( root ) {
	const files = [];
	for ( const fan of await readdir( root ).catch( () => [] ) ) {
		for ( const name of await readdir( path.join( root, fan ) ).catch( () => [] ) ) {
			files.push( path.join( root, fan, name ) );
		}
	}
	return files;
}

/*
================
discoveredReadsHold

True when every [root, name, digest] still names a file with that digest
(or a missing one for MISSING_DIGEST) under the action's roots.
================
*/
async function discoveredReadsHold( store, action, discovered ) {
	if ( !Array.isArray( discovered ) ) return false;
	for ( const [root, name, digest] of discovered ) {
		if ( (await discoveredDigest( store, action, root, name )) !== digest ) return false;
	}
	return true;
}

/*
================
discoveredDigest

What one discovered read holds now: a game read's entry in the build's
game tree, another named read's answer (readDigests.mjs readDigest), a
file under one of the action's roots, or undefined for a
root the action no longer names (which no recorded digest equals).
================
*/
async function discoveredDigest( store, action, root, name ) {
	if ( root === GAME_ROOT ) return gameReadDigest( name, file => store.hashFile( file ) );
	const named = namedRead( root, name );
	if ( named ) return readDigest( named );
	const folder = action?.discoverRoots?.[root];
	if ( !folder ) return undefined;
	return (await store.hashFile( path.join( folder, ...name.split( "/" ) ) )) ?? MISSING_DIGEST;
}

/*
================
dropRecord
================
*/
export async function dropRecord( store, key ) {
	await rm( recordPath( store, key ), { force: true } );
}

/*
================
storeOutputs

After a successful run: every declared output into the object store,
then the record. A declared output the run did not write fails the
action; nothing is recorded for it.

options:
	outputRoot  where the outputs were written (default the action's)
	reads       the files the run discovered (reads.mjs trackReads), for an
	            action that declares discoverRoots: each is recorded by
	            root, name and digest. A read outside every root fails the
	            action, as does a discovered read from an action without roots.
	result      a small JSON value the run returned (a model's clip list and
	            byte counts), kept in the record and handed back on a hit, so
	            a caller that builds a manifest from it need not rerun
	seconds     how long the run took, kept in the record: the waste
	            report (wasteReport.mjs) prices a byte-identical rerun by it
	byName      note the run under the action's name (noteByName), keeping
	            the run it replaces for that report

The record also keeps the key's parts (keyPartsOf): the digests the key
hashed, so a later build can name the part that moved.
================
*/
export async function storeOutputs( store, action, key, options = {} ) {
	const { outputRoot = action.outputRoot, reads, result } = options;
	const discovered = await discoveredDigests( store, action, reads );
	const outputs = [];
	for ( const name of action.outputs ) {
		const file = outputPath( action, name, outputRoot );
		const info = await statOrUndefined( file );
		if ( !info?.isFile() ) throw new Error( `action ${action.name}: declared output ${name} was not written` );
		const sha256 = await sha256File( file );
		const object = await putObject( store, file, sha256, action.link );
		outputs.push( { name, sha256, size: object.size, objectMtimeMs: object.mtimeMs } );
	}
	const record = {
		format: RECORD_FORMAT,
		version: RECORD_VERSION,
		name: action.name,
		key,
		outputs,
		parts: await keyPartsOf( store, action ),
		...(discovered ? { discovered } : {}),
		...(result === undefined ? {} : { result }),
		...(options.seconds === undefined ? {} : { seconds: options.seconds })
	};
	await writeStateJson( recordPath( store, key ), record );
	if ( options.byName ) await noteByName( store, action, record );
	return record;
}

/*
================
isTreeRead

A read of the build's game tree, its settings or its Python toolchain:
every action's to make, recorded whatever roots it declares.
================
*/
function isTreeRead( file ) {
	return isNamedRead( file );
}

/*
================
discoveredDigests

The record's discovered reads, sorted by root and name; undefined when
there are none to record. An action that declares no roots records only
its game and setting reads: its files are its declared inputs (action.mjs), and what
its readers note on disk is already in them.
================
*/
async function discoveredDigests( store, action, reads ) {
	const all = [ ...(reads ?? []) ];
	const recorded = action.discoverRoots ? all : all.filter( isTreeRead );
	if ( !action.discoverRoots && recorded.length === 0 ) return undefined;
	const named = [];
	for ( const file of recorded ) {
		const at = discoveredName( action, file );
		if ( !at ) throw new Error( `action ${action.name}: read ${file} lies outside its discoverRoots` );
		named.push( at );
	}
	// Root, then name, in code-unit order: the record is the same bytes on every host.
	named.sort( ( a, b ) => a[0] !== b[0] ? (a[0] < b[0] ? -1 : 1) : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0 );
	const discovered = [];
	for ( const [root, name] of named ) {
		discovered.push( [ root, name, await discoveredDigest( store, action, root, name ) ] );
	}
	return discovered;
}

/*
================
putObject

One output's bytes under their digest. An object already stored is kept
(it holds the same bytes by name); a new one is placed at a temp name
beside it (a hard link for an action that asked for links, so the output
and the store share one copy) and published exclusively (publishExclusive).
Returns the object's stat.
================
*/
async function putObject( store, file, sha256, wantLink ) {
	const target = objectPath( store, sha256 );
	const existing = await statOrUndefined( target );
	if ( existing ) {
		// A stored object is trusted only while it still holds the bytes it
		// is named for: an in-place write through a hard-linked output
		// rewrites it, and recording it as it stands would carry the damage
		// into a fresh record (#3652 review). The hash cache answers from the
		// stat while nothing moved; a moved object is re-read.
		if ( (await store.hashFile( target )) === sha256 ) {
			// A rerun (a miss whose bytes the store already holds) wrote a
			// new file: a linking action's output becomes the object, or the
			// tree keeps a second copy for good (628 MB after one full rerun).
			await relinkWhenCopy( wantLink, target, file );
			return existing;
		}
		await rm( target, { force: true } );
	}
	await mkdir( path.dirname( target ), { recursive: true } );
	const temporary = `${target}.${process.pid}.${Math.random().toString( 16 ).slice( 2 )}.tmp`;
	try {
		await placeObject( file, temporary, wantLink );
		await publishExclusive( temporary, target );
	} finally {
		await rm( temporary, { force: true } );
	}
	return stat( target );
}

/*
================
publishExclusive

Names temporary as target unless target exists; the first writer's file
stands. Not a rename: on Windows a rename replaces an existing file, so
two builds storing the same bytes at once (two images that convert to one
PNG) would swap the object under a record that just stated it, and the
record would read as moved (the cold equivalence run lost 48 of 18,221
that way). A hard link is exclusive (EEXIST); a volume that refuses links
falls back to a rename only while the target is absent.
================
*/
async function publishExclusive( temporary, target ) {
	try {
		await link( temporary, target );
		return;
	} catch ( error ) {
		if ( error?.code === "EEXIST" ) return;
		if ( !linkRefused( error ) ) throw error;
	}
	if ( await statOrUndefined( target ) ) return;
	await rename( temporary, target );
}

/*
================
missingAsUndefined

A missing file hashes to undefined; any other fault is thrown on.
================
*/
function missingAsUndefined( error ) {
	if ( error?.code === "ENOENT" ) return undefined;
	throw error;
}

/*
================
relinkWhenCopy

A tree file that holds an object's bytes as its own copy becomes a link
to the object, when the action links.
================
*/
async function relinkWhenCopy( wantLink, object, file ) {
	if ( wantLink && !(await sameFile( file, object )) ) await replaceWithLink( object, file );
}

/*
================
standsAsLaid

Whether a target already is what materialize would lay: the recorded
bytes, and, for a linking action, the store's object itself.
================
*/
async function standsAsLaid( store, action, target, sha256 ) {
	if ( (await store.hashFile( target )) !== sha256 ) return false;
	return !action.link || sameFile( target, objectPath( store, sha256 ) );
}

/*
================
materialize

Lays a record's outputs under outputRoot. A target that already holds the
recorded bytes is left alone (the file hash cache answers from its stat
when nothing moved); any other is replaced whole through a temp name.
Returns how many files were laid down.
================
*/
export async function materialize( store, action, record, outputRoot = action.outputRoot ) {
	let placed = 0;
	for ( const output of record.outputs ) {
		const target = outputPath( action, output.name, outputRoot );
		// A target holding the bytes stays, unless the action links and the
		// target is a copy: it is then replaced by the link, so a tree laid
		// down before the action linked stops holding a second copy.
		if ( await standsAsLaid( store, action, target, output.sha256 ) ) continue;
		await mkdir( path.dirname( target ), { recursive: true } );
		const temporary = `${target}.${process.pid}.${Math.random().toString( 16 ).slice( 2 )}.tmp`;
		try {
			await placeObject( objectPath( store, output.sha256 ), temporary, action.link );
			await rm( target, { force: true } );
			await rename( temporary, target );
		} finally {
			await rm( temporary, { force: true } );
		}
		placed += 1;
	}
	return placed;
}

/*
================
statOrUndefined
================
*/
async function statOrUndefined( file ) {
	try {
		return await stat( file );
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return undefined;
		throw error;
	}
}
