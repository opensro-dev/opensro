/*
===========================================================================

treeIdentityScale.mjs - the original stat walk against the producer's index

  node scripts/probes/treeIdentityScale.mjs <scratch-folder> [count ...]

For each count (default 10000 100000 1000000) a synthetic variant root
under the scratch folder: extracted/ with that many small files (1,000 per
folder), settled once by the real producer (variant_settle.py), with a
finished build's stamp. Every measurement runs in a fresh process and
reports its time inside the process (s), its wall time with process
startup and imports (wall), and what it did: files stat'ed, files and bytes read,
bytes written, hash operations and child processes. The cases:

- original: the walk the fingerprint ran before this change (hashRoots
  over extracted/ as a data root: one stat per file), in a fresh process;
- identity: producedTreeLines, the new no-op read, in a fresh process;
- update: one file's bytes change; the producer's incremental settle
  (changed=[path]) commits it, then the identity is read;
- delete: one file is removed; the same;
- interrupted: one file changes and the producer dies (os._exit) after
  writing the shard, before the index: the identity must refuse the tree
  (the caller walks), and the next settle (changed=()) recovers it.

Writes only under the scratch folder. Prints one JSON line per count.

===========================================================================
*/
import { execFileSync } from "node:child_process";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stateRootOf } from "../lib/generatedRoot.mjs";
import { VARIANT_STAMP_FORMAT, variantStampPath } from "../build/shared/treeIdentity.mjs";

const SCRIPTS_ROOT = fileURLToPath( new URL( "../", import.meta.url ) );
const FILES_PER_FOLDER = 1000;
const FOLDERS_PER_TOP = 100;
const WRITE_CONCURRENCY = 256;
const DEFAULT_COUNTS = [ 10000, 100000, 1000000 ];
const PYTHON = process.platform === "win32" ? "py" : "python3";
const PYTHON_PREFIX = process.platform === "win32" ? [ "-3" ] : [];

/*
================
fileName

Synthetic file i: extracted/t<top>/f<folder>/<i>.bin.
================
*/
function fileName( i ) {
	const folder = Math.floor( i / FILES_PER_FOLDER );
	return `extracted/t${Math.floor( folder / FOLDERS_PER_TOP )}/f${folder}/${i}.bin`;
}

/*
================
fixture

The files, written once (a .complete marker keeps a finished fixture), a
full settle by the producer, and the stamp.
================
*/
async function fixture( scratch, count ) {
	const root = path.join( scratch, `n${count}` );
	const complete = path.join( root, ".complete" );
	if ( !(await stat( complete ).then( () => true, () => false )) ) {
		for ( let start = 0; start < count; start += WRITE_CONCURRENCY ) {
			const batch = [];
			for ( let i = start; i < Math.min( count, start + WRITE_CONCURRENCY ); i++ ) {
				const file = path.join( root, fileName( i ) );
				batch.push(
					mkdir( path.dirname( file ), { recursive: true } ).then( () => writeFile( file, `asset ${i}\n` ) )
				);
			}
			await Promise.all( batch );
		}
		await writeFile( complete, "" );
	}
	// The files an earlier run changed or removed get their bytes back.
	for ( const i of [ Math.floor( count / 2 ), Math.floor( count / 3 ), Math.floor( count / 4 ) ] ) {
		await writeFile( path.join( root, fileName( i ) ), `asset ${i}\n` );
	}
	// Any earlier ledger (an older format, a previous run) goes: the cold
	// settle below is part of the fixture, not of a measurement.
	await rm( stateRootOf( root ), { recursive: true, force: true } );
	const cold = settle( root, null );
	await writeFile(
		variantStampPath( root ),
		JSON.stringify( { format: VARIANT_STAMP_FORMAT, inputs: { count }, version: 1 } )
	);
	return { root, cold };
}

/*
================
settle

The producer in a fresh Python process, counting what it does: stats,
files hashed and their bytes, bytes it wrote. dieBeforeIndex kills the
process (os._exit) the moment it would write the index.
================
*/
function settle( root, changed, dieBeforeIndex = false ) {
	const code = String.raw`
import sys, json, os, time
sys.path.insert(0, ${JSON.stringify( SCRIPTS_ROOT )})
from pathlib import Path
from core import state_document
from variant import variant_settle
counts = {"stats": 0, "filesRead": 0, "bytesRead": 0, "bytesWritten": 0, "hashes": 0}
real_stat, real_digest, real_write = os.stat, variant_settle.file_digest, state_document.write_atomically
def counted_stat(*a, **k):
	counts["stats"] += 1
	return real_stat(*a, **k)
def counted_digest(path):
	counts["filesRead"] += 1; counts["hashes"] += 1; counts["bytesRead"] += real_stat(path).st_size
	return real_digest(path)
def counted_write(path, data):
	if ${dieBeforeIndex ? "True" : "False"} and Path(path).name == variant_settle.INDEX_NAME:
		os._exit(3)
	counts["bytesWritten"] += len(data)
	return real_write(path, data)
os.stat = counted_stat
variant_settle.file_digest = counted_digest
state_document.write_atomically = counted_write
changed = json.loads(${JSON.stringify( JSON.stringify( changed ) )})
started = time.perf_counter()
result = variant_settle.settle(Path(${JSON.stringify( root )}), 8, changed=changed)
print(json.dumps({"s": round(time.perf_counter() - started, 3), **counts, **result}))
`;
	try {
		const started = performance.now();
		const out = execFileSync( PYTHON, [ ...PYTHON_PREFIX, "-c", code ], { encoding: "utf8", maxBuffer: 1 << 26 } );
		const wall = +((performance.now() - started) / 1000).toFixed( 3 );
		return { wall, ...JSON.parse( out.trim().split( "\n" ).pop() ) };
	} catch ( error ) {
		if ( dieBeforeIndex && error.status === 3 ) return { died: true };
		throw error;
	}
}

