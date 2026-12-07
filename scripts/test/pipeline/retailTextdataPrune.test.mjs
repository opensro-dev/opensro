/*
===========================================================================

retailTextdataPrune.test.mjs - the laid retail textdata does not pile up

retailTextdataDir lays the build tree's textdata once per content, about
97 MB a folder, in the build state's retail-textdata cache. Until
2026-12-04 nothing removed one: a kept variant staging held four after two
days of releases, 331 MB of second copies. A folder a build reuses is
marked used; one idle past TEXTDATA_MAX_IDLE_MS goes with the build's
cache prune, and so does a laying a killed build left behind.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CACHE_MAX_IDLE_MS, removeIdleEntries } from "../../build/shared/cacheRetention.mjs";
import { pruneRetailTextdata, TEXTDATA_MAX_IDLE_MS } from "../../build/shared/textDataIo.mjs";

const NOW = Date.UTC( 2026, 11, 4, 12 );
const CURRENT = "d49e1d7e0631de4b";
const IDLE = "13c8f5dc57f32e8b";
const RECENT = "ec656076f5c5a91b";

/*
================
textdataCache

A cache folder of entries, each [ name, ms idle ], with one file inside.
================
*/
async function textdataCache( t, entries ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-retail-textdata-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	for ( const [name, idleMs] of entries ) {
		const entry = path.join( root, name );
		await mkdir( entry );
		await writeFile( path.join( entry, "textquest.txt" ), name );
		const when = new Date( NOW - idleMs );
		await utimes( entry, when, when );
	}
	return root;
}

test("a laid textdata idle past its window goes; a recent one and foreign entries stay", async t => {
	const day = TEXTDATA_MAX_IDLE_MS;
	const root = await textdataCache( t, [
		[ CURRENT, 0 ],
		[ RECENT, day - 1 ],
		[ IDLE, day + 1 ],
		[ `${IDLE}.laying-4242`, day + 1 ],
		// The Go test helper's own laying (clientdata.go): size-mtime, not ours.
		[ "104857600-1796376169000000000", day * 30 ]
	] );
	const removed = await pruneRetailTextdata( { root, now: NOW } );
	assert.deepEqual( removed.sort(), [ IDLE, `${IDLE}.laying-4242` ] );
	assert.deepEqual( (await readdir( root )).sort(), [ "104857600-1796376169000000000", CURRENT, RECENT ] );
});

test("the window is shorter than the shared caches' two weeks", () => {
	assert.ok( TEXTDATA_MAX_IDLE_MS < CACHE_MAX_IDLE_MS );
});

test("removeIdleEntries takes an entry's own idle window", async t => {
	const root = await textdataCache( t, [ [ IDLE, 2 * 60 * 60 * 1000 ] ] );
	assert.deepEqual( await removeIdleEntries( root, { now: NOW } ), [] );
	assert.deepEqual( await removeIdleEntries( root, { idleMs: 60 * 60 * 1000, now: NOW } ), [ IDLE ] );
});
