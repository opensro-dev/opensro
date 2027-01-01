/*
===========================================================================

persistent-inventory.test.mjs - the store's inventory rebuild (persistent.ts)

A new worker rebuilds the store's inventory before its first write, and
every write waits behind it. Reading each stored entry for its size held
writes for minutes on a store of tens of thousands, so world-entry bursts
were skipped instead of stored. The rebuild now takes sizes from the
admitted manifests and reads only entries none of them names.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createPersistentAssets } = await import( "../../src/engine/runtime/assets/worker/packs/persistent.ts" );

const ORIGIN = "https://example.test";
const BYTES = Uint8Array.of( 1, 2, 3 );

/*
================
storage

Synthetic Cache Storage and storage estimate, restored after t. keys()
keeps insertion order, as Cache Storage does; matches counts every read,
and an awaited hooks.beforeMatch holds a read where a test needs it.
hooks.refuse refuses the next put for quota.
================
*/
function storage( t, quota = 1 << 30 ) {
	const rows = new Map();
	const counts = { matches: 0 };
	/** @type {{ beforeMatch: ( url: string ) => Promise<void> | void, refuse: boolean }} */
	const hooks = { beforeMatch: () => {}, refuse: false };
	const rowKey = request => request instanceof Request ? request.url : String( request );
	const cache = {
		async match( request ) {
			counts.matches++;
			await hooks.beforeMatch( rowKey( request ) );
			return rows.get( rowKey( request ) )?.clone();
		},
		async keys() {
			return [ ...rows.keys() ].map( url => new Request( url ) );
		},
		async delete( request ) {
			return rows.delete( rowKey( request ) );
		},
		async put( request, response ) {
			if ( hooks.refuse ) {
				hooks.refuse = false;
				throw new DOMException( "full", "QuotaExceededError" );
			}
			rows.set( rowKey( request ), new Response( await response.arrayBuffer(), { headers: response.headers } ) );
		}
	};
	const oldCaches = Object.getOwnPropertyDescriptor( globalThis, "caches" );
	const oldNavigator = Object.getOwnPropertyDescriptor( globalThis, "navigator" );
	Object.defineProperty( globalThis, "caches", { configurable: true, value: { open: async () => cache } } );
	Object.defineProperty( globalThis, "navigator", {
		configurable: true,
		value: { storage: { estimate: async () => ({ quota }) } }
	} );
	t.after( () => {
		if ( oldCaches ) Object.defineProperty( globalThis, "caches", oldCaches );
		else Reflect.deleteProperty( globalThis, "caches" );
		if ( oldNavigator ) Object.defineProperty( globalThis, "navigator", oldNavigator );
		else Reflect.deleteProperty( globalThis, "navigator" );
	} );
	return { rows, counts, hooks };
}

/*
================
digestKey
================
*/
function digestKey( digest ) {
	return ORIGIN + "/assets/.verified/" + digest;
}

test("the rebuild reads no entry an admitted manifest sizes", async t => {
	const s = storage( t );
	const seed = createPersistentAssets();
	for ( const digest of [ "a", "b", "stale" ] ) await seed.write( ORIGIN, digest, BYTES );
	// A new worker: its manifest names a and b, not the older release's entry.
	const store = createPersistentAssets();
	store.addSizes( ORIGIN, [ [ "a", BYTES.length ], [ "b", BYTES.length ] ] );
	s.counts.matches = 0;
	await store.write( ORIGIN, "c", BYTES );
	assert.equal( s.counts.matches, 1, "only the entry no manifest names is read for its size" );
	assert.equal( store.stats().writes, 1 );
	assert.equal( s.rows.size, 4 );
});

test("an entry no admitted manifest names is evicted before any the manifest names", async t => {
	const s = storage( t );
	const seed = createPersistentAssets();
	// The unnamed entry is neither the oldest nor the newest stored.
	for ( const digest of [ "a", "stale", "b" ] ) await seed.write( ORIGIN, digest, BYTES );
	// Room for three entries: the fourth write evicts one.
	const store = createPersistentAssets( () => 3 * BYTES.length );
	store.addSizes( ORIGIN, [ [ "a", BYTES.length ], [ "b", BYTES.length ], [ "c", BYTES.length ] ] );
	await store.write( ORIGIN, "c", BYTES );
	assert.deepEqual( [ ...s.rows.keys() ].sort(), [ "a", "b", "c" ].map( digestKey ) );
	assert.equal( store.stats().evictions, 1 );
});

