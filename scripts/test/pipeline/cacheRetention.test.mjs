/*
===========================================================================

cacheRetention.test.mjs - a cache sweep keeps what a build names or used lately

removeIdleEntries is the one sweep every shared build cache runs (#5038):
an entry the build names stays (and is marked used when asked), an entry
idle past the limit goes, files and folders alike, and a missing cache
folder is an empty cache.

===========================================================================
*/

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CACHE_MAX_IDLE_MS, isIdle, removeIdleEntries } from "../../build/shared/cacheRetention.mjs";

const NOW = Date.UTC( 2026, 11, 2 );
const OLD = new Date( NOW - CACHE_MAX_IDLE_MS - 1000 );
const RECENT = new Date( NOW - CACHE_MAX_IDLE_MS + 60 * 1000 );

/*
================
cacheFolder

A scratch cache with entries of the given mtimes, removed after the test.
================
*/
async function cacheFolder( t, entries ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "cache-retention-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	for ( const [name, time, folder] of entries ) {
		const entry = path.join( root, name );
		if ( folder ) {
			await mkdir( entry );
			await writeFile( path.join( entry, "inner" ), name );
		} else {
			await writeFile( entry, name );
		}
		await utimes( entry, time, time );
	}
	return root;
}

test("an idle entry goes, a recent one and a named one stay", async ( t ) => {
	const root = await cacheFolder( t, [
		[ "idle.png", OLD ],
		[ "recent.png", RECENT ],
		[ "named.png", OLD ],
		[ "idle-folder", OLD, true ],
		[ "other.txt", OLD ]
	] );
	const removed = await removeIdleEntries( root, {
		accept: name => name.endsWith( ".png" ) || name.endsWith( "-folder" ),
		keep: name => name === "named.png",
		now: NOW
	} );
	assert.deepEqual( removed.sort(), [ "idle-folder", "idle.png" ] );
	assert.deepEqual( (await readdir( root )).sort(), [ "named.png", "other.txt", "recent.png" ] );
});

test("a kept entry is marked used only when asked", async ( t ) => {
	const root = await cacheFolder( t, [ [ "kept", OLD ], [ "untouched", OLD ] ] );
	await removeIdleEntries( root, { accept: name => name === "kept", keep: () => true, touchKept: true, now: NOW } );
	await removeIdleEntries( root, { accept: name => name === "untouched", keep: () => true, now: NOW } );
	assert.equal( (await stat( path.join( root, "kept" ) )).mtimeMs, NOW );
	assert.equal( (await stat( path.join( root, "untouched" ) )).mtimeMs, OLD.getTime() );
});

test("a missing cache folder is an empty cache", async () => {
	assert.deepEqual( await removeIdleEntries( path.join( os.tmpdir(), "no-such-cache-folder-5038" ) ), [] );
});

test("idle means past the limit, not at it", () => {
	assert.equal( isIdle( NOW - CACHE_MAX_IDLE_MS, NOW ), false );
	assert.equal( isIdle( NOW - CACHE_MAX_IDLE_MS - 1, NOW ), true );
});
