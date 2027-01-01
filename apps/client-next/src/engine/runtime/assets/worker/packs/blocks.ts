/*
===========================================================================

blocks.ts - ranged reads of a large pack's member blocks

A large pack is read by block: adjacent members grouped into reads of up
to the block budget, each fetched once per window while in flight and kept in a small
LRU of resident blocks. The block's name and its other members are given
to the pack reader (packs.ts) so one window fetches a block for every
window of the origin and stores all its members (#4268).

A block is found by where an entry's stored bytes sit in the pack, not by
the entry's path. An alias (index/index.ts) is its member's entry under
its own path: the same pack, offset and span. The plan was keyed by path
and held the members only, so every alias read through a block was
refused as "Invalid pack block range" (#5038's aliases; found when the
monster portrait step could not load movoi.material-1.glb, an alias of
another monster's variant, on 2026-12-02).

===========================================================================
*/

import { freeBytes } from "@/engine/foundation/binary/free-bytes";
import type { PackDescriptor, PackEntry, PackDownload } from "./internal/pack-contract";
import { assetFailure } from "@/engine/foundation/assets/asset-recovery";
// Transport pages have no asset names or scene lists. The admitted manifest
// supplies the identity and bounds; consumers still verify each member digest.
// Owner: one pack reader. Inputs: origin, pack digest, byte offset and length.
// Invalidation: LRU pressure, failed download, disposal. Rebuilt on next demand.
// Only demanded, verified members enter persistent storage in the pack reader.

// The ranges kept in memory after their read. A block only serves the
// members beside the one that fetched it, and every demanded member is
// verified into the persistent store, so a phone pays for this cache in RAM
// it does not have. Keep the resident byte caps independent of read size.
const BLOCK_CACHE_BYTES = 16 << 20;
const ROOMY_DEVICE_GIB = 4;
const ROOMY_BLOCK_CACHE_BYTES = 64 << 20;
// How long the blocks stay resident after the last read. The budget pays
// for a world entry or a teleport, whose reads come in waves a few
// seconds apart; once reading stops, every demanded member is in the
// persistent store and the resident blocks only hold RAM: 64 MiB of the
// asset worker in the party bench at Jangan cave B3, after 120 s idle.
const BLOCK_IDLE_MS = 15_000;
// Smaller reads on the constrained budget (including Safari, where
// deviceMemory is absent) avoid downloading unrelated neighbours during
// startup. Keep large sequential reads on roomy devices. Any single
// member larger than the target still gets one exact read.
const COMPACT_BLOCK_BYTES = 256 << 10;
const ROOMY_BLOCK_BYTES = 1 << 20;
// Ranged reads in flight at once, per window.
const READS_IN_FLIGHT = 4;
// The pack's fixed header: its data cannot start before it ends.
const PACK_HEADER_BYTES = 12;
// The cross-window lock that names a block (#4268).
const BLOCK_LOCK_PREFIX = "sro-pack-block:";

type Bytes = Uint8Array<ArrayBuffer>;
// One ranged read: the members whose stored bytes lie in [start, end).
type Group = { start: number; end: number; members: PackEntry[]; };

/*
================
storedRange

Where an entry's stored bytes sit in its pack's data. An alias shares it
with its member.
================
*/
function storedRange( entry: PackEntry ) {
	return entry.offset + "+" + entry.span;
}

/*
================
planBlocks

The pack's members grouped into blocks, by stored range. Member
boundaries are kept: a large model is one exact read, while hundreds of
adjacent small textures become a handful of bounded reads.
================
*/
function planBlocks( pack: PackDescriptor, blockBytes: number ) {
	const table = new Map<string, Group>();
	let group: Group | undefined;
	for ( const entry of [ ...pack.entries ].sort( ( a, b ) => a.offset - b.offset ) ) {
		if ( !group || entry.offset + entry.span - group.start > blockBytes ) {
			group = { start: entry.offset, end: entry.offset + entry.span, members: [] };
		} else group.end = entry.offset + entry.span;
		group.members.push( entry );
		table.set( storedRange( entry ), group );
	}
	return table;
}

/*
================
blockKey
================
*/
function blockKey( base: string, pack: PackDescriptor, start: number, end: number ) {
	return base + "/" + pack.sha256 + "/" + start + "/" + end;
}

/*
================
blockCacheBytes

The resident block budget for this device (ROOMY_DEVICE_GIB).
================
*/
function blockCacheBytes() {
	const memory = (globalThis.navigator as { deviceMemory?: number; } | undefined)?.deviceMemory;
	return memory !== undefined && memory >= ROOMY_DEVICE_GIB ? ROOMY_BLOCK_CACHE_BYTES : BLOCK_CACHE_BYTES;
}

