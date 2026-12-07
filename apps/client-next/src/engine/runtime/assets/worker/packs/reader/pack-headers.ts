/*
===========================================================================

pack-headers.ts - where a large pack's member data starts

A large pack is read by range, so its header is read first: a 12-byte
preamble (the pack identity and the header length), then the header
itself. Each pack's header is read once and shared; a failed read is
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

The preamble, then the header it measures, both ranged reads.
================
*/
async function readHeader( state: PacksState, base: string, descriptor: PackDescriptor ) {
	const url = base + descriptor.path;
	const prefix = await state.download( url, PREAMBLE_BYTES, state.lifetime.signal, {
		start: 0,
		end: PREAMBLE_BYTES - 1,
		total: descriptor.bytes
	} );
	const length = headerLength( state, prefix, descriptor );
	const bytes = await state.download( url, length + PREAMBLE_BYTES, state.lifetime.signal, {
		start: 0,
		end: length + PREAMBLE_BYTES - 1,
		total: descriptor.bytes
	} );
	return parsedHeader( state, bytes, descriptor );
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
