/*
===========================================================================

laneMemo.mjs - skip a resource-build lane whose inputs did not change

The resource build fans out into lanes whose filesystem inputs and outputs
are disjoint (resourceBuild.mjs). When the whole-build fingerprint misses,
one change usually concerns one lane, yet every lane ran again. A lane
memo records, after a successful build, what a lane's run depended on and
what it produced; the next build replays a lane whose record still holds
instead of running it.

A lane runs inside a complete read scope (graph/reads.mjs), and its
record holds what it read:
- reads: every file it opened, read or probed and every directory it
  listed, each with its digest (a file's sha256 through the memo's own
  file hash cache, a listing's names, MISSING_DIGEST for an absent one),
  taken after the build so they describe the tree the next build finds;
- roots: the roots only it reads (the NPC lane's server roster sources);
- code: what the lane's function can reach (codeStamp.mjs exportsCodeHash
  over its seeds, resourceLanes.mjs): its steps and what they call, and
  nothing else of the build. Until 2026-12-03 it was the whole module of
  each listed step plus the whole text of resourceBuild.mjs, so any edit
  to the orchestration reran every lane. The record also holds the digest
  of every file that hash counted and of every claimed output, so a lane
  that runs and writes the same bytes is reported with the part that
  moved, not only "code lane" (noteLaneWaste, wasteReport.mjs);
- settings: a lane keys the build settings it read among its reads
  (buildSettings.mjs, each by its answer), so an audio or font lane never
  reruns for a teleport switch it never reads (#5204 item 2). A lane
  that starts a child process compares every setting's answer instead
  (settingsDigest), since the scope cannot hear what the child read.
A change to one data table then reruns only the lanes that read it: a
whole-root key reran all three lanes for any variant import (r204n,
Media_extracted/server_dep, #4337). A lane that starts a child process
or a worker reads what the scope cannot see; it is keyed instead on
everything it may read:
- data: the data roots (extracted retail data, the client executable, the
  particle archive, converted images), hashed after the start-up steps;
- startup: the stat signature of the files the start-up steps produced.
A record written before reads were recorded holds those two as well, and
replays by them until the lane next runs.
A replay also requires every file the lane claimed to still have the size
and mtime it had when recorded, so an output edited or deleted since is
rebuilt. The replay re-claims those files for the publication, as kept
outputs whose committed digests stand (no file is hashed again), and returns
the recorded result. A lane that runs says which part changed.

A lane whose result is not plain data (Map, Set, bytes and plain objects
only) is not recorded.

Recovery is per lane. A lane that runs first writes its running marker
(<name>.running); when it finishes, its record (result, claimed outputs
with their signatures, reads) is written at once and the marker removed.
A build killed in lane C after lanes A and B finished leaves A's and B's
records and C's marker: the restart replays A and B, re-claiming their
outputs for the publication, and runs C, whose outputs may be partial.
commit(), after the whole build, writes the records of the lanes that ran
again, so their output signatures follow the pack tail. An unfinished run
used to rerun every lane (publicationInterrupted, #4337).

===========================================================================
*/
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { buildStatePath, CLIENT_PUBLIC_ROOT } from "../../lib/generatedRoot.mjs";
import { markUnheard, noteSettingRead, SETTING_READ, trackReads } from "../graph/reads.mjs";
import { movedRead, readDigests } from "../graph/readDigests.mjs";
import { mapWithConcurrency } from "./asyncUtils.mjs";
import { exportsHashAndDigests, SETTINGS_TABLE } from "./codeStamp.mjs";
import { movedPairNames } from "../graph/wasteReport.mjs";
import { openFileHashCache } from "./fileHashCache.mjs";
import { claimKeptPublicPaths, recordClaims, uncommittedOutput } from "./publicationLedger.mjs";
import { refuseKeyPart } from "./keyRefusal.mjs";
import { writeStateJson } from "./stateFile.mjs";
import { hashRoots } from "./resourceBuildFingerprint.mjs";
import { settingsDigest } from "../../lib/buildSettings.mjs";

