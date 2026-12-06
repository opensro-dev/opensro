/*
===========================================================================

serverProjectionMemo.test.mjs - when the server projection keeps its tree

A record holds while its code, build knobs, reads and published files
hold; each part that moves names itself, so the build's log says why the
projection ran (#5204 item 10). Reads inside the run's temporary tree are
its outputs and never enter the record.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LISTED, SETTING_READ } from "../../build/graph/reads.mjs";
import {
	keptProjection,
	recordProjection,
	sweepProjectionRecords,
	treeReads
} from "../../build/server/projectionMemo.mjs";

const KEY = { code: "code-a" };
// A build-only switch row (scripts/data/build-settings.json) the projection reads.
const SWITCH = "SRO_PETS";
// A published file and its manifest entry.
const OUTPUT_NAME = "textdata/a.txt";
const FILES = [ { path: OUTPUT_NAME, mediaType: "text/plain; charset=utf-8", size: 6, digest: "sha256:x" } ];

/*
================
withProjection

A temp folder with one input, a published tree of one file, and a record
written over them.
================
*/
async function withProjection( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-projection-memo-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const memoRoot = path.join( root, "memo" ),
		outputRoot = path.join( root, "out" ),
		input = path.join( root, "in.txt" );
	await writeFile( input, "input" );
	await mkdir( path.join( outputRoot, "textdata" ), { recursive: true } );
	await writeFile( path.join( outputRoot, OUTPUT_NAME ), "output" );
	await recordProjection( outputRoot, KEY, { reads: [ input ], files: FILES }, memoRoot );
	return { root, memoRoot, outputRoot, input };
}

test("an unchanged projection is kept with its recorded files", async ( t ) => {
	const { memoRoot, outputRoot } = await withProjection( t );
	assert.deepEqual( await keptProjection( outputRoot, KEY, [ OUTPUT_NAME ], memoRoot ), { files: FILES } );
});

test("the memo's digests live in the one shared hash cache, not beside its records", async ( t ) => {
	const { memoRoot, outputRoot } = await withProjection( t );
	await keptProjection( outputRoot, KEY, [ OUTPUT_NAME ], memoRoot );
	const names = await readdir( memoRoot );
	assert.ok(
		!names.includes( "file-hash-cache.json" ),
		`the memo root holds its own hash cache: ${names.join( ", " )}`
	);
});

test("each moved part names itself", async ( t ) => {
	const { root, memoRoot, outputRoot, input } = await withProjection( t );
	const why = async ( key, listing = [ OUTPUT_NAME ] ) =>
		(await keptProjection( outputRoot, key, listing, memoRoot )).why;
	assert.equal(
		await keptProjection( path.join( root, "other" ), KEY, [], memoRoot ).then( kept => kept.why ),
		"no record"
	);
	assert.equal( await why( { ...KEY, code: "code-b" } ), "code changed" );
	assert.equal( await why( KEY, [ OUTPUT_NAME, "stray.json" ] ), "output folder changed: stray.json" );
	assert.equal( await why( KEY, [] ), "output folder changed: " + OUTPUT_NAME );
	// An output edited since it was published.
	const later = new Date( Date.now() + 60000 );
	await utimes( path.join( outputRoot, OUTPUT_NAME ), later, later );
	assert.equal( await why( KEY ), "output changed: " + OUTPUT_NAME );
	// An input with new bytes.
	await writeFile( input, "input, edited" );
	assert.equal( await why( KEY ), "read changed: " + input );
});

test("a setting the projection read names itself when it answers otherwise", async ( t ) => {
	const { memoRoot, outputRoot, input } = await withProjection( t );
	const before = process.env[SWITCH];
	t.after( () => {
		if ( before === undefined ) delete process.env[SWITCH];
		else process.env[SWITCH] = before;
	} );
	const read = `${SETTING_READ}flag ${SWITCH}`;
	process.env[SWITCH] = "off";
	await recordProjection( outputRoot, KEY, { reads: [ input, read ], files: FILES }, memoRoot );
	assert.deepEqual( await keptProjection( outputRoot, KEY, [ OUTPUT_NAME ], memoRoot ), { files: FILES } );
	// White space around the same word answers the same.
	process.env[SWITCH] = " off\r\n";
	assert.deepEqual( await keptProjection( outputRoot, KEY, [ OUTPUT_NAME ], memoRoot ), { files: FILES } );
	process.env[SWITCH] = "on";
	assert.equal( (await keptProjection( outputRoot, KEY, [ OUTPUT_NAME ], memoRoot )).why, "read changed: " + read );
});

test("reads inside the run's temporary tree are not inputs", () => {
	const temporaryRoot = path.resolve( "out.tmp-1" );
	const kept = path.resolve( "textdata", "a.txt" );
	const reads = [
		kept,
		path.join( temporaryRoot, "world-authority", "x.json" ),
		LISTED + temporaryRoot,
		LISTED + path.resolve( "textdata" )
	];
	assert.deepEqual( treeReads( reads, temporaryRoot ), [ kept, LISTED + path.resolve( "textdata" ) ] );
});

test("a build keeps its own record and sweeps other roots' idle ones", async ( t ) => {
	const { root, memoRoot, outputRoot } = await withProjection( t );
	await recordProjection( path.join( root, "staging" ), KEY, { reads: [], files: [] }, memoRoot );
	const old = new Date( Date.now() - 30 * 24 * 60 * 60 * 1000 );
	for ( const name of await readdir( memoRoot ) ) await utimes( path.join( memoRoot, name ), old, old );
	const removed = await sweepProjectionRecords( outputRoot, memoRoot );
	assert.equal( removed.length, 1, "the idle staging record goes" );
	const left = await readdir( memoRoot );
	assert.equal( left.length, 1, "only the caller's record stays: the memo root holds no hash cache file" );
	assert.deepEqual( await keptProjection( outputRoot, KEY, [ OUTPUT_NAME ], memoRoot ), { files: FILES } );
	const own = left[0];
	assert.ok( (await stat( path.join( memoRoot, own ) )).mtimeMs > old.getTime(), "the own record is marked used" );
});
