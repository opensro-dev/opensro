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
  to the orchestration reran every lane;
- environment: the SRO_* variables, less the knobs that only change speed;
- knobs: of those, the lines whose variable a file the lane reaches names
  (laneKnobsHash). A read-keyed lane compares knobs, so an audio or font
  lane no longer reruns for a teleport switch it never reads (#5204 item
  2); a lane that starts a child process compares the whole environment,
  since the child inherits every variable.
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
rebuilt. The replay re-claims those files for the publication and returns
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
import { createHash } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { buildStatePath, CLIENT_PUBLIC_ROOT } from "../../lib/generatedRoot.mjs";
import { trackReads } from "../graph/reads.mjs";
import { movedRead, readDigests } from "../graph/readDigests.mjs";
import { mapWithConcurrency } from "./asyncUtils.mjs";
import { codeClosure, codeHash, exportsCodeHash, exportsReach } from "./codeStamp.mjs";
import { openFileHashCache } from "./fileHashCache.mjs";
import { claimPublicPaths, recordClaims } from "./publicationLedger.mjs";
import { writeStateJson } from "./stateFile.mjs";
import { buildKnobLines, buildKnobsHash, hashRoots } from "./resourceBuildFingerprint.mjs";
import { rebuildRoot } from "../world/paths.mjs";

// v4: the knobs are buildKnobLines, the effective tomb posture included.
const MEMO_VERSION = 4;
const MEMO_ROOT = buildStatePath( "lane-memo" );
const STAT_CONCURRENCY = 64;
const KEY_PARTS = [ "startup", "environment", "roots" ];
// The parts a read-keyed record compares: its reads stand in for the
// data roots and the start-up outputs.
const READ_KEY_PARTS = [ "knobs", "roots" ];
// A knob line names its variable between its kind and "=" ("env SRO_X=1",
// "posture SRO_X=true", resourceBuildFingerprint.mjs buildKnobLines).
const KNOB_LINE = /^\w+ (\w+)=/;
// The quotes a prefix scan's literal sits in ("SRO_", npcModelRoster.mjs
// EXPORT_ENV_PREFIXES).
const PREFIX_QUOTES = [ '"', "'", "`" ];
// The character a scanned prefix ends on: a knob name's word boundary.
const PREFIX_END = "_";
// The one code key of a lane: what its seeds reach.
const LANE_CODE = "lane";
// The part only a record from before the reach keys holds: the whole
// text of resourceBuild.mjs (underReachKeys).
const LEGACY_ENTRY = "entry";
// A claimed output that is not there, in its signature.
const MISSING_SIZE = -1;
const HASH_CACHE_NAME = "file-hash-cache.json";
const RUNNING_SUFFIX = ".running";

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
underReachKeys

A record's parts as this build keys a lane, and the code that moved
under the keys it was written with. A record from before the reach keys
holds the whole text of resourceBuild.mjs (entry) and one whole-module
hash for each module listed for its lane. Those modules, hashed again
the old way, say whether the lane's code moved since; when none did, the
record takes today's code key and loses its entry, and the lane replays.
The listed modules vouch only for what their closures held: a file the
lane's seeds reach outside them was never keyed (the world lane's list
left out the animated objects, the lizard and the interface models), so
it could have moved unseen, and such a record runs instead of upgrading.
The entry is not asked: it is the over-broad part this replaces, and the
change that removed it moved its text. Without this the first build
under the reach keys would rerun every lane for a change of format.
================
*/
async function underReachKeys( recorded, current, seeds ) {
	if ( !recorded || !(LEGACY_ENTRY in recorded) ) return { parts: recorded, moved: [] };
	const moved = [];
	const listed = Object.keys( recorded.code ?? {} ).map( file => path.resolve( rebuildRoot, file ) );
	for ( const [file, hash] of Object.entries( recorded.code ?? {} ) ) {
		const now = await codeHash( path.resolve( rebuildRoot, file ) ).catch( () => null );
		if ( now !== hash ) moved.push( `code ${file}` );
	}
	const keyed = await closureOf( listed );
	const reached = (await exportsReach( seeds )).map( file => path.resolve( file ) );
	for ( const file of reached.filter( file => !keyed.has( file ) ) ) {
		moved.push(
			`code ${path.relative( rebuildRoot, file ).split( path.sep ).join( "/" )} (not under the old keys)`
		);
	}
	const { [LEGACY_ENTRY]: _entry, ...kept } = recorded;
	return { parts: { ...kept, code: current.code }, moved };
}

/*
================
closureOf

Every source file the given modules can run (codeClosure), as one set.
A module that no longer exists reaches nothing.
================
*/
async function closureOf( files ) {
	const reached = new Set();
	for ( const file of files ) {
		for ( const found of await codeClosure( file ).catch( () => [] ) ) reached.add( path.resolve( found ) );
	}
	return reached;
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
	return key ?
		`${hashed}\nkey ${await key()}` :
		hashed;
}

