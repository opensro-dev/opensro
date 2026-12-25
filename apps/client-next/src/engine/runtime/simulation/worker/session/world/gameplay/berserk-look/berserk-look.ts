/*
===========================================================================

berserk-look.ts - who wears which Berserk look (port-only 0x3FE5, not native)

A Magic POP scroll changes how its user looks in Berserk for an hour. The
server tells everyone each player's running look when a scroll is used and
again with a slow roster (action/berserklook.go); this owner decodes the
frame whole or not at all and keeps the latest look per object. What a look
wears is berserk-suit.ts's. Nothing arrives while the server's switch is off.

Body, little-endian: u32 object id, u8 look (BERSERK_LOOKS; 0 none).

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import { BERSERK_LOOK_COUNT } from "@/engine/foundation/animation/berserk-suit";

export const OP_BERSERK_LOOK = 0x3fe5;
const BODY_BYTES = 5;

/*
================
createBerserkLooks
================
*/
export function createBerserkLooks() {
	const looks = new Map<number, number>();
	return {
		/*
================
receive

Consumes a look frame; false for any other opcode. A malformed frame is a
protocol error, never a partial one.
================
		*/
		receive( frame: WireFrame ): boolean {
			if ( frame.opcode !== OP_BERSERK_LOOK ) return false;
			const p = frame.payload;
			if ( p.length !== BODY_BYTES ) throw Error( "Invalid Berserk look length" );
			const look = p[4]!;
			if ( look > BERSERK_LOOK_COUNT ) throw Error( "Invalid Berserk look" );
			const gid = new DataView( p.buffer, p.byteOffset, p.byteLength ).getUint32( 0, true );
			if ( look === 0 ) looks.delete( gid );
			else looks.set( gid, look );
			return true;
		},
		/*
================
all

Every running look, by object id.
================
		*/
		all: (): Readonly<Record<number, number>> => Object.fromEntries( looks ),
		/*
================
clear
================
		*/
		clear() {
			looks.clear();
		}
	};
}