/*
================
createPackBlocks

One pack reader's blocks: the plans of the packs it has read from, the
resident blocks and the reads in flight.
================
*/
export function createPackBlocks( download: PackDownload, signal: AbortSignal ) {
	const cache = new Map<string, Bytes>(), pending = new Map<string, Promise<Bytes>>();
	const plans = new Map<string, Map<string, Group>>();
	const budget = blockCacheBytes();
	const blockBytes = budget === BLOCK_CACHE_BYTES ? COMPACT_BLOCK_BYTES : ROOMY_BLOCK_BYTES;
	let resident = 0, disposed = false, rangeBytes = 0, demandedBytes = 0;
	let idleTimer: ReturnType<typeof setTimeout> | undefined;
	const demanded = new Set<string>();
	function alive() {
		if ( disposed || signal.aborted ) throw Error( "Pack block owner disposed" );
	}
	/*
	================
	groupOf

	The block an entry is read in, checked against the pack's bounds.
	================
	*/
	function groupOf( pack: PackDescriptor, dataStart: number, entry: PackEntry ) {
		const table = plans.get( pack.sha256 ) ?? planBlocks( pack, blockBytes );
		plans.set( pack.sha256, table );
		const group = table.get( storedRange( entry ) );
		if ( !group || dataStart < PACK_HEADER_BYTES || dataStart + group.end > pack.bytes ) {
			throw Error( "Invalid pack block range" );
		}
		return group;
	}
	/*
	================
	residentBlock

	A block still in memory, moved to the young end of the LRU.
	================
	*/
	function residentBlock( key: string ) {
		const bytes = cache.get( key );
		if ( !bytes ) return undefined;
		cache.delete( key );
		cache.set( key, bytes );
		return bytes;
	}
	/*
	================
	keepBlock

	Makes a read block resident, letting the oldest go past the budget.
	================
	*/
	function keepBlock( key: string, bytes: Bytes ) {
		while ( resident + bytes.length > budget && cache.size ) {
			const oldest = cache.keys().next().value!, spent = cache.get( oldest )!;
			resident -= spent.length;
			cache.delete( oldest );
			// A member read the block already answered still copies its
			// part in this turn's microtasks.
			setTimeout( () => freeBytes( spent ) );
		}
		cache.set( key, bytes );
		resident += bytes.length;
	}
	/*
	================
	releaseIdle

	Lets every resident block go once no read has come for BLOCK_IDLE_MS,
	with the plans: the next wave draws its packs' plans again. A read
	still in flight keeps them: its wave is not over.
	================
	*/
	function releaseIdle() {
		idleTimer = undefined;
		if ( disposed ) return;
		if ( pending.size ) {
			armIdleRelease();
			return;
		}
		for ( const bytes of cache.values() ) freeBytes( bytes );
		cache.clear();
		resident = 0;
		plans.clear();
	}
	/*
	================
	armIdleRelease

	Restarts the idle countdown: called on every block read.
	================
	*/
	function armIdleRelease() {
		clearTimeout( idleTimer );
		idleTimer = setTimeout( releaseIdle, BLOCK_IDLE_MS );
	}
	/*
	================
	fetchBlock
	================
	*/
	async function fetchBlock( key: string, url: string, start: number, end: number, total: number ) {
		const bytes = await download( url, end - start + 1, signal, { start, end, total } );
		alive();
		// A stream that ends cleanly short of its claimed range was cut
		// or re-framed in transit: transient, not content (#2337).
		if ( bytes.length !== end - start + 1 ) throw assetFailure( "Truncated pack block", true );
		rangeBytes += bytes.length;
		keepBlock( key, bytes );
		return bytes;
	}
	/*
	================
	block

	The bytes [start, end] of a pack: resident, already in flight, or read
	now, once a slot among the reads in flight is free.
	================
	*/
	async function block( base: string, pack: PackDescriptor, start: number, end: number ) {
		alive();
		armIdleRelease();
		const key = blockKey( base, pack, start, end );
		let ready = residentBlock( key ) ?? pending.get( key );
		while ( !ready && pending.size >= READS_IN_FLIGHT ) {
			await Promise.race( [ ...pending.values() ].map( work => work.catch( () => undefined ) ) );
			alive();
			ready = residentBlock( key ) ?? pending.get( key );
		}
		if ( ready ) return ready;
		const operation = fetchBlock( key, base + pack.path, start, end, pack.bytes );
		pending.set( key, operation );
		try {
			return await operation;
		} finally {
			pending.delete( key );
		}
	}
	return {
		stats: () => ({ rangeBytes, demandedBytes }),
		/*
		================
		blockName

		The name of the block an entry is read in, the same in every
		window of the origin: the cross-window lock that lets one window
		fetch a block while the others wait for the store (#4268).
		================
		*/
		blockName( base: string, pack: PackDescriptor, dataStart: number, entry: PackEntry ) {
			const group = groupOf( pack, dataStart, entry );
			return BLOCK_LOCK_PREFIX + blockKey( base, pack, dataStart + group.start, dataStart + group.end - 1 );
		},
		/*
		================
		neighbours

		The other members of an entry's block, sliced from this window's
		resident copy: bytes already paid for that the persistent store
		may still lack. Empty once the block has left memory - never a
		fetch. The member an alias is served from is the entry's own
		bytes, not a neighbour.
		================
		*/
		neighbours( base: string, pack: PackDescriptor, dataStart: number, entry: PackEntry ) {
			const group = groupOf( pack, dataStart, entry );
			const bytes = cache.get( blockKey( base, pack, dataStart + group.start, dataStart + group.end - 1 ) );
			if ( !bytes ) return [];
			const own = storedRange( entry );
			return group.members.filter( member => storedRange( member ) !== own && member.length > 0 ).map(
				member => ({
					entry: member,
					stored: bytes.slice( member.offset - group.start, member.offset - group.start + member.span )
				})
			);
		},
		async read( base: string, pack: PackDescriptor, dataStart: number, entry: PackEntry ) {
			alive();
			const group = groupOf( pack, dataStart, entry );
			if ( entry.length === 0 ) return new Uint8Array( 0 );
			const bytes = await block( base, pack, dataStart + group.start, dataStart + group.end - 1 );
			// Demanded bytes are the pack's: an alias and its member are one range.
			const key = pack.sha256 + "/" + storedRange( entry );
			if ( !demanded.has( key ) ) {
				demanded.add( key );
				demandedBytes += entry.span;
			}
			// The stored bytes; the pack reader decodes a compressed member.
			return bytes.slice( entry.offset - group.start, entry.offset - group.start + entry.span );
		},
		dispose() {
			disposed = true;
			clearTimeout( idleTimer );
			idleTimer = undefined;
			cache.clear();
			plans.clear();
			demanded.clear();
			resident = 0;
		}
	};
}
