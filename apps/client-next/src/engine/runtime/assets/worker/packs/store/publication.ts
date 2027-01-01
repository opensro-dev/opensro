/*
===========================================================================

publication.ts - verified bytes written to the store, bounded and in order

Writes and removals run one at a time on the state's tail, so a late
delete cannot erase its verified replacement. A write evicts least
recently used entries to fit the budget and its shard's listable size,
and is skipped, never stored over budget, when only startup entries are
left to evict.

A put the origin refuses for quota with nothing left to evict means the
quota itself cannot hold a pack (a private window, a full device): every
later put would be refused too, and a browser may keep each refused body
in memory, so the store stops writing for the session (writesStopped).

===========================================================================
*/

import { freeBytes } from "@/engine/foundation/binary/free-bytes";
import { admit, MAX_CACHE_OPERATIONS } from "./admission";
import { refreshBudget } from "./budget";
import { isQuotaRefusal } from "./failures";
import { admitEntry, dropEntry, forget, leastRecent, touch } from "./inventory";
import { cacheFor, MAX_SHARD_ENTRIES, type Shards, shardOf, storeKey } from "./keys";
import { deleteLegacy } from "./legacy";
import { openStore } from "./open";
import { rebuildInventory } from "./rebuild";
import { noteFailure, type StoreState } from "./state";

type Bytes = Uint8Array<ArrayBuffer>;

// Bounds on verified bytes waiting for publication (enqueue): copies held in
// memory, so a burst beyond them skips persistence rather than growing. The
// bytes are the bound that matters; the count stands above one city's ground
// (admission.ts MAX_CACHE_WAITERS), whose small files must all be kept.
const MAX_PENDING_WRITES = 1024;
const MAX_QUEUED_BYTES = 32 << 20;
// A put refused for quota evicts this fraction of the inventory (at least
// one entry) before it is tried once more.
const QUOTA_EVICTION_DIVISOR = 4;
// Where the quota is hidden this much is enough: each visit meets the limit
// anew, and a quarter would be fetched again on every one.
const HIDDEN_QUOTA_EVICTION_BYTES = 16 << 20;
const STORED_CONTENT_TYPE = "application/octet-stream";

/*
================
enqueue

Queues verified bytes for the store. The promise settles (never
rejects) once the write has been tried or skipped: the admission
path ignores it, while a pack block shared across windows waits on
it so the next window finds the bytes stored (packs.ts sharedMember).
The bytes are copied before the caller transfers or detaches its
buffer. Never wait for disk on the admission path; excess demand skips
optional persistence, not rendering.
================
*/
export function enqueue( state: StoreState, origin: string, digest: string, bytes: Bytes ): Promise<void> {
	const id = storeKey( origin, digest );
	const queued = state.pending.get( id );
	if ( queued ) return queued;
	const full = state.pending.size >= MAX_PENDING_WRITES || state.queuedBytes + bytes.length > MAX_QUEUED_BYTES;
	if ( state.admission.stalled > 0 || full ) {
		state.counters.skipped++;
		return Promise.resolve();
	}
	const owned = bytes.slice();
	state.queuedBytes += owned.length;
	const length = owned.length;
	const operation = write( state, origin, digest, owned ).finally( () => {
		state.queuedBytes -= length;
		freeBytes( owned );
		state.pending.delete( id );
	} );
	state.pending.set( id, operation );
	return operation;
}

/*
================
write

A write on the serial tail; it settles, never rejects, once tried.
================
*/
export function write( state: StoreState, origin: string, digest: string, bytes: Bytes ) {
	const operation = state.tail.then( () => publish( state, origin, digest, bytes ) );
	state.tail = operation.catch( error => {
		noteFailure( state, "write", error );
	} );
	return state.tail;
}

/*
================
remove

Serialize invalidation before publication so a late delete cannot erase its
verified replacement. Foreground callers do not wait for this queue.
================
*/
export function remove( state: StoreState, origin: string, digest: string ) {
	const url = storeKey( origin, digest );
	if ( state.admission.stalled > 0 ) return Promise.resolve();
	const removing = state.removals.get( url );
	if ( removing ) return removing;
	if ( state.removals.size >= MAX_CACHE_OPERATIONS ) return Promise.resolve();
	const operation = state.tail.then( () => removeEntry( state, url ) ).finally( () => state.removals.delete( url ) );
	state.removals.set( url, operation );
	state.tail = operation;
	return operation;
}

/*
================
removeEntry

A key deleted from its shard and the legacy cache. A timed-out delete may
still commit before admission resumes, so a failure drops the inventory.
================
*/
async function removeEntry( state: StoreState, url: string ) {
	try {
		const shards = await openStore( state );
		if ( !shards ) return;
		await admit( state.admission, () => cacheFor( shards, url ).delete( url ) );
		forget( state.inventory, url );
		state.inventory.touched.delete( url );
		const older = state.legacy;
		if ( older ) await admit( state.admission, () => older.delete( url ) );
	} catch ( error ) {
		noteFailure( state, "remove", error );
		state.inventory.entries = null;
	}
}