// v5: settings are reads (heard lanes) or every answer (opaque lanes).
const MEMO_VERSION = 5;
const MEMO_ROOT = buildStatePath( "lane-memo" );
const STAT_CONCURRENCY = 64;
const KEY_PARTS = [ "startup", "settings", "roots" ];
// The name the shared key refusal (keyRefusal.mjs) reports for this
// builder (#5569).
const KEY_BUILDER = "laneMemo";
// The parts a read-keyed record compares: its reads stand in for the
// data roots, the start-up outputs and the settings.
const READ_KEY_PARTS = [ "roots" ];
// The one code key of a lane: what its seeds reach.
const LANE_CODE = "lane";
// What a lane's code key stops at: the settings table is data its reads
// key by answer (the settings part), never code. Hashed whole, any new
// row reran every lane that reaches buildSettings.mjs (r-487e6d99c: six
// lanes, about 12 minutes, for one unread row).
// The document loader is keyed by its answers too. Keep the public
// reader in the reach: interpreting a switch or hearing a read is code.
const CODE_STOPS = [ SETTINGS_TABLE, fileURLToPath( new URL( "../../lib/settingsResolution.mjs", import.meta.url ) ) ];
// The part only a record from before the reach keys holds: the whole
// text of resourceBuild.mjs. Such a record is a plain miss (replay).
const LEGACY_ENTRY = "entry";
// Why a lane with such a record runs, in its log line.
const LEGACY_REASON = "its record predates the reach keys (#5205)";
// A claimed output that is not there, in its signature.
const MISSING_SIZE = -1;
const HASH_CACHE_NAME = "file-hash-cache.json";
const RUNNING_SUFFIX = ".running";
// What a second counts in milliseconds (a waste row prices a lane's run).
const MS_PER_SECOND = 1000;

/*
================
outputSignatures

[publicPath, size, mtimeMs] for each claimed file, sorted; a missing file
is recorded as size -1 so its later appearance misses.
================
*/
export async function outputSignatures( publicPaths, publicRoot = CLIENT_PUBLIC_ROOT ) {
	const sorted = [ ...publicPaths ].sort();
	return mapWithConcurrency( sorted, STAT_CONCURRENCY, ( publicPath ) => outputSignature( publicPath, publicRoot ) );
}

/*
================
outputSignature
================
*/
async function outputSignature( publicPath, publicRoot ) {
	const info = await stat( path.join( publicRoot, publicPath.replace( /^\/+/, "" ) ) ).catch( absentAsNull );
	return info ? [ publicPath, info.size, info.mtimeMs ] : [ publicPath, MISSING_SIZE, 0 ];
}

/*
================
absentAsNull

A file that is not there is an answer; any other fault is thrown on.
================
*/
function absentAsNull( error ) {
	if ( error?.code !== "ENOENT" ) throw error;
	return null;
}

/*
================
signatureHash
================
*/
export function signatureHash( signatures ) {
	const hash = createHash( "sha256" );
	for ( const row of signatures ) hash.update( `${row.join( "|" )}\n` );
	return hash.digest( "hex" );
}

/*
================
encodeResult

A lane result as JSON, or undefined when it holds anything but plain data.
Maps, Sets and byte arrays are tagged so decodeResult restores them.
================
*/
export function encodeResult( value ) {
	try {
		return JSON.stringify( toPlain( value ) );
	} catch {
		return undefined;
	}
}

