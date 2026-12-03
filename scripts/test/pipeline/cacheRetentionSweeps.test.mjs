/*
===========================================================================

cacheRetentionSweeps.test.mjs - the caches that never shrank now do

Until 2026-12-02 the shared action store and the catalogue's linked
caches kept every entry any build ever wrote (#5087). The store now drops
a record no build hit for the retention period, then every object no
remaining record names once it is idle itself; a hit marks its record
used. A linked cache drops an entry only when no tree links it and it
has been idle.

===========================================================================
*/
import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CACHE_MAX_IDLE_MS, removeUnlinkedIdleFiles } from "../../build/shared/cacheRetention.mjs";
import { openFileHashCache } from "../../build/shared/fileHashCache.mjs";
import { runGraph } from "../../build/graph/graph.mjs";
import { objectPath, openStore, pruneActionStore, pruneActionStoreDaily } from "../../build/graph/store.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;

/*
================
scratch
================
*/
async function scratch( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-cache-sweeps-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	return root;
}

/*
================
age

Sets a file's mtime to ms in the past.
================
*/
async function age( file, ms ) {
	const then = new Date( Date.now() - ms );
	await utimes( file, then, then );
}

/*
================
TestLinkedCacheKeepsLinkedEntries
================
*/
test("a linked cache drops an idle entry no tree links, and keeps a linked or recent one", async t => {
	const root = await scratch( t );
	const cache = path.join( root, "cache" ), tree = path.join( root, "tree" );
	await mkdir( path.join( cache, "aa" ), { recursive: true } );
	await mkdir( tree );
	const linked = path.join( cache, "aa", "linked" ), orphan = path.join( cache, "aa", "orphan" );
	const recent = path.join( cache, "aa", "recent" );
	for ( const file of [ linked, orphan, recent ] ) await writeFile( file, path.basename( file ) );
	await link( linked, path.join( tree, "icon.webp" ) );
	await age( linked, CACHE_MAX_IDLE_MS + DAY_MS );
	await age( orphan, CACHE_MAX_IDLE_MS + DAY_MS );

	const swept = await removeUnlinkedIdleFiles( cache, { depth: 1 } );

	assert.equal( swept.removed, 1 );
	await assert.rejects( stat( orphan ), { code: "ENOENT" } );
	assert.equal( await readFile( linked, "utf8" ), "linked", "a tree still links it" );
	assert.equal( await readFile( recent, "utf8" ), "recent", "not idle yet" );
});

/*
================
fixture

A store, an input and an action that copies it upper-cased.
================
*/
async function fixture( t ) {
	const root = await scratch( t );
	await writeFile( path.join( root, "a.txt" ), "alpha" );
	const open = async () =>
		openStore( {
			root: path.join( root, "store" ),
			hashCache: await openFileHashCache( path.join( root, "hash-cache.json" ) ),
			codeHashOf: async () => "code-1"
		} );
	const action = {
		name: "upper",
		inputRoot: root,
		inputs: [ "a.txt" ],
		outputRoot: path.join( root, "out" ),
		outputs: [ "A.txt" ],
		code: [ path.join( root, "tool.mjs" ) ],
		run: async ( { outputRoot } ) => {
			const text = await readFile( path.join( root, "a.txt" ), "utf8" );
			await writeFile( path.join( outputRoot, "A.txt" ), text.toUpperCase() );
		}
	};
	return { root, open, action };
}

/*
================
build
================
*/
async function build( store, action ) {
	return runGraph( [ action ], { store, jobs: 1, env: {} } );
}

/*
================
recordFiles
================
*/
async function recordFiles( store ) {
	const { readdir } = await import( "node:fs/promises" );
	const files = [];
	for ( const fan of await readdir( path.join( store.root, "records" ) ) ) {
		for ( const name of await readdir( path.join( store.root, "records", fan ) ) ) {
			files.push( path.join( store.root, "records", fan, name ) );
		}
	}
	return files;
}

