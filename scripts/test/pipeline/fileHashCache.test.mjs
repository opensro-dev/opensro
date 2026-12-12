/*
===========================================================================

fileHashCache.test.mjs - the build hash cache survives a move and forgets idle entries

A tree under a key root is keyed relative to it, so a project moved by a
rename (mtimes kept) still hits; an entry no run used for longer than the
idle limit is dropped when the cache is saved (#5029).

===========================================================================
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdtemp, mkdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { cacheKey, openFileHashCache } from "../../build/shared/fileHashCache.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC( 2026, 11, 2 );
const FILE_TIME = new Date( Date.UTC( 2026, 10, 1 ) );

/*
================
tempTree

A scratch folder with one file of fixed mtime under root/, removed after the test.
================
*/
async function tempTree( t ) {
	const dir = await mkdtemp( path.join( os.tmpdir(), "sro-hash-cache-" ) );
	t.after( () => rm( dir, { recursive: true, force: true } ) );
	const root = path.join( dir, "root" );
	await mkdir( root );
	const file = path.join( root, "a.bin" );
	await writeFile( file, "alpha" );
	await utimes( file, FILE_TIME, FILE_TIME );
	return { dir, root, file, cachePath: path.join( dir, "cache.json" ) };
}

/*
================
hashWithBytesSwapped

Hashes the file after replacing its bytes with the same size and mtime:
a cache hit still answers the old hash, a miss reads the new bytes.
================
*/
async function hashWithBytesSwapped( cache, file ) {
	await writeFile( file, "omega" );
	await utimes( file, FILE_TIME, FILE_TIME );
	return cache.hashFile( file );
}

test("a path under a key root is keyed relative to it", () => {
	const root = path.resolve( "/projects/one/generated" );
	assert.equal(
		cacheKey( path.join( root, "Assets", "A.bin" ), [ [ "generated", root ] ] ),
		"generated:assets/a.bin"
	);
	assert.equal(
		cacheKey( path.resolve( "/elsewhere/b.bin" ), [ [ "generated", root ] ] ),
		path.resolve( "/elsewhere/b.bin" ).toLowerCase()
	);
});

test("a moved root keeps every entry", async ( t ) => {
	const tree = await tempTree( t );
	const first = await openFileHashCache( tree.cachePath, { roots: [ [ "generated", tree.root ] ], now: NOW } );
	const sha = await first.hashFile( tree.file );
	await first.save();

	const moved = path.join( tree.dir, "moved" );
	await rename( tree.root, moved );
	const second = await openFileHashCache( tree.cachePath, { roots: [ [ "generated", moved ] ], now: NOW } );
	// A hit answers from the cache, so the swapped bytes are not read.
	assert.equal( await hashWithBytesSwapped( second, path.join( moved, "a.bin" ) ), sha );
});

test("an absolute key does not survive the move", async ( t ) => {
	const tree = await tempTree( t );
	const first = await openFileHashCache( tree.cachePath, { roots: [], now: NOW } );
	const sha = await first.hashFile( tree.file );
	await first.save();

	const moved = path.join( tree.dir, "moved" );
	await rename( tree.root, moved );
	const second = await openFileHashCache( tree.cachePath, { roots: [], now: NOW } );
	assert.notEqual( await hashWithBytesSwapped( second, path.join( moved, "a.bin" ) ), sha );
});

test("an entry idle past the limit is dropped on save, a used one is kept", async ( t ) => {
	const tree = await tempTree( t );
	const other = path.join( tree.root, "b.bin" );
	await writeFile( other, "beta" );
	const roots = [ [ "generated", tree.root ] ];

	const first = await openFileHashCache( tree.cachePath, { roots, now: NOW } );
	const shaA = await first.hashFile( tree.file );
	await first.hashFile( other );
	await first.save();

	// 40 days later only a.bin is used; b.bin goes when the cache is saved.
	const later = NOW + 40 * DAY_MS;
	const second = await openFileHashCache( tree.cachePath, { roots, now: later } );
	assert.equal( await second.hashFile( tree.file ), shaA );
	await second.save();

	const third = await openFileHashCache( tree.cachePath, { roots, now: later } );
	assert.equal( third.peekFileHash( tree.file, await stat( tree.file ) ), shaA );
	assert.equal( third.peekFileHash( other, await stat( other ) ), undefined );
});

test("an import or explicit cache path never probes the shared digest cache", async t => {
	const { cachePath } = await tempTree( t );
	const probes = t.mock.method( fs, "existsSync" );
	const { openFileHashCache: open } = await import( "../../build/shared/fileHashCache.mjs?probe" );
	await open( cachePath );
	const sharedProbes = () =>
		probes.mock.calls.filter( call => path.basename( String( call.arguments[0] ) ) === "file-hash-cache.json" );
	assert.equal( sharedProbes().length, 0 );
	await open();
	assert.ok( sharedProbes().length > 0 );
});