/*
================
toPlain
================
*/
function toPlain( value ) {
	if ( value === null || typeof value !== "object" ) {
		if ( typeof value === "function" || typeof value === "symbol" || typeof value === "bigint" ) {
			throw new Error( "not plain data" );
		}
		return value;
	}
	if ( value instanceof Map ) {
		return { $map: [ ...value ].map( ( [key, item] ) => [ toPlain( key ), toPlain( item ) ] ) };
	}
	if ( value instanceof Set ) return { $set: [ ...value ].map( toPlain ) };
	if ( value instanceof Uint8Array ) return { $bytes: Buffer.from( value ).toString( "base64" ) };
	if ( Array.isArray( value ) ) return value.map( toPlain );
	const prototype = Object.getPrototypeOf( value );
	if ( prototype !== Object.prototype && prototype !== null ) throw new Error( "not plain data" );
	const plain = {};
	for ( const [key, item] of Object.entries( value ) ) {
		if ( item !== undefined ) plain[key] = toPlain( item );
	}
	return plain;
}

/*
================
decodeResult
================
*/
export function decodeResult( text ) {
	return JSON.parse( text, revived );
}

/*
================
revived

A decoded value with its tagged Map, Set or bytes restored.
================
*/
function revived( _key, value ) {
	if ( !value || typeof value !== "object" || Array.isArray( value ) ) return value;
	if ( "$map" in value ) return new Map( value.$map );
	if ( "$set" in value ) return new Set( value.$set );
	if ( "$bytes" in value ) return Buffer.from( value.$bytes, "base64" );
	return value;
}

/*
================
coveredFolderKey

True when a data key the record lacks is a per-folder key ("<label>/<name>",
resourceBuildFingerprint folderHashes) whose root hash the record holds:
that root hash covers the folder's files already, so the key's first
appearance is instrumentation, not a change (#4337). Any other missing key,
a new data root above all, is a change.
================
*/
function coveredFolderKey( key, recordedData ) {
	const slash = key.indexOf( "/" );
	return slash > 0 && key.slice( 0, slash ) in recordedData;
}

/*
================
changedParts

The names of the record parts that differ from this build's, so a lane
that runs says why.
================
*/
async function changedParts( recorded, current, hashCache ) {
	if ( !recorded ) return [ "record format" ];
	if ( Array.isArray( recorded.reads ) ) {
		const changed = [
			...READ_KEY_PARTS.filter( name => recorded[name] !== current[name] ),
			...changedCode( recorded.code ?? {}, current.code )
		];
		if ( changed.length > 0 ) return changed;
		const moved = await movedRead( recorded.reads, hashCache );
		return moved === undefined ? [] : [ `read ${moved}` ];
	}
	return [
		...KEY_PARTS.filter( name => recorded[name] !== current[name] ),
		...changedData( recorded.data ?? {}, current.data ),
		...changedCode( recorded.code ?? {}, current.code )
	];
}

/*
================
changedData

The data roots that differ, as "data <root>". Keys the record holds
still name every move and deletion; a key it lacks is a change unless
its root hash covers it (coveredFolderKey).
================
*/
function changedData( recordedData, currentData ) {
	const moved = ( root ) =>
		root in recordedData ? recordedData[root] !== currentData[root] : !coveredFolderKey( root, recordedData );
	return [
		...Object.keys( currentData ).filter( moved ),
		...Object.keys( recordedData ).filter( root => !(root in currentData) )
	].map( root => `data ${root}` );
}

/*
================
changedCode

The code keys that differ, as "code <key>".
================
*/
function changedCode( recordedCode, currentCode ) {
	return [ ...new Set( [ ...Object.keys( recordedCode ), ...Object.keys( currentCode ) ] ) ]
		.filter( key => recordedCode[key] !== currentCode[key] )
		.map( key => `code ${key}` );
}

/*
================
rootsPart

The roots key part: the lane's own roots and its computed key. A lane
with neither keeps the empty part older records hold.
================
*/
async function rootsPart( roots, key ) {
	const hashed = roots.length > 0 ? await hashRoots( roots ) : "";
	if ( !key ) return hashed;
	const keyText = await key();
	// A computed key keys what it read, never where (#5569).
	refuseKeyPart( KEY_BUILDER, keyText );
	return `${hashed}\nkey ${keyText}`;
}

