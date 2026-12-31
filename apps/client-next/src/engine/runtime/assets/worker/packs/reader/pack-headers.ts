/*
===========================================================================

pack-headers.ts - where a large pack's member data starts

The manifest bounds a packed header by the remaining bytes after the
last member. Fetch that range once and check the real preamble and table.
Oversized estimates (including padded containers) use the preamble first.
Each pack's header is read once and shared; a failed read is
forgotten so the next request tries again.

===========================================================================
*/

import { assetFailure } from "@/engine/foundation/assets/asset-recovery";
import type { PackBytes, PackDescriptor } from "../internal/pack-contract";
import type { PacksState } from "./state";

// The pack preamble: the identity (index/index.ts PACK_MAGIC, MAGIC_BYTES long) and,
// at HEADER_LENGTH_OFFSET, the header's length as a little-endian u32.
const PREAMBLE_BYTES = 12;
const MAGIC_BYTES = 8;
const HEADER_LENGTH_OFFSET = 8;
// The longest header a pack may name.
const MAX_HEADER_BYTES = 16 << 20;
// Limit speculative reads for third-party packs with trailing padding.
const MAX_INITIAL_HEADER_BYTES = 512 << 10;

/*
================
packHeader

Where the pack's member data starts, read once per pack.
================
*/
export function packHeader( state: PacksState, base: string, descriptor: PackDescriptor ): Promise<number> {
	const known = state.headers.get( descriptor.path );
	if ( known ) return known;
	const header = readHeader( state, base, descriptor );
	state.headers.set( descriptor.path, header );
	void header.catch( () => {
		state.headers.delete( descriptor.path );
	} );
	return header;
}

/*
================
readHeader

For a tightly packed file the manifest predicts the exact header size.
The preamble remains authoritative. Never parse speculative payload bytes.
================
*/
async function readHeader( state: PacksState, base: string, descriptor: PackDescriptor ) {
	const url = base + descriptor.path;
	const total = descriptor.bytes, signal = state.lifetime.signal;
	const size = firstRangeSize( descriptor );
	const first = await state.download( url, size, signal, { start: 0, end: size - 1, total } );
	const prefix = first.subarray( 0, PREAMBLE_BYTES );
	const end = PREAMBLE_BYTES + headerLength( state, prefix, descriptor );
	const bytes = end <= first.length ?
		first.subarray( 0, end ) :
		await state.download( url, end, signal, { start: 0, end: end - 1, total } );
	return parsedHeader( state, bytes, descriptor );
}

/*
================
firstRangeSize

Offsets are relative to the data area. Members may be compressed or unordered.
================
*/
function firstRangeSize( descriptor: PackDescriptor ): number {
	let end = 0;
	for ( const entry of descriptor.entries ) end = Math.max( end, entry.offset + entry.span );
	const estimate = descriptor.bytes - end;
	return estimate > PREAMBLE_BYTES && estimate <= MAX_INITIAL_HEADER_BYTES ? estimate : PREAMBLE_BYTES;
}

/*
================
headerLength

The header length a preamble names. The prefix is unverified network
bytes: a garbled identity or length is a cut or substituted body, not
content (#2337).
================
*/
function headerLength( state: PacksState, prefix: PackBytes, descriptor: PackDescriptor ) {
	const identity = new TextDecoder().decode( prefix.subarray( 0, MAGIC_BYTES ) );
	if ( prefix.length !== PREAMBLE_BYTES || identity !== state.packMagic ) {
		throw assetFailure( "Invalid pack identity", true );
	}
	const length = new DataView( prefix.buffer, prefix.byteOffset, PREAMBLE_BYTES ).getUint32(
		HEADER_LENGTH_OFFSET,
		true
	);
	if ( length > MAX_HEADER_BYTES || length + PREAMBLE_BYTES > descriptor.bytes ) {
		throw assetFailure( "Invalid pack header length", true );
	}
	return length;
}

/*
================
parsedHeader

The header bytes are the same unverified ranged read as the preamble: a
garbled identity, truncation or unparsable table is a cut or substituted
body, not content (#2337). The whole-pack header parse (whole-packs.ts)
runs on SHA-verified bytes and stays permanent.
================
*/
function parsedHeader( state: PacksState, bytes: PackBytes, descriptor: PackDescriptor ) {
	try {
		return state.parser.header( bytes, descriptor, true );
	} catch ( error ) {
		throw assetFailure( error instanceof Error ? error.message : String( error ), true );
	}
}
