/*
===========================================================================

inventory.ts - every stored key, its size and its least-recently-used order

The inventory is rebuilt once per worker lifetime, before the first write
(store/rebuild.ts), and kept by every write, eviction, removal and miss
after it. Its Map order is the LRU order: a use moves a key to the end.

Startup entries - the packs and members of the startup groups every
session needs before the first frame - are never evicted; the rest leave
least recently used first. Which entries are startup entries comes from
the manifest the asset worker admitted (setStartup), never from what an
earlier release stored: a warm entry the manifest names is protected at
once, and one only an older release named becomes ordinary LRU data.

===========================================================================
*/

import { shardOf, STORE_SHARDS } from "./keys";

// Keys read before the inventory is rebuilt, kept so the rebuild counts
// them as recent use; the oldest goes past this many.
const MAX_TOUCHED = 65536;

/*
================
Inventory
================
*/
export type Inventory = {
	// Every stored key and its size in LRU order; null until rebuilt, and
	// again after a failure that may have left it wrong.
	entries: Map<string, number> | null;
	// The entries' bytes, and their count per shard (shardOf).
	total: number;
	shardEntries: number[];
	// Keys read before the rebuild, oldest first.
	touched: Set<string>;
	// Keys of the current manifest's startup packs and members (setStartup).
	startup: Set<string>;
	// Stored size of every key an admitted manifest names (addSizes).
	sizes: Map<string, number>;
};

/*
================
createInventory
================
*/
export function createInventory(): Inventory {
	return {
		entries: null,
		total: 0,
		shardEntries: emptyShardCounts(),
		touched: new Set(),
		startup: new Set(),
		sizes: new Map()
	};
}

/*
================
emptyShardCounts
================
*/
export function emptyShardCounts(): number[] {
	return new Array( STORE_SHARDS ).fill( 0 );
}

/*
================
forget

Drops a key from the inventory and its totals, if it is listed.
================
*/
export function forget( inventory: Inventory, url: string ) {
	const entries = inventory.entries;
	if ( !entries?.has( url ) ) return;
	inventory.total -= entries.get( url )!;
	entries.delete( url );
	inventory.shardEntries[shardOf( url )]!--;
}

/*
================
touch

A key used now: the most recent entry, or remembered for the rebuild.
================
*/
export function touch( inventory: Inventory, url: string ) {
	const entries = inventory.entries;
	if ( entries?.has( url ) ) {
		const size = entries.get( url )!;
		entries.delete( url );
		entries.set( url, size );
		return;
	}
	inventory.touched.delete( url );
	inventory.touched.add( url );
	if ( inventory.touched.size > MAX_TOUCHED ) inventory.touched.delete( inventory.touched.values().next().value! );
}

/*
================
admitEntry

A key just stored.
================
*/
export function admitEntry( inventory: Inventory, url: string, size: number ) {
	inventory.entries!.set( url, size );
	inventory.total += size;
	inventory.shardEntries[shardOf( url )]!++;
}

/*
================
dropEntry

An evicted key, by the size it was listed with.
================
*/
export function dropEntry( inventory: Inventory, url: string, size: number ) {
	inventory.total -= size;
	inventory.entries!.delete( url );
	inventory.shardEntries[shardOf( url )]!--;
}

/*
================
leastRecent

The least recently used entry that is not a startup entry, in one shard
when named.
================
*/
export function leastRecent( inventory: Inventory, shard?: number ): [string, number] | undefined {
	for ( const entry of inventory.entries!.entries() ) {
		if ( inventory.startup.has( entry[0] ) ) continue;
		if ( shard === undefined || shardOf( entry[0] ) === shard ) return entry;
	}
	return undefined;
}

/*
================
replayTouched

Reads served before the rebuild still count as recent use.
================
*/
export function replayTouched( inventory: Inventory, rebuilt: Map<string, number> ) {
	for ( const url of inventory.touched ) {
		const size = rebuilt.get( url );
		if ( size === undefined ) continue;
		rebuilt.delete( url );
		rebuilt.set( url, size );
	}
	inventory.touched.clear();
}

/*
================
countShards

The entries per shard of a rebuilt inventory.
================
*/
export function countShards( rebuilt: Map<string, number> ): number[] {
	const counts = emptyShardCounts();
	for ( const url of rebuilt.keys() ) counts[shardOf( url )]!++;
	return counts;
}
