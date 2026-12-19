/*
===========================================================================

portraitStillIndex.test.mjs - the portrait cache keeps answers, not bytes

The portrait cache held a second copy of every drawn still, keyed by who
asked: 17,151 PNG files (1.63 GiB) for 435 distinct pictures already in
the public tree (2026-12-03). These tests pin what replaced it: an index
of key -> published still that survives a build dying mid-draw, keeps
what a build names, drops what nobody named for the retention period,
and a cache folder that holds nothing its owner does not own.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
	finishIndex,
	forgetStill,
	INDEX_NAME,
	keepOnly,
	lookupStill,
	noteStill,
	openStillIndex
} from "../../build/char/portraitStillIndex.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
// Past the retention period (cacheRetention.mjs, fourteen days).
const IDLE_MS = 30 * DAY_MS;
const STILL_A = "/assets/npc/hunting-portraits/aaaa.png";
const STILL_B = "/assets/npc/hunting-portraits/bbbb.png";

/*
================
cacheRoot
================
*/
async function cacheRoot( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-still-index-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	return root;
}

test("a still noted by a build that dies is found by the next one", async t => {
	const root = await cacheRoot( t );
	const dying = await openStillIndex( root );
	await noteStill( dying, "key-1", STILL_A );
	// No finishIndex: the build died after the draw.
	const next = await openStillIndex( root );
	assert.equal( lookupStill( next, "key-1" ), STILL_A );
	assert.equal( lookupStill( next, "key-2" ), null );
});

test("the last line of a key wins, and finishing leaves one line a key", async t => {
	const root = await cacheRoot( t );
	const index = await openStillIndex( root );
	await noteStill( index, "key-1", STILL_A );
	await noteStill( index, "key-1", STILL_B );
	await finishIndex( index, new Set( [ "key-1" ] ) );
	const reopened = await openStillIndex( root );
	assert.equal( lookupStill( reopened, "key-1" ), STILL_B );
	assert.equal( reopened.entries.size, 1 );
});

test("a key the build names stays however old; a foreign key goes once idle", async t => {
	const root = await cacheRoot( t );
	const then = Date.now() - IDLE_MS;
	const old = await openStillIndex( root, then );
	for ( const key of [ "named", "foreign-old" ] ) await noteStill( old, key, STILL_A );
	await finishIndex( old, new Set( [ "named", "foreign-old" ] ) );
	const fresh = await openStillIndex( root );
	await noteStill( fresh, "foreign-new", STILL_B );
	assert.equal( await finishIndex( fresh, new Set( [ "named" ] ) ), 2 );
	const kept = await openStillIndex( root );
	assert.deepEqual( [ ...kept.entries.keys() ].sort(), [ "foreign-new", "named" ] );
});

test("the cache folder keeps only what its owner owns", async t => {
	const root = await cacheRoot( t );
	const owned = new Set( [ INDEX_NAME, "renderer-closure.json" ] );
	for ( const name of [ INDEX_NAME, "renderer-closure.json", "0123.png", "stray.tmp" ] ) {
		await writeFile( path.join( root, name ), "x" );
	}
	assert.deepEqual( (await keepOnly( root, owned )).sort(), [ "0123.png", "stray.tmp" ] );
	assert.deepEqual( (await readdir( root )).sort(), [ ...owned ].sort() );
});

/*
================
Only the group whose verification failed must be redrawn on retry.
================
*/
test( "a failed verification survives reopening the index", async t => {
	const root = await cacheRoot( t );
	const index = await openStillIndex( root );
	await noteStill( index, "bad", STILL_A );
	await noteStill( index, "good", STILL_B );
	await forgetStill( index, "bad" );
	const next = await openStillIndex( root );
	assert.equal( lookupStill( next, "bad" ), null );
	assert.equal( lookupStill( next, "good" ), STILL_B );
} );
