/*
===========================================================================

hashCacheReads.test.mjs - a hash cache is never an input of its reader

Temp files stand in for the build (no game data). A step tracked with
trackReads( step, { complete: true } ) records every file the fs hooks
see. A hash cache it opens must not be among them: the build rewrites
the cache as it goes, and a recorded cache staled the outdoor render
store whenever a later copy saved it. A real input read in the same
step is still recorded, and untracked() hides only what runs inside it.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openFileHashCache } from "../../build/shared/fileHashCache.mjs";
import { trackReads, untracked } from "../../build/graph/reads.mjs";

/*
================
fixture

A temp folder with one input file and a saved hash cache that knows it.
================
*/
async function fixture( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-hash-cache-reads-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const input = path.join( root, "input.png" );
	await writeFile( input, "pixels" );
	const cachePath = path.join( root, "hash-cache.json" );
	const cache = await openFileHashCache( cachePath );
	await cache.hashFile( input );
	await cache.save();
	return { input, cachePath };
}

test("a complete scope records its input but not the hash cache it opened", async t => {
	const { input, cachePath } = await fixture( t );
	const { reads } = await trackReads( async () => {
		const cache = await openFileHashCache( cachePath );
		await cache.hashFile( input );
		await readFile( input );
	}, { complete: true } );
	assert.ok( reads.has( path.resolve( input ) ), "the real input is a read" );
	assert.ok( !reads.has( path.resolve( cachePath ) ), "the cache is not a read" );
});

test("untracked hides only the reads inside it", async t => {
	const { input, cachePath } = await fixture( t );
	const { reads } = await trackReads( async () => {
		await untracked( () => readFile( cachePath ) );
		await readFile( input );
	}, { complete: true } );
	assert.deepEqual( [ ...reads ].filter( read => !read.startsWith( "list:" ) ), [ path.resolve( input ) ] );
});