test("spare room is free budget or an older release's entry, never this release's", async t => {
	storage( t );
	const seed = createPersistentAssets();
	await seed.write( ORIGIN, "stale", BYTES );
	const store = createPersistentAssets( () => 3 * BYTES.length );
	store.addSizes( ORIGIN, [ "a", "b", "c", "d" ].map( digest => [ digest, BYTES.length ] ) );
	assert.ok( store.hasSpareRoom( BYTES.length ), "a store not yet listed is not refused" );
	await store.write( ORIGIN, "a", BYTES );
	await store.write( ORIGIN, "b", BYTES );
	assert.ok( store.hasSpareRoom( BYTES.length ), "the older release's entry gives its place" );
	await store.write( ORIGIN, "c", BYTES );
	assert.equal( store.hasSpareRoom( BYTES.length ), false );
	assert.equal( store.stats().evictions, 1 );
});

test("where the quota is hidden, the first refusal sets the budget, and only there", async t => {
	const HIDDEN = 2 ** 31, KNOWN = 2 ** 32, ROOM = 4;
	/*
	================
	stored

	The entries and evictions after one refused put and three more writes.
	================
	*/
	async function stored( quota ) {
		const s = storage( t, quota ), store = createPersistentAssets();
		for ( let i = 0; i < ROOM; i++ ) await store.write( ORIGIN, "old" + i, BYTES );
		s.hooks.refuse = true;
		for ( const digest of [ "a", "b", "c" ] ) await store.write( ORIGIN, digest, BYTES );
		const { evictions, writesStopped } = store.stats();
		return { rows: s.rows.size, evictions, writesStopped };
	}
	const hidden = await stored( HIDDEN );
	assert.equal( hidden.rows, ROOM - 1, "the store stays within what it held once room was made" );
	assert.equal( hidden.evictions, 4 );
	assert.equal( hidden.writesStopped, false );
	assert.equal( (await stored( KNOWN )).rows, ROOM + 2, "a browser that tells its quota keeps its budget" );
});

test("a hidden quota's refusal frees a little room, not a quarter of the game", async t => {
	const FILES = 40, FILE_BYTES = 8 << 20, HIDDEN = 2 ** 31;
	const s = storage( t, HIDDEN ), seed = createPersistentAssets();
	const digests = Array.from( { length: FILES }, ( _, i ) => "file" + i );
	for ( const digest of digests ) await seed.write( ORIGIN, digest, BYTES );
	// A new visit sizes the stored files by its manifest.
	const store = createPersistentAssets();
	store.addSizes( ORIGIN, digests.map( digest => [ digest, FILE_BYTES ] ) );
	s.hooks.refuse = true;
	await store.write( ORIGIN, "new", BYTES );
	assert.equal( store.stats().evictions, 2, "16 MiB in files of 8" );
	assert.equal( store.stats().writes, 1 );
	assert.equal( store.hasSpareRoom( FILE_BYTES ), false, "the whole-game pass ends here" );
});

test("a quota that cannot be read yet evicts nothing, and the next write reads it", async t => {
	const s = storage( t, 16 * 1024 ** 3 );
	const seed = createPersistentAssets();
	await seed.write( ORIGIN, "downloaded", BYTES );
	const estimate = navigator.storage.estimate;
	navigator.storage.estimate = async () => {
		throw Error( "no answer yet" );
	};
	// What is stored is over the least budget, the only one known so far.
	const store = createPersistentAssets();
	store.addSizes( ORIGIN, [ [ "downloaded", 600 * 1024 ** 2 ], [ "next", BYTES.length ] ] );
	await store.write( ORIGIN, "next", BYTES );
	assert.deepEqual( [ ...s.rows.keys() ], [ digestKey( "downloaded" ) ] );
	assert.ok( store.hasSpareRoom( BYTES.length ), "not refused for a budget nobody has read" );
	navigator.storage.estimate = estimate;
	await store.write( ORIGIN, "next", BYTES );
	assert.deepEqual( [ ...s.rows.keys() ], [ "downloaded", "next" ].map( digestKey ) );
	assert.equal( store.stats().evictions, 0 );
});

test("sizes admitted while the rebuild reads never count an entry twice", async t => {
	const s = storage( t );
	const seed = createPersistentAssets();
	for ( const digest of [ "a", "hd" ] ) await seed.write( ORIGIN, digest, BYTES );
	// Room for exactly three entries: a, hd and the new c fit without eviction.
	const store = createPersistentAssets( () => 3 * BYTES.length );
	store.addSizes( ORIGIN, [ [ "a", BYTES.length ] ] );
	// The HD index is admitted while the rebuild is reading hd's size.
	s.hooks.beforeMatch = url => {
		if ( url === digestKey( "hd" ) ) store.addSizes( ORIGIN, [ [ "hd", BYTES.length ] ] );
	};
	await store.write( ORIGIN, "c", BYTES );
	assert.equal( store.stats().evictions, 0, "the store holds 9 bytes, not 12" );
	assert.deepEqual( [ ...s.rows.keys() ].sort(), [ "a", "c", "hd" ].map( digestKey ) );
});