/*
================
createLaneMemo

options: upstream ({ data, startup } hashes of everything before the
lanes), force (run every lane), log, and for tests publicRoot and
memoRoot. The memo's state is one plain object the functions below take.
================
*/
export function createLaneMemo( {
	upstream,
	force = false,
	log = console.log,
	publicRoot = CLIENT_PUBLIC_ROOT,
	memoRoot = MEMO_ROOT
} ) {
	const memo = {
		upstream,
		force,
		log,
		publicRoot,
		memoRoot,
		environment: buildKnobsHash(),
		knobLines: buildKnobLines(),
		// Source text by absolute path, read once per build (laneKnobsHash).
		sources: new Map(),
		// The records of the lanes that ran, until commit writes them again.
		pending: new Map(),
		hashCache: null
	};
	return {
		lane: ( name, inputs, run ) => memoizedLane( memo, name, inputs, run ),
		commit: () => commitLanes( memo )
	};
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
	return {
		data: memo.upstream.data,
		startup: memo.upstream.startup,
		environment: memo.environment,
		knobs: await laneKnobsHash( memo, seeds ),
		roots: await rootsPart( roots, key ),
		code: { [LANE_CODE]: await exportsCodeHash( seeds ) }
	};
}

/*
================
laneKnobsHash

The sha256 of the knob lines whose variable is named in a file the
lane's seeds reach (codeStamp.mjs exportsReach). A variable read under a
computed name still has its literal in a reached module: shardSwitch.mjs
reads the names its callers pass. A module that reads variables by
prefix (npcModelRoster.mjs hashes every SRO_ variable into the server
export's key, since the Go exporter reads knobs no JS names) names them
with the quoted prefix, which counts for every knob it starts
(namedIn). The assumption: a reached module reads a build knob only
under its name or a quoted prefix of it ending in "_". Naming a variable
is enough; reading it is not required, so the filter can only keep too
much, never too little.
================
*/
async function laneKnobsHash( memo, seeds ) {
	const reached = await exportsReach( seeds );
	const texts = [];
	for ( const file of reached ) texts.push( await sourceText( memo, path.resolve( file ) ) );
	const named = memo.knobLines.filter( line => namedIn( texts, KNOB_LINE.exec( line )?.[1] ) );
	return createHash( "sha256" ).update( named.map( line => `${line}\n` ).join( "" ) ).digest( "hex" );
}

/*
================
namedIn

Whether any text names the variable, whole or as a quoted prefix ending
in "_" ("SRO_" names every SRO_ knob); a line with no variable is kept.
================
*/
function namedIn( texts, name ) {
	if ( name === undefined ) return true;
	const quoted = quotedPrefixes( name );
	return texts.some( text => text.includes( name ) || quoted.some( prefix => text.includes( prefix ) ) );
}

/*
================
quotedPrefixes

Every quoted literal a prefix scan for the variable could use: each
proper prefix ending in "_", in each quote ("SRO_" for SRO_MUHAN).
================
*/
function quotedPrefixes( name ) {
	const quoted = [];
	for (
		let end = name.indexOf( PREFIX_END );
		end >= 0 && end < name.length - 1;
		end = name.indexOf( PREFIX_END, end + 1 )
	) {
		const prefix = name.slice( 0, end + 1 );
		quoted.push( ...PREFIX_QUOTES.map( quote => quote + prefix + quote ) );
	}
	return quoted;
}

/*
================
sourceText

A reached file's text, once per build; empty when it cannot be read.
================
*/
async function sourceText( memo, file ) {
	if ( !memo.sources.has( file ) ) memo.sources.set( file, await readFile( file, "utf8" ).catch( () => "" ) );
	return memo.sources.get( file );
}

/*
================
underKnobKeys

A read-keyed record from before the knobs part holds the whole
environment only. When that equals today's, every knob it was built
under stands, which is stricter than today's key: the record takes the
lane's knobs part instead of rerunning (learnKeys writes it back).
================
*/
function underKnobKeys( recorded, current ) {
	if ( !recorded || !Array.isArray( recorded.reads ) || "knobs" in recorded ) return recorded;
	return recorded.environment === current.environment ? { ...recorded, knobs: current.knobs } : recorded;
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
================
*/
async function replay( memo, name, { parts, seeds }, interrupted ) {
	const record = await readRecord( memo, name );
	if ( record?.version !== MEMO_VERSION ) return undefined;
	const recorded = await underReachKeys( underKnobKeys( record.parts, parts ), parts, seeds );
	const changed = recorded.moved.length > 0 ?
		recorded.moved :
		await changedParts( recorded.parts, parts, await fileHashes( memo ) );
	if ( changed.length > 0 ) return runs( memo, name, `${changed.join( ", " )} changed` );
	const claims = record.outputs.map( row => row[0] );
	const now = await outputSignatures( claims, memo.publicRoot );
	const moved = now.find( ( row, index ) => row.join( "|" ) !== record.outputs[index].join( "|" ) );
	if ( moved ) return runs( memo, name, `output ${moved[0]} changed` );
	if ( interrupted ) return runs( memo, name, "its last run did not finish" );
	await learnKeys( memo, name, { record, recorded: recorded.parts, parts } );
	claimPublicPaths( claims );
	return decodeResult( record.result );
}

/*
================
learnKeys

A record that replayed learns the keys it predates, on the replay it
earned: the reach keys (underReachKeys), and the per-folder data keys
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
	const { data, startup, ...rest } = record.parts;
	const parts = record.reads ?
		{ ...rest, reads: await readDigests( record.reads, await fileHashes( memo ) ) } :
		record.parts;
	await writeStateJson( path.join( memo.memoRoot, `${name}.json` ), {
		version: MEMO_VERSION,
		parts,
		outputs: await outputSignatures( record.claims, memo.publicRoot ),
		result: record.result
	} );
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
	const { result, reads, opaque } = await trackReads( () => recordClaims( claims, run ), { complete: true } );
	await recordLane( memo, name, { parts, claims, result, reads, opaque } );
	await rm( marker, { force: true } );
	return result;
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