/*
================
publish

One write, from the tail. A failure drops the inventory, rebuilt before
the next write.
================
*/
async function publish( state: StoreState, origin: string, digest: string, bytes: Bytes ) {
	if ( state.writesStopped ) {
		state.counters.skipped++;
		return;
	}
	const shards = await openStore( state );
	if ( !shards ) return;
	try {
		await publishInto( state, shards, storeKey( origin, digest ), bytes );
	} catch ( error ) {
		noteFailure( state, "write", error );
		state.inventory.entries = null;
	}
}

/*
================
publishInto

The write against an inventory: a stored key is only used again; a new
one is given room, put and listed.
================
*/
async function publishInto( state: StoreState, shards: Shards, target: string, bytes: Bytes ) {
	await refreshBudget( state );
	if ( bytes.length > state.budget ) return;
	state.inventory.entries ??= await rebuildInventory( state, shards );
	if ( state.inventory.entries.has( target ) ) {
		touch( state.inventory, target );
		await dropLegacyEntry( state, target );
		return;
	}
	if ( !await makeRoom( state, shards, target, bytes.length ) ) {
		state.counters.skipped++;
		return;
	}
	if ( !await putEntry( state, shards, target, bytes ) ) return;
	admitEntry( state.inventory, target, bytes.length );
	state.counters.writes++;
	await dropLegacyEntry( state, target );
}

/*
================
makeRoom

Evicts for the budget, then for the target's shard: a shard past
MAX_SHARD_ENTRIES could no longer be listed. False when only startup
entries are left and the write still does not fit: the write is optional,
the budget is not. False too while the budget is not read yet and the write
does not fit the least one: that is no reason to evict.
================
*/
async function makeRoom( state: StoreState, shards: Shards, target: string, length: number ) {
	const inventory = state.inventory;
	if ( !state.budgetRead && inventory.total + length > state.budget ) return false;
	while ( inventory.total + length > state.budget && await evict( state, shards ) ) {}
	const shard = shardOf( target );
	while ( inventory.shardEntries[shard]! >= MAX_SHARD_ENTRIES && await evict( state, shards, shard ) ) {}
	return inventory.shardEntries[shard]! < MAX_SHARD_ENTRIES && inventory.total + length <= state.budget;
}

/*
================
evict

The least recently used entry that is not a startup entry (in one shard
when named) deleted; false when there is none.
================
*/
async function evict( state: StoreState, shards: Shards, shard?: number ) {
	const victim = leastRecent( state.inventory, shard );
	if ( !victim ) return false;
	const [url, size] = victim;
	await admit( state.admission, () => cacheFor( shards, url ).delete( url ) );
	dropEntry( state.inventory, url, size );
	state.counters.evictions++;
	return true;
}

/*
================
putEntry

The bytes put in their shard, once more after a quota refusal frees
space. False when the quota cannot hold them at all.
================
*/
async function putEntry( state: StoreState, shards: Shards, target: string, bytes: Bytes ) {
	const put = () => cacheFor( shards, target ).put( target, storedResponse( bytes ) );
	try {
		await admit( state.admission, put );
		return true;
	} catch ( error ) {
		if ( !isQuotaRefusal( error ) ) throw error;
	}
	if ( !await freeQuota( state, shards ) ) {
		state.writesStopped = true;
		state.counters.skipped++;
		return false;
	}
	await admit( state.admission, put );
	return true;
}

/*
================
storedResponse
================
*/
function storedResponse( bytes: Bytes ) {
	return new Response( bytes, {
		headers: { "content-length": String( bytes.length ), "content-type": STORED_CONTENT_TYPE }
	} );
}

/*
================
learnCeiling

Where the browser hides its quota, a refusal is the only word on it: what
the store holds once room is made is its budget from there on. Without it
the store would fill up and evict again and again.
================
*/
function learnCeiling( state: StoreState ) {
	if ( !state.quotaHidden ) return;
	state.ceiling = state.inventory.total;
	state.budget = Math.min( state.budget, state.ceiling );
}

/*
================
freeQuota

Space after a quota refusal. The legacy cache goes before any current
entry; the browser may free its space late, and a later refusal then
evicts. False when nothing could be freed.
================
*/
async function freeQuota( state: StoreState, shards: Shards ) {
	if ( state.legacy ) {
		state.legacy = null;
		await admit( state.admission, deleteLegacy );
		return true;
	}
	const inventory = state.inventory, held = inventory.total;
	const count = Math.max( 1, Math.ceil( inventory.entries!.size / QUOTA_EVICTION_DIVISOR ) );
	const enough = state.quotaHidden ? HIDDEN_QUOTA_EVICTION_BYTES : Infinity;
	let evicted = 0;
	while ( evicted < count && held - inventory.total < enough && await evict( state, shards ) ) evicted++;
	learnCeiling( state );
	return evicted > 0;
}

/*
================
dropLegacyEntry

Removes a key's legacy copy now that its shard holds it. A failure only
leaves the copy for the legacy cache's own end.
================
*/
async function dropLegacyEntry( state: StoreState, url: string ) {
	const older = state.legacy;
	if ( !older ) return;
	try {
		await admit( state.admission, () => older.delete( url ) );
	} catch ( error ) {
		noteFailure( state, "remove", error );
	}
}
