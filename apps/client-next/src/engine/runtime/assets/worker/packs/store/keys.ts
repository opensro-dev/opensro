/*
===========================================================================

keys.ts - where a verified digest is stored: its key and its shard

The store is STORE_SHARDS caches, picked by the digest's first hex digit.
One cache cannot be listed past a size limit: Chrome refuses keys() with
"Operation too large" (kErrorQueryTooLarge) once its answer grows past
what one query may return, tens of thousands of entries. The single cache
of the v1 store reached that on players who explored (2026-11-25: Jangan
downloaded again on every refresh). Its reads still hit, but the inventory
rebuild failed before every write, so nothing new was stored and nothing
was evicted. A shard holds a sixteenth of the entries. A shard that still
cannot be listed is dropped and starts empty rather than freezing the
store (store/rebuild.ts).

===========================================================================
*/

// The store's caches: STORE_SHARDS of them, named STORE_PREFIX plus the hex
// digit their digests start with.
export const STORE_PREFIX = "sro-next-verified-v2-";
export const STORE_SHARDS = 16;
// Entries one shard may hold. Headless Chromium answered keys() for 17,000
// store keys and refused 18,000 ("Operation too large", measured
// 2026-11-25); 12,000 keeps a third in reserve, about 190,000 entries in all.
export const MAX_SHARD_ENTRIES = 12000;
// The path under the origin every stored digest is keyed at.
const VERIFIED_PATH = "/assets/.verified/";
// A digest and a shard's name are hexadecimal.
const HEX_RADIX = 16;

// The store's open caches, indexed by shard (shardOf).
export type Shards = readonly Cache[];

/*
================
storeKey
================
*/
export function storeKey( origin: string, digest: string ) {
	return origin + VERIFIED_PATH + digest;
}

/*
================
shardOf

The shard index of a stored key: its digest's first hex digit. A key
that does not end in a hex digest (none does) lands in shard 0.
================
*/
export function shardOf( url: string ) {
	const digit = parseInt( url.charAt( url.lastIndexOf( "/" ) + 1 ), HEX_RADIX );
	return Number.isNaN( digit ) ? 0 : digit % STORE_SHARDS;
}

/*
================
shardName

The cache name of shard n.
================
*/
export function shardName( n: number ) {
	return STORE_PREFIX + n.toString( HEX_RADIX );
}

/*
================
cacheFor

The shard that holds a stored key. The store always opens STORE_SHARDS
caches (store/open.ts), so every shardOf index names one.
================
*/
export function cacheFor( shards: Shards, url: string ): Cache {
	return shards[shardOf( url )]!;
}
