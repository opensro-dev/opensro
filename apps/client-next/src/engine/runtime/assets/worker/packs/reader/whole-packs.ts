/*
===========================================================================

whole-packs.ts - small packs read, checked and kept whole

A pack up to SMALL_PACK_BYTES is fetched (or read from the persistent
store) whole, checked against its SHA-256 and persisted whole. A few of
them stay in memory; one pushed out is reread from the persistent store,
not downloaded again. At most MAX_PACK_LOADS whole-pack reads run at
once.

===========================================================================
*/

import { assetFailure } from "@/engine/foundation/assets/asset-recovery";
import type { PackBytes, PackDescriptor, PackEntry } from "../internal/pack-contract";
import { decoded } from "./member-bytes";
import { type LoadedPack, notePackGone, type PacksState, sha, untilCancelled } from "./state";

// Packs up to this size are fetched and persisted whole; larger ones by member.
export const SMALL_PACK_BYTES = 4 << 20;
// Whole small packs kept in memory after their read: eight of them. A
// small pack is persisted whole when it is fetched (loadPack), so one
// pushed out is reread from the persistent store, not downloaded again.
const RESIDENT_PACK_BYTES = 32 << 20;
// Whole-pack reads in flight at once.
const MAX_PACK_LOADS = 4;
const HTTP_NOT_FOUND = 404;
const DISPOSED_MESSAGE = "Pack owner disposed";

/*
================
pack

A whole small pack: resident, in flight, or read now. Cancelling a member
does not cancel a shared pack fetch. A replacement request waits for that
capacity instead of permanently failing world entry; the pack it wants
may arrive, or start, meanwhile. The read starts in the same tick as the
last check, so concurrent callers share one.
================
*/
export async function pack( state: PacksState, base: string, descriptor: PackDescriptor ): Promise<LoadedPack> {
	const known = residentHit( state, descriptor.path ) ?? state.loading.get( descriptor.path );
	if ( known ) return known;
	while ( state.loading.size >= MAX_PACK_LOADS ) {
		await Promise.race( [ ...state.loading.values() ].map( work => work.catch( () => undefined ) ) );
		if ( state.disposed ) throw new Error( DISPOSED_MESSAGE );
		const ready = state.resident.get( descriptor.path ) ?? state.loading.get( descriptor.path );
		if ( ready ) return ready;
	}
	const operation = loadPack( state, base, descriptor );
	state.loading.set( descriptor.path, operation );
	try {
		return await operation;
	} finally {
		state.loading.delete( descriptor.path );
	}
}

/*
================
residentHit

A resident pack, made the most recently used.
================
*/
function residentHit( state: PacksState, path: string ) {
	const hit = state.resident.get( path );
	if ( !hit ) return undefined;
	state.resident.delete( path );
	state.resident.set( path, hit );
	return hit;
}

/*
================
loadPack

The pack's verified bytes, from the store or the network, parsed,
persisted when downloaded and kept resident.
================
*/
async function loadPack( state: PacksState, base: string, descriptor: PackDescriptor ): Promise<LoadedPack> {
	const stored = await storedPack( state, base, descriptor );
	const bytes = stored ?? await downloadedPack( state, base, descriptor );
	const loaded = { bytes, start: state.parser.header( bytes, descriptor ) };
	if ( state.disposed ) throw new Error( DISPOSED_MESSAGE );
	if ( !stored ) state.persistent.enqueue( base, descriptor.sha256, bytes );
	keepResident( state, descriptor.path, loaded );
	return loaded;
}

/*
================
storedPack

The pack's bytes from the persistent store when they still check, else
null (a stored copy that does not is removed).
================
*/
async function storedPack( state: PacksState, base: string, descriptor: PackDescriptor ) {
	const bytes = await state.persistent.read( base, descriptor.sha256, descriptor.bytes, state.lifetime.signal );
	if ( !bytes ) return null;
	if ( await sha( state, bytes ) === descriptor.sha256 ) return bytes;
	void state.persistent.remove( base, descriptor.sha256 );
	return null;
}

/*
================
downloadedPack

The pack downloaded and checked. Wrong bytes, not wrong content: the
persistent path evicts and refetches this same fact, so a network body
cut or re-framed in transit is transient for the bounded recovery
(#2337). A corrupt origin still ends visible when the recovery budget
runs out. A 404 is reported: a newer release replaced the pack.
================
*/
async function downloadedPack( state: PacksState, base: string, descriptor: PackDescriptor ) {
	let bytes: PackBytes;
	try {
		bytes = await state.download( base + descriptor.path, descriptor.bytes, state.lifetime.signal );
	} catch ( error ) {
		if ( error instanceof Error && "status" in error && Number( error.status ) === HTTP_NOT_FOUND ) {
			notePackGone( state, descriptor.path );
		}
		throw error;
	}
	if ( await sha( state, bytes ) !== descriptor.sha256 ) throw assetFailure( "Pack SHA-256 mismatch", true );
	return bytes;
}

/*
================
keepResident

The pack kept in memory, the oldest packs leaving to fit.
================
*/
function keepResident( state: PacksState, path: string, loaded: LoadedPack ) {
	while ( state.residentBytes + loaded.bytes.length > RESIDENT_PACK_BYTES && state.resident.size ) {
		const oldest = state.resident.keys().next().value!;
		state.residentBytes -= state.resident.get( oldest )!.bytes.length;
		state.resident.delete( oldest );
	}
	state.resident.set( path, loaded );
	state.residentBytes += loaded.bytes.length;
}

/*
================
residentMember

One member of a whole small pack, decoded.
================
*/
export async function residentMember(
	state: PacksState,
	base: string,
	descriptor: PackDescriptor,
	entry: PackEntry,
	signal: AbortSignal
) {
	const loaded = await untilCancelled( pack( state, base, descriptor ), signal );
	const start = loaded.start + entry.offset;
	return decoded( state, entry, loaded.bytes.slice( start, start + entry.span ) );
}
