/*
===========================================================================

member-bytes.ts - a member's stored bytes turned into the bytes it names

A pack stores a member raw or gzip-compressed (SROPACK2, native
DecompressionStream). Decoding counts the stored and decoded bytes for
the reader's stats; the caller still checks length and SHA-256.

===========================================================================
*/

import { assetFailure } from "@/engine/foundation/assets/asset-recovery";
import { gunzipBytes } from "@/engine/foundation/assets/read-bytes";
import type { PackBytes, PackEntry } from "../internal/pack-contract";
import type { PacksState } from "./state";

/*
================
decoded

A member's bytes as the manifest names them: the stored bytes of a raw
member, or the gzip decoding of a compressed one.
================
*/
export async function decoded( state: PacksState, entry: PackEntry, stored: PackBytes ): Promise<PackBytes> {
	if ( !entry.stored ) return stored;
	state.counters.storedBytes += stored.length;
	state.counters.decodedBytes += entry.length;
	let bytes: PackBytes;
	try {
		bytes = await gunzipBytes( stored, entry.length, entry.length );
	} catch ( error ) {
		// The stored bytes are unverified until the caller's digest
		// check, which this refusal pre-empts: a gzip that will not
		// inflate is a cut or substituted body, not content (#2337).
		throw assetFailure( String( error ), true );
	}
	if ( bytes.length !== entry.length ) throw assetFailure( "Stored member decodes to the wrong length", true );
	return bytes;
}
