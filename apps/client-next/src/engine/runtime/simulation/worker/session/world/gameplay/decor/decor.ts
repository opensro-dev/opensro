/*
===========================================================================

decor.ts - the roster of the characters' decorations (port-only 0x3FDD, not native)

Under SRO_DECOR_URL the server pushes what the online characters wear
(contracts/decor.ts). Nothing arrives with the setting empty.

Body, little-endian: u16 length and the address of the book of sheets, u16
count, then count x { u8 length, name; u16 length, the decoration as JSON }.

===========================================================================
*/
import type { DecorRoster } from "@/engine/contracts/decor";
import type { WireFrame } from "@/engine/contracts/network";
import { viewOf } from "@/engine/foundation/binary/byte-view";
import { readCharacterDecor } from "@/engine/foundation/decor/decor-book";

export const OP_DECOR = 0x3fdd;
const SHORT_BYTES = 2;
const MAX_WORN = 1024;

/*
================
decodeDecor

A malformed roster is a protocol error, never a partial list. A decoration the
client cannot read is only not worn.
================
*/
export function decodeDecor( payload: Uint8Array ): DecorRoster {
	const view = viewOf( payload ), utf8 = new TextDecoder();
	let offset = 0;

	/*
	================
	take

	The start of the next bytes, or the error for a short frame.
	================
	*/
	function take( bytes: number ): number {
		const at = offset;
		offset += bytes;
		if ( offset > payload.length ) throw new Error( "Invalid decor roster" );
		return at;
	}
	const short = () => view.getUint16( take( SHORT_BYTES ), true );
	const text = ( length: number ) => {
		const at = take( length );
		return utf8.decode( payload.subarray( at, at + length ) );
	};
	const book = text( short() ), count = short();
	if ( count > MAX_WORN ) throw new Error( "Invalid decor count" );
	const worn = Array.from( { length: count }, () => {
		const name = text( payload[take( 1 )]! );
		return readCharacterDecor( name, text( short() ) );
	} );
	if ( offset !== payload.length ) throw new Error( "Invalid decor roster" );
	return { book, worn };
}

/*
================
createDecor
================
*/
export function createDecor() {
	let roster: DecorRoster | undefined;
	return {
		/*
		================
		receive

		Takes a roster in place of the last one; false for any other opcode.
		================
		*/
		receive( frame: WireFrame ): boolean {
			if ( frame.opcode !== OP_DECOR ) return false;
			roster = decodeDecor( frame.payload );
			return true;
		},
		roster: () => roster,
		/*
		================
		clear
		================
		*/
		clear() {
			roster = undefined;
		}
	};
}