/*
================
TestStoreDropsIdleRecordAndItsObject
================
*/
test("the store drops a record no build hit and then the object only it named", async t => {
	const f = await fixture( t );
	const store = await f.open();
	try {
		await build( store, f.action );
		const [record] = await recordFiles( store );
		const object = objectPath( store, JSON.parse( await readFile( record, "utf8" ) ).outputs[0].sha256 );
		await age( record, CACHE_MAX_IDLE_MS + DAY_MS );
		await age( object, CACHE_MAX_IDLE_MS + DAY_MS );

		const swept = await pruneActionStore( store );

		assert.deepEqual( { records: swept.records, objects: swept.objects }, { records: 1, objects: 1 } );
		await assert.rejects( stat( record ), { code: "ENOENT" } );
		await assert.rejects( stat( object ), { code: "ENOENT" } );
	} finally {
		await store.shutdown();
	}
});

/*
================
TestStoreHitKeepsRecordAndObject
================
*/
test("a hit marks its record used, so neither it nor its object is dropped", async t => {
	const f = await fixture( t );
	const store = await f.open();
	try {
		await build( store, f.action );
		const [record] = await recordFiles( store );
		const object = objectPath( store, JSON.parse( await readFile( record, "utf8" ) ).outputs[0].sha256 );
		await age( record, CACHE_MAX_IDLE_MS + DAY_MS );
		await age( object, CACHE_MAX_IDLE_MS + DAY_MS );
		// The object's mtime is part of what the record vouches: restamp it.
		const vouched = JSON.parse( await readFile( record, "utf8" ) );
		vouched.outputs[0].objectMtimeMs = (await stat( object )).mtimeMs;
		await writeFile( record, JSON.stringify( vouched ) );
		await age( record, CACHE_MAX_IDLE_MS + DAY_MS );

		const results = await build( store, f.action );
		assert.equal( results.upper.hit, true, "the second build is a hit" );
		const swept = await pruneActionStore( store );

		assert.deepEqual( { records: swept.records, objects: swept.objects }, { records: 0, objects: 0 } );
		assert.ok( (await stat( record )).mtimeMs > Date.now() - DAY_MS, "the hit marked the record used" );
		await stat( object );
	} finally {
		await store.shutdown();
	}
});

/*
================
TestStoreSweepsOnceADay

#5204 item 8: a second sweep within a day reads nothing and drops
nothing; a day later, or with no readable stamp, it sweeps again.
================
*/
test("the store is swept at most once a day, and again once the day has passed", async t => {
	const f = await fixture( t );
	const store = await f.open();
	try {
		await build( store, f.action );
		const now = Date.now();
		assert.equal( (await pruneActionStoreDaily( store, now )).sinceLastSweepMs, undefined, "no stamp: it sweeps" );
		const [record] = await recordFiles( store );
		await age( record, CACHE_MAX_IDLE_MS + DAY_MS );

		const skipped = await pruneActionStoreDaily( store, now + DAY_MS / 2 );
		assert.equal( skipped.sinceLastSweepMs, DAY_MS / 2 );
		await stat( record );

		const swept = await pruneActionStoreDaily( store, now + DAY_MS );
		assert.equal( swept.records, 1, "a day later the idle record goes" );
		assert.equal(
			(await pruneActionStoreDaily( store, now - DAY_MS )).sinceLastSweepMs,
			undefined,
			"a stamp in the future sweeps"
		);
	} finally {
		await store.shutdown();
	}
});

/*
================
TestStoreSparesFreshUnnamedObject
================
*/
test("an object no record names yet is kept until it is idle", async t => {
	const f = await fixture( t );
	const store = await f.open();
	try {
		const fresh = objectPath( store, "f".repeat( 64 ) );
		await mkdir( path.dirname( fresh ), { recursive: true } );
		await writeFile( fresh, "being recorded" );

		const swept = await pruneActionStore( store );

		assert.equal( swept.objects, 0 );
		await stat( fresh );
	} finally {
		await store.shutdown();
	}
});