/*
================
createLaneMemo

options: upstream ({ data, startup } hashes of everything before the
lanes), force (run every lane), log, and for tests publicRoot and
memoRoot. The memo's state is one plain object the functions below take.

readsOnly: a run whose reads are no complete account (it started a
worker or a process) is not recorded, and the lane's record is removed,
instead of keying it on the upstream roots. A caller with no upstream
roots to key on (the outdoor pass, whose region workers read where the
scope cannot see) records only the runs its scope saw whole.
================
*/
export function createLaneMemo( {
	upstream,
	force = false,
	log = console.log,
	publicRoot = CLIENT_PUBLIC_ROOT,
	memoRoot = MEMO_ROOT,
	readsOnly = false
} ) {
	const memo = {
		upstream,
		force,
		log,
		publicRoot,
		memoRoot,
		readsOnly,
		settings: settingsDigest(),
		// The records of the lanes that ran, until commit writes them again.
		pending: new Map(),
		// The claims of the lanes that replayed: forget's map from a refused
		// output back to the record that kept it.
		replayed: new Map(),
		// The lanes that ran and wrote the bytes their last record held
		// (noteLaneWaste), for the build's waste report (wasteReport.mjs).
		wasted: [],
		hashCache: null
	};
	return {
		lane: ( name, inputs, run ) => memoizedLane( memo, name, inputs, run ),
		commit: () => commitLanes( memo ),
		forget: publicPaths => forgetLanes( memo, publicPaths ),
		wasted: memo.wasted
	};
}

/*
================
forgetLanes

Drops the record of every replayed lane that kept one of publicPaths, so
the next build runs it. Called when the publication commit refuses those
outputs as not their committed bytes: a replay checks its outputs by size
and mtime against signatures taken after the whole build, so an output
another writer changed after the lane's claim replays forever while the
ledger refuses it forever (the npc manifest, rewritten by the weather
family before #5446, failed every release staging after it). Returns the
names of the lanes dropped.
================
*/
async function forgetLanes( memo, publicPaths ) {
	const refused = new Set( publicPaths.map( file => file.toLowerCase() ) );
	const dropped = [];
	for ( const [name, claims] of memo.replayed ) {
		const kept = claims.find( file => refused.has( file.toLowerCase() ) );
		if ( kept === undefined ) continue;
		await rm( path.join( memo.memoRoot, `${name}.json` ), { force: true } );
		memo.log(
			`[resource-build] lane ${name}: record dropped (kept ${kept}, not its committed bytes); the next build runs it`
		);
		dropped.push( name );
	}
	return dropped;
}

/*
================
fileHashes

The memo's own file hash cache: a cache saves whole, so it shares no
file with another owner (store.mjs openStore).
================
*/
async function fileHashes( memo ) {
	memo.hashCache ??= await openFileHashCache( path.join( memo.memoRoot, HASH_CACHE_NAME ) );
	return memo.hashCache;
}

/*
================
laneParts
================
*/
async function laneParts( memo, { seeds, roots = [], key } ) {
	const code = await exportsHashAndDigests( seeds, undefined, CODE_STOPS );
	const parts = {
		data: memo.upstream.data,
		startup: memo.upstream.startup,
		settings: memo.settings,
		roots: await rootsPart( roots, key ),
		code: { [LANE_CODE]: code.hash },
		// The digest of every file that hash counted: a rerun names the
		// file that moved, where changedParts can only say "code lane".
		codeFiles: code.digests
	};
	// Every part keys what the lane read, never where (#5569).
	for ( const part of [ parts.startup, parts.settings, parts.roots, parts.code[LANE_CODE] ] ) {
		refuseKeyPart( KEY_BUILDER, part );
	}
	return parts;
}

