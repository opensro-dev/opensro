/*
===========================================================================

rebuild.ts - the inventory read back from Cache Storage

The inventory (every stored key and its size) is rebuilt once per worker
lifetime, before the first write. Writes wait behind it, and enqueue
skips whatever arrives while they wait, so the rebuild must be quick: the
admitted manifests already give the size of every digest they name
(addSizes), and only entries no admitted manifest names - an older
release's - have their stored size read. Those can never serve this
release, so they are the first evicted.

===========================================================================
*/

import { admit, MAX_CACHE_OPERATIONS, release } from "./admission";
import { isTimeout } from "./failures";
import { countShards, replayTouched } from "./inventory";
import { cacheFor, shardName, type Shards } from "./keys";
import type { StoreState } from "./state";

// The inventory scan's keys() walks every stored entry, thousands for a player
// who has explored: background bookkeeping, so it may take this long before
// its timeout suspends the store and foreground reads start missing.
const CACHE_SCAN_MS = 30000;

/*
================
rebuildInventory

The inventory from Cache Storage, with its total and shard counts set:
one keys() walk per shard, sizes from the admitted manifests (addSizes).
Only keys no manifest names have their size header read,
MAX_CACHE_OPERATIONS at a time; one read per entry used to hold every
write for minutes on a store of tens of thousands. Unnamed keys lead the
LRU order, so eviction takes them first.
================
*/
export async function rebuildInventory( state: StoreState, shards: Shards ) {
	const { unnamed, named } = classify( state, await listedKeys( state, shards ) );
	const rebuilt = new Map<string, number>();
	let sum = 0;
	for ( let i = 0; i < unnamed.length; i += MAX_CACHE_OPERATIONS ) {
		sum += await readSizes( state, shards, unnamed.slice( i, i + MAX_CACHE_OPERATIONS ), rebuilt );
	}
	for ( const [url, size] of named ) {
		sum += size;
		rebuilt.set( url, size );
	}
	replayTouched( state.inventory, rebuilt );
	state.inventory.total = sum;
	state.inventory.shardEntries = countShards( rebuilt );
	return rebuilt;
}

/*
================
listedKeys

Every shard's keys, in shard order.
================
*/
async function listedKeys( state: StoreState, shards: Shards ) {
	const requests: Request[] = [];
	for ( let n = 0; n < shards.length; n++ ) requests.push( ...await shardKeys( state, shards, n ) );
	return requests;
}

/*
================
shardKeys

One shard's keys. A shard whose keys() is refused for anything but the
deadline (Chrome's "Operation too large") cannot be listed, so it cannot
be evicted either: it is deleted, the store reopens on the next write and
that shard starts empty. The write in hand is skipped.
================
*/
async function shardKeys( state: StoreState, shards: Shards, n: number ) {
	try {
		return await admit( state.admission, () => shards[n]!.keys(), { deadlineMs: CACHE_SCAN_MS } );
	} catch ( error ) {
		if ( isTimeout( error ) ) throw error;
		await admit( state.admission, () => caches.delete( shardName( n ) ) );
		state.counters.resets++;
		state.opened = null;
		throw error;
	}
}

/*
================
classify

Each listed key once, sized by the admitted manifests or not. A key lives
in one shard; it is listed once even if a backend answers every shard
from one store. Every key is classified before the first await: the HD
index may add sizes during the scan, and a key it names then must not be
counted both as read and as named.
================
*/
function classify( state: StoreState, requests: Request[] ) {
	const listed = new Set<string>();
	const unnamed: Request[] = [], named: [string, number][] = [];
	for ( const request of requests ) {
		if ( listed.has( request.url ) ) continue;
		listed.add( request.url );
		const size = state.inventory.sizes.get( request.url );
		if ( size === undefined ) unnamed.push( request );
		else named.push( [ request.url, size ] );
	}
	return { unnamed, named };
}

/*
================
readSizes

The stored sizes of a batch of unnamed keys, added to rebuilt; their sum.
Only the size header is read: dispose cancels the body at settlement,
before the slot frees (store/admission.ts).
================
*/
async function readSizes( state: StoreState, shards: Shards, batch: Request[], rebuilt: Map<string, number> ) {
	const dispose = ( response: Response | undefined ) => release( state.admission, response );
	const responses = await Promise.all(
		batch.map( request =>
			admit( state.admission, () => cacheFor( shards, request.url ).match( request ), { dispose } )
		)
	);
	let sum = 0;
	for ( let n = 0; n < batch.length; n++ ) {
		const size = Number( responses[n]?.headers.get( "content-length" ) ) || 0;
		sum += size;
		rebuilt.set( batch[n]!.url, size );
	}
	return sum;
}