/*
================
inProcess

A measurement in a fresh Node process with fs, crypto and child_process
counted (patched before the module under test is imported; ESM imports
follow through syncBuiltinESMExports). kind "walk" runs the original
stat walk, "identity" the producer-index read.
================
*/
function inProcess( kind, root ) {
	const shared = path.join( SCRIPTS_ROOT, "build", "shared" ).split( path.sep ).join( "/" );
	const code = String.raw`
import fs from "node:fs";
import crypto from "node:crypto";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const counts = { stats: 0, filesRead: 0, bytesRead: 0, bytesWritten: 0, hashes: 0, children: 0, listings: 0 };
const p = fs.promises;
const wrap = ( object, name, count ) => { const real = object[name]; object[name] = function ( ...args ) { count( args ); return real.apply( this, args ); }; };
wrap( p, "stat", () => counts.stats++ );
wrap( p, "readdir", () => counts.listings++ );
const realRead = p.readFile;
p.readFile = async ( ...args ) => { const data = await realRead( ...args ); counts.filesRead++; counts.bytesRead += data.length; return data; };
wrap( p, "writeFile", args => { counts.bytesWritten += Buffer.byteLength( args[1] ); } );
wrap( crypto, "createHash", () => counts.hashes++ );
for ( const name of [ "spawn", "execFile", "spawnSync", "execFileSync", "exec" ] ) wrap( childProcess, name, () => counts.children++ );
syncBuiltinESMExports();
const root = ${JSON.stringify( root )};
const extracted = { label: "extracted", absolutePath: root + "/extracted" };
const started = performance.now();
let lines;
if ( ${JSON.stringify( kind )} === "walk" ) {
	const { hashRoots } = await import( "file:///${shared}/resourceBuildFingerprint.mjs" );
	const { openFileHashCache } = await import( "file:///${shared}/fileHashCache.mjs" );
	const hashes = await openFileHashCache( root + "/.bench-hash-cache.json" );
	const t = performance.now();
	await hashRoots( [ extracted ], hashes );
	console.log( JSON.stringify( { s: +((performance.now() - t) / 1000).toFixed( 3 ), ...counts } ) );
} else {
	const { producedTreeLines } = await import( "file:///${shared}/treeIdentity.mjs" );
	const before = { ...counts };
	const t = performance.now();
	lines = await producedTreeLines( extracted );
	const used = Object.fromEntries( Object.entries( counts ).map( ( [k, v] ) => [ k, v - before[k] ] ) );
	console.log( JSON.stringify( { s: +((performance.now() - t) / 1000).toFixed( 3 ), ...used, lines: lines === null ? null : lines.length, digest: lines === null ? null : crypto.createHash( "sha256" ).update( lines.join( "\n" ) ).digest( "hex" ) } ) );
}
`;
	const started = performance.now();
	const out = execFileSync( process.execPath, [ "--input-type=module", "-e", code ], { encoding: "utf8" } );
	const wall = +((performance.now() - started) / 1000).toFixed( 3 );
	return { wall, ...JSON.parse( out.trim().split( "\n" ).pop() ) };
}

/*
================
measure
================
*/
async function measure( scratch, count ) {
	const { root, cold } = await fixture( scratch, count );
	const original = [ inProcess( "walk", root ), inProcess( "walk", root ) ];
	const identity = [ inProcess( "identity", root ), inProcess( "identity", root ) ];

	const updated = fileName( Math.floor( count / 2 ) );
	await writeFile( path.join( root, updated ), `changed ${Date.now()}\n` );
	const updateSettle = settle( root, [ updated ] );
	const updateIdentity = inProcess( "identity", root );

	const deleted = fileName( Math.floor( count / 3 ) );
	await rm( path.join( root, deleted ) );
	const deleteSettle = settle( root, [ deleted ] );
	const deleteIdentity = inProcess( "identity", root );

	const interruptedFile = fileName( Math.floor( count / 4 ) );
	await writeFile( path.join( root, interruptedFile ), `interrupted ${Date.now()}\n` );
	const died = settle( root, [ interruptedFile ], true );
	const afterDeath = inProcess( "identity", root );
	const recovery = settle( root, [] );
	const recovered = inProcess( "identity", root );
	const full = settle( root, null );
	const reference = inProcess( "identity", root );

	return {
		count,
		coldSettle: cold,
		original,
		identity,
		update: { settle: updateSettle, identity: updateIdentity, moved: updateIdentity.digest !== identity[1].digest },
		delete: {
			settle: deleteSettle,
			identity: deleteIdentity,
			moved: deleteIdentity.digest !== updateIdentity.digest
		},
		interrupted: {
			producerDied: died.died === true,
			identityAfterDeath: afterDeath,
			recovery,
			recovered,
			recoveredEqualsFullSettle: recovered.digest === reference.digest
		},
		speedup: +(original[1].s / Math.max( identity[1].s, 0.001 )).toFixed( 1 )
	};
}

const [scratch, ...counts] = process.argv.slice( 2 );
if ( !scratch ) {
	console.error( "usage: node scripts/probes/treeIdentityScale.mjs <scratch-folder> [count ...]" );
	process.exit( 2 );
}
for ( const count of counts.length > 0 ? counts.map( Number ) : DEFAULT_COUNTS ) {
	console.log( JSON.stringify( await measure( path.resolve( scratch ), count ) ) );
}