/*
================
readRecord

A lane's record, or undefined when there is none to read.
================
*/
async function readRecord( memo, name ) {
	const text = await readFile( path.join( memo.memoRoot, `${name}.json` ), "utf8" ).catch( () => null );
	if ( text === null ) return undefined;
	try {
		return JSON.parse( text );
	} catch {
		return undefined;
	}
}

/*
================
runs

Says why a lane runs instead of replaying.
================
*/
function runs( memo, name, why ) {
	memo.log( `[resource-build] lane ${name}: runs (${why})` );
	return undefined;
}

/*
================
replay

The recorded result when the record's parts match and its outputs are
untouched, else undefined. interrupted: the lane ran in a build that
did not finish (its running marker), so even a matching record is not
replayed.

A record from before the reach keys (its entry part) runs once and is
written again under today's keys. #5205 tried to upgrade such records
in place, but every lane's reach holds resourceLanes.mjs, which no
record written before it could list, so the upgrade never succeeded on
a real record (checked against the eight records of the 2026-12-03
staging); it is gone, and the miss says why.
================
*/
async function replay( memo, name, { parts }, interrupted ) {
	const record = await readRecord( memo, name );
	if ( record?.version !== MEMO_VERSION ) return undefined;
	if ( record.parts && LEGACY_ENTRY in record.parts ) return runs( memo, name, LEGACY_REASON );
	const recorded = record.parts;
	const changed = await changedParts( recorded, parts, await fileHashes( memo ) );
	if ( changed.length > 0 ) return runs( memo, name, `${changed.join( ", " )} changed` );
	const claims = record.outputs.map( row => row[0] );
	const now = await outputSignatures( claims, memo.publicRoot );
	const moved = now.find( ( row, index ) => row.join( "|" ) !== record.outputs[index].join( "|" ) );
	if ( moved ) return runs( memo, name, `output ${moved[0]} changed` );
	if ( interrupted ) return runs( memo, name, "its last run did not finish" );
	const unpublished = await uncommittedOutput( record.outputDigests );
	if ( unpublished ) return runs( memo, name, `output ${unpublished} was never committed` );
	await learnKeys( memo, name, { record, recorded, parts } );
	hearRecordedSettings( name, recorded );
	claimKeptPublicPaths( claims );
	memo.replayed.set( name, claims );
	return decodeResult( record.result );
}

/*
================
hearRecordedSettings

A replayed lane read what its record holds: its setting reads are heard
again by the scopes around it (the build's record keys them, #5659). A
record keyed on every setting's answer (an opaque lane) cannot name
them, so the build's account is partial.
================
*/
function hearRecordedSettings( name, recorded ) {
	if ( !Array.isArray( recorded.reads ) ) {
		markUnheard( `lane ${name} replayed a record keyed on every setting` );
		return;
	}
	for ( const [read] of recorded.reads ) {
		if ( read.startsWith( SETTING_READ ) ) noteSettingRead( read.slice( SETTING_READ.length ) );
	}
}

/*
================
learnKeys

A record that replayed learns the keys it predates, on the replay it
earned: the per-folder data keys
#4337 added beside each root hash, which are instrumentation, not a
change (changedParts already proved every shared key equal). Without
this the first build carrying new keys reruns every lane and names
folders that never moved. replayed is { record, recorded, parts }:
recorded are the record's parts as this build keys them.
================
*/
async function learnKeys( memo, name, replayed ) {
	const { record, recorded, parts } = replayed;
	const dataKeyed = !Array.isArray( recorded.reads );
	const newFolders = dataKeyed && Object.keys( parts.data ?? {} ).some( key => !(key in (recorded.data ?? {})) );
	if ( recorded === record.parts && !newFolders ) return;
	const learned = newFolders ? { ...recorded, data: parts.data } : recorded;
	// Bookkeeping only: when the write fails, a later build learns the keys instead.
	await writeStateJson( path.join( memo.memoRoot, `${name}.json` ), { ...record, parts: learned } ).catch( () => {} );
}

