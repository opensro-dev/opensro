/*
===========================================================================

contentCacheReads.test.mjs - a content cache's own files are no step's inputs

A cache named through sharedCachePath (lib/generatedRoot.mjs) holds what
its keys decide, and a step derives those keys from its real inputs. The
read tracker (build/graph/reads.mjs) therefore leaves the cache's files
out of a step's reads, whether the cache sits under the shared root or
beside the tree, while a file anywhere else is still recorded.

===========================================================================
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LISTED, noteRead, trackReads } from "../../build/graph/reads.mjs";
import { insideContentCache, sharedCachePath } from "../../lib/generatedRoot.mjs";

/*
================
cacheAndInput

A temp root holding a content cache with one object, a second cache
that is not named to anyone, and an input file: { cache, object,
unnamed, input }.
================
*/
async function cacheAndInput( t, name, shared ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-cache-reads-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const treeLocal = path.join( root, "tree", ".state", "cache", name );
	const cache = sharedCachePath( name, treeLocal, shared ? path.join( root, "shared" ) : undefined );
	const object = path.join( cache, "objects", "00", "0011" );
	const unnamed = path.join( root, "tree", ".state", "cache", `${name}-unnamed`, "entry" );
	const input = path.join( root, "tree", "extracted", "table.txt" );
	for ( const file of [ object, unnamed, input ] ) {
		await mkdir( path.dirname( file ), { recursive: true } );
		await writeFile( file, file );
	}
	return { cache, object, unnamed, input };
}

/*
================
readEverything

A step's reads: the cache's object every way a step can touch it (read,
stat, listing, an explicit note), then an input, its folder's listing
and the unnamed cache.
================
*/
async function readEverything( tree ) {
	fs.readFileSync( tree.object );
	fs.statSync( tree.object );
	fs.readdirSync( path.dirname( tree.object ) );
	await fs.promises.readFile( tree.object );
	noteRead( tree.object );
	fs.readFileSync( tree.input );
	fs.readdirSync( path.dirname( tree.input ) );
	fs.readFileSync( tree.unnamed );
}

for ( const shared of [ true, false ] ) {
	const where = shared ? "under the shared cache root" : "beside the tree";
	test(`a step that reads a content cache ${where} records its inputs, not the cache`, async t => {
		const tree = await cacheAndInput( t, shared ? "probe-shared" : "probe-local", shared );
		const { reads } = await trackReads( () => readEverything( tree ), { complete: true } );
		assert.deepEqual(
			[ ...reads ].sort(),
			[ LISTED + path.dirname( tree.input ), tree.input, tree.unnamed ].sort()
		);
	});
}

test("inside a content cache is the cache folder and what it holds, in any spelling Windows allows", async t => {
	const tree = await cacheAndInput( t, "probe-spelling", true );
	assert.equal( insideContentCache( tree.cache ), true );
	assert.equal( insideContentCache( tree.object ), true );
	assert.equal( insideContentCache( tree.input ), false );
	assert.equal( insideContentCache( `${tree.cache}-beside` ), false, "a sibling whose name starts the same" );
	assert.equal( insideContentCache( tree.object.toUpperCase() ), process.platform === "win32" );
});
