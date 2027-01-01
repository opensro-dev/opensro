/*
===========================================================================

members.ts - one member of a large pack, read through its block

A pack over SMALL_PACK_BYTES is never read whole: a member is read in
its ranged block (blocks.ts), decoded, checked against the manifest's
length and SHA-256, and queued for the persistent store. Once the block
is asked for, its bytes arrive whether or not the request still wants
them (blocks.ts reads on the owner's lifetime). Checking and persisting
them is shared work too: a read cancelled as the player moved on used to
drop bytes it had already paid for, so the next visit downloaded them
again.

===========================================================================
*/

import { freeBytes } from "@/engine/foundation/binary/free-bytes";
import { assetFailure } from "@/engine/foundation/assets/asset-recovery";
import type { PackBytes, PackDescriptor, PackEntry } from "../internal/pack-contract";
import { decoded } from "./member-bytes";
import { packHeader } from "./pack-headers";
import { assertLive, type PacksState, sha, untilCancelled } from "./state";

/*
================
member

One verified member of a large pack; its store write is queued.
================
*/
export async function member(
	state: PacksState,
	base: string,
	descriptor: PackDescriptor,
	entry: PackEntry,
	signal: AbortSignal
) {
	const start = await untilCancelled( packHeader( state, base, descriptor ), signal );
	assertLive( state, signal );
	const bytes = await untilCancelled( sharedMember( state, base, descriptor, start, entry ), signal );
	assertLive( state, signal );
	return bytes;
}

/*
================
sharedMember

A large pack's member read once for every window of the origin (#4268).
Game windows share the persistent store but not their in-flight reads:
five windows teleporting together each missed the same new area and
each downloaded every block of it, the same 1 MiB block up to eleven
times on one connection. The block's cross-window lock admits one
window at a time; the first fetches the block and stores all of its
members before it lets go, so the next finds its member stored.

The lock is optional: a browser without navigator.locks reads as a
lone window did before. shared-blocks.ts owns the lock and the hold;
this owner supplies the block's fetch, store read and neighbour writes.
================
*/
function sharedMember( state: PacksState, base: string, descriptor: PackDescriptor, start: number, entry: PackEntry ) {
	const locks = state.locks();
	if ( !locks ) return fetchedMember( state, base, descriptor, start, entry );
	return state.shared.read( locks, state.blocks.blockName( base, descriptor, start, entry ), entry, {
		fetched: wanted => fetchedMember( state, base, descriptor, start, wanted ),
		stored: wanted => storedMember( state, base, wanted ),
		neighbours: served => storedNeighbours( state, base, descriptor, start, served )
	} );
}

/*
================
fetchedMember

A member read through its block, verified and queued for the store.
================
*/
async function fetchedMember(
	state: PacksState,
	base: string,
	descriptor: PackDescriptor,
	start: number,
	entry: PackEntry
) {
	const stored = await state.blocks.read( base, descriptor, start, entry );
	return persistedMember( state, base, entry, stored );
}

/*
================
storedMember

A member's verified bytes from the persistent store, or null.
================
*/
async function storedMember( state: PacksState, base: string, entry: PackEntry ) {
	const saved = await state.persistent.read( base, entry.sha256, entry.length, state.lifetime.signal );
	if ( !saved ) return null;
	if ( await sha( state, saved ) === entry.sha256 ) return saved;
	void state.persistent.remove( base, entry.sha256 );
	return null;
}

/*
================
storedNeighbours

The entry's own store write and every other member of its resident
block, verified and written, before the block's lock is released. The
bytes are already paid for. A member that fails its check is left out
(the window that demands it reads it again), never an error here.
================
*/
async function storedNeighbours(
	state: PacksState,
	base: string,
	descriptor: PackDescriptor,
	start: number,
	entry: PackEntry
) {
	const writes = [ state.stores.get( base + "/" + entry.sha256 ) ];
	for ( const neighbour of state.blocks.neighbours( base, descriptor, start, entry ) ) {
		if ( state.disposed ) break;
		writes.push( (await storedNeighbour( state, base, neighbour )).write );
	}
	await Promise.all( writes );
}

/*
================
storedNeighbour

One neighbour's store write: the one already in flight (a member this
hold served), none when the store holds it or cannot say, else a new
one after its check. The write is handed back in a record, never
awaited here: an async function returning it would wait for it.
================
*/
async function storedNeighbour(
	state: PacksState,
	base: string,
	neighbour: { entry: PackEntry; stored: PackBytes; }
): Promise<{ write: Promise<void> | undefined; }> {
	const writing = state.stores.get( base + "/" + neighbour.entry.sha256 );
	if ( writing ) return { write: writing };
	if ( await state.persistent.has( base, neighbour.entry.sha256, state.lifetime.signal ) !== false ) {
		return { write: undefined };
	}
	try {
		freeBytes( await persistedMember( state, base, neighbour.entry, neighbour.stored ) );
		return { write: state.stores.get( base + "/" + neighbour.entry.sha256 ) };
	} catch {
		return { write: undefined };
	}
}

/*
================
persistedMember

A large pack's member decoded, checked against the manifest's length
and SHA-256, and queued for the persistent store. stored is the caller's
own copy, freed once it is decoded.
================
*/
async function persistedMember( state: PacksState, base: string, entry: PackEntry, stored: PackBytes ) {
	const bytes = await decoded( state, entry, stored );
	if ( bytes !== stored ) freeBytes( stored );
	// A short or substituted body: wrong bytes, transient (#2337).
	if ( bytes.length !== entry.length ) throw assetFailure( "Asset length disagrees with manifest", true );
	if ( await sha( state, bytes ) !== entry.sha256 ) throw assetFailure( "Asset SHA-256 mismatch", true );
	if ( !state.disposed ) trackStore( state, base, entry, bytes );
	return bytes;
}

/*
================
trackStore

The member's store write, kept in stores until it settles, for the
block lock to wait on.
================
*/
function trackStore( state: PacksState, base: string, entry: PackEntry, bytes: PackBytes ) {
	const id = base + "/" + entry.sha256;
	const write: Promise<void> = state.persistent.enqueue( base, entry.sha256, bytes ).finally( () => {
		if ( state.stores.get( id ) === write ) state.stores.delete( id );
	} );
	state.stores.set( id, write );
}