/*
================
writeRecord

One lane's record as the tree now stands: its reads' digests (a
read-keyed record drops the coarse parts its reads replace), its
claimed outputs' signatures and its result.
================
*/
async function writeRecord( memo, name, record ) {
	const { data, startup, settings, ...rest } = record.parts;
	const parts = record.reads ?
		{ ...rest, reads: await readDigests( record.reads, await fileHashes( memo ) ) } :
		record.parts;
	await writeStateJson( path.join( memo.memoRoot, `${name}.json` ), {
		version: MEMO_VERSION,
		parts,
		outputs: await outputSignatures( record.claims, memo.publicRoot ),
		outputDigests: await outputDigests( memo, record.claims ),
		result: record.result
	} );
}

/*
================
outputDigests

[publicPath, sha256] for each claimed file, sorted; a missing file's
digest is null. The signatures beside them say an output was touched;
these say whether its bytes moved, so a lane that ran and wrote the
same bytes is known (noteLaneWaste). The memo's hash cache answers from
a file's stat while nothing moved, as it does for reads.
================
*/
async function outputDigests( memo, claims ) {
	const hashCache = await fileHashes( memo );
	const sorted = [ ...claims ].sort();
	return mapWithConcurrency( sorted, STAT_CONCURRENCY, async publicPath => {
		const digest = await hashCache.hashFile( publicFile( memo, publicPath ) ).catch( () => undefined );
		return [ publicPath, digest ?? null ];
	} );
}

/*
================
publicFile

A claimed public path as the file it names under the public root.
================
*/
function publicFile( memo, publicPath ) {
	return path.join( memo.publicRoot, publicPath.replace( /^\/+/, "" ) );
}

/*
================
memoizedLane

Runs the lane, or replays its record. inputs.seeds are the lane's code
({ file, names }, codeStamp.mjs exportsCodeHash); inputs.roots are
fingerprint roots the lane alone reads beyond the shared upstream;
inputs.key, when set, digests an input that is no file tree (the npc
lane's server rosters).
================
*/
async function memoizedLane( memo, name, inputs, run ) {
	const parts = await laneParts( memo, inputs );
	const previous = await readRecord( memo, name );
	const marker = path.join( memo.memoRoot, `${name}${RUNNING_SUFFIX}` );
	const interrupted = await stat( marker ).then( () => true, () => false );
	const replayed = memo.force ? undefined : await replay( memo, name, { parts, seeds: inputs.seeds }, interrupted );
	if ( replayed !== undefined ) {
		memo.log( `[resource-build] lane ${name}: unchanged, replayed` );
		return replayed;
	}
	// Written before the lane writes anything; removed once it is recorded.
	await writeStateJson( marker, { lane: name, started: new Date().toISOString() } );
	const claims = new Set();
	const laneStartedAt = performance.now();
	const { result, reads, opaque } = await trackReads( () => recordClaims( claims, run ), { complete: true } );
	await recordLane( memo, name, { parts, claims, result, reads, opaque } );
	await rm( marker, { force: true } );
	await noteLaneWaste( memo, name, inputs, previous, (performance.now() - laneStartedAt) / MS_PER_SECOND );
	return result;
}

/*
================
noteLaneWaste

Notes a lane that ran and wrote the bytes its previous record held:
the same claimed outputs by digest and the same recorded result. The
row names what moved (laneMovedParts) and prices the run, for the
build's waste report (graph/wasteReport.mjs). A lane with no previous
record, one the run did not record (pending), or one whose bytes or
result moved is no waste and stays silent.
================
*/
async function noteLaneWaste( memo, name, inputs, previous, seconds ) {
	if ( !previous || previous.version !== MEMO_VERSION || !memo.pending.has( name ) ) return;
	const current = await readRecord( memo, name );
	if ( !current || current.result !== previous.result ) return;
	if ( !digestsMatch( previous.outputDigests, current.outputDigests ) ) return;
	const moved = laneMovedParts( previous, current, inputs );
	if ( moved.length === 0 ) return;
	memo.wasted.push( { step: `lane ${name}`, seconds, moved } );
}

