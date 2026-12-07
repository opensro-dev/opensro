/*
===========================================================================

legacy.ts - the v1 single cache, emptied by use until its time is over

The v1 cache still holds what its player paid for, and its reads work at
any size, so it is emptied by use instead of downloaded again: a read the
shards miss is answered from it, the bytes are queued for their shard,
and the v1 copy goes once the shard holds them. Nothing is ever added to
it and it is never listed. It is deleted LEGACY_KEEP_MS after its first
open by this store, or as soon as the origin refuses a write for quota,
so what only an older release named does not stay.

===========================================================================
*/

import { STORE_PREFIX } from "./keys";

const LEGACY_STORE = "sro-next-verified-v1";
// How long the legacy cache is kept for its entries to move, and the entry
// that records when that ends. The entry lives in the store's own metadata
// cache, not in the legacy cache: an older release still running beside
// this one writes to that cache under its own eviction and could evict a
// marker stored there, starting the 14 days again. The metadata cache is
// never listed, so nothing rebuilds or evicts it.
export const LEGACY_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const LEGACY_EXPIRY_KEY = "/assets/.verified/legacy-expiry", LEGACY_EXPIRY_HEADER = "x-sro-expires";
const META_STORE = STORE_PREFIX + "meta";

/*
================
openLegacy

The legacy cache, or null when there is none or its time is over (it is
then deleted in the background). The first open starts that time; the
deadline is the metadata cache's (META_STORE), never the legacy cache's
own entry, so an older release evicting entries beside it cannot start
the 14 days again.
================
*/
export async function openLegacy(): Promise<Cache | null> {
	if ( !await caches.has( LEGACY_STORE ) ) return null;
	const cache = await caches.open( LEGACY_STORE );
	const meta = await caches.open( META_STORE );
	const marker = await meta.match( LEGACY_EXPIRY_KEY ) ?? await adoptedMarker( cache, meta );
	if ( !marker ) {
		await meta.put( LEGACY_EXPIRY_KEY, expiryMarker( String( Date.now() + LEGACY_KEEP_MS ) ) );
		return cache;
	}
	if ( Date.now() < Number( marker.headers.get( LEGACY_EXPIRY_HEADER ) ) ) return cache;
	void deleteLegacy().catch( () => {} );
	return null;
}

/*
================
adoptedMarker

A deadline an earlier release stored in the legacy cache, adopted once,
unchanged: the upgrade must not restart it.
================
*/
async function adoptedMarker( cache: Cache, meta: Cache ) {
	const placed = await cache.match( LEGACY_EXPIRY_KEY );
	if ( !placed ) return undefined;
	const expires = placed.headers.get( LEGACY_EXPIRY_HEADER );
	if ( expires ) await meta.put( LEGACY_EXPIRY_KEY, expiryMarker( expires ) );
	return placed;
}

/*
================
expiryMarker
================
*/
function expiryMarker( expires: string ) {
	return new Response( null, { headers: { [LEGACY_EXPIRY_HEADER]: expires } } );
}

/*
================
deleteLegacy

The legacy cache, gone with everything it held.
================
*/
export function deleteLegacy() {
	return caches.delete( LEGACY_STORE );
}