/*
================
digestsMatch

Whether two [path, digest] lists name the same paths with the same
digests; a list a record from before output digests lacks never matches.
================
*/
function digestsMatch( before, after ) {
	if ( !Array.isArray( before ) || !Array.isArray( after ) ) return false;
	const sorted = rows => JSON.stringify( [ ...rows ].sort() );
	return sorted( before ) === sorted( after );
}

/*
================
laneMovedParts

What moved between a lane's previous record and the record its rerun
wrote, named: a read, a file of the lane's code, a data root, the roots
or computed key, the start-up outputs or settings a keyed record holds,
or a claimed output that was touched but kept its bytes. A code hash
that moved while its file digests cannot say which file (a record from
before codeFiles) names nothing here: the row then rests on its other
parts, or stays silent when there are none.
================
*/
function laneMovedParts( previous, current, inputs ) {
	const before = previous.parts ?? {}, after = current.parts ?? {};
	const moved = [];
	if ( Array.isArray( before.reads ) && Array.isArray( after.reads ) ) {
		for ( const entry of movedPairNames( before.reads, after.reads ) ) moved.push( `read ${entry}` );
	} else {
		moved.push( ...changedData( before.data ?? {}, after.data ?? {} ) );
		if ( before.startup !== after.startup ) moved.push( "startup" );
		if ( before.settings !== after.settings ) moved.push( "settings" );
	}
	if ( before.roots !== after.roots ) moved.push( inputs.key ? "roots/key" : "roots" );
	// A record from before codeFiles names no file: its code move stays
	// unnamed rather than naming every file the lane now counts.
	if ( Array.isArray( before.codeFiles ) && Array.isArray( after.codeFiles ) ) {
		for ( const file of movedPairNames( before.codeFiles, after.codeFiles ) ) moved.push( `code file ${file}` );
	}
	const beforeSignatures = new Map( (previous.outputs ?? []).map( row => [ row[0], row.join( "|" ) ] ) );
	for ( const row of current.outputs ?? [] ) {
		const signature = beforeSignatures.get( row[0] );
		if ( signature !== undefined && signature !== row.join( "|" ) ) moved.push( `output ${row[0]} touched` );
	}
	return moved;
}

/*
================
recordLane

Committed the moment the lane finishes: a build that dies in a later
lane leaves this one's result, claims and outputs on record, and the
restart replays it. commit() writes it again after the pack tail, with
the signatures the next build finds. ran is { parts, claims, result,
reads, opaque }.
================
*/
async function recordLane( memo, name, ran ) {
	const encoded = encodeResult( ran.result );
	if ( encoded === undefined ) {
		memo.log( `[resource-build] lane ${name}: result is not plain data; not recorded` );
		return;
	}
	if ( ran.opaque && memo.readsOnly ) {
		memo.log( `[resource-build] lane ${name}: not recorded (it started a ${ran.opaque}); the next run records` );
		await rm( path.join( memo.memoRoot, `${name}.json` ), { force: true } );
		return;
	}
	if ( ran.opaque ) memo.log( `[resource-build] lane ${name}: keyed on the data roots (it started a ${ran.opaque})` );
	const record = { parts: ran.parts, claims: ran.claims, result: encoded, reads: ran.opaque ? undefined : ran.reads };
	memo.pending.set( name, record );
	await writeRecord( memo, name, record );
	await memo.hashCache?.save();
}

/*
================
commitLanes

Writes the records of the lanes that ran, once the build succeeded. The
output signatures are taken now, after the pack tail, so they describe
the files as the next build will find them.
================
*/
async function commitLanes( memo ) {
	for ( const [name, record] of memo.pending ) await writeRecord( memo, name, record );
	memo.pending.clear();
	await memo.hashCache?.save();
}
