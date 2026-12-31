/*
===========================================================================

fireworks.ts - the firework shows the server says are burning

Port-only, custom (SRO_FIREWORKS). The server sends 0x3FE6 when a show
starts, to the whole division, and at every entry and re-entered scene for
each show still running; a shard with the switch off sends none.

Body, little-endian (apps/server/internal/game/fireworks/frame.go, frozen
by its test): u32 show id, u32 seed, u16 region, f32 x, f32 y, f32 z,
u32 elapsedMs, u8 nameLength, starter's name.

===========================================================================
*/
import type { FireworkShow } from "@/engine/contracts/fireworks";
import type { Pose } from "@/engine/contracts/gameplay";
import type { WireFrame } from "@/engine/contracts/network";
import { FIREWORK_NOTICE_RANGE, FIREWORK_SHOW_MS } from "@/engine/foundation/fireworks/scene";
import type { SystemNotice } from "@/engine/foundation/gameplay/system-notices";
import { planarDistance } from "@/engine/foundation/world/world-space";

export const OP_FIREWORK_SHOW = 0x3fe6;
const FIXED_BYTES = 27;
// A show younger than this has just been lit; an older one was joined.
const JUST_LIT_MS = 2000;

/*
================
decodeShow
================
*/
function decodeShow( p: Uint8Array, now: number ): FireworkShow {
	if ( p.length < FIXED_BYTES || p.length !== FIXED_BYTES + p[FIXED_BYTES - 1]! ) {
		throw Error( "Invalid firework show length" );
	}
	const view = new DataView( p.buffer, p.byteOffset, p.byteLength );
	const [x, y, z] = [ 10, 14, 18 ].map( at => view.getFloat32( at, true ) );
	if ( ![ x, y, z ].every( Number.isFinite ) ) throw Error( "Invalid firework show place" );
	return {
		id: view.getUint32( 0, true ),
		seed: view.getUint32( 4, true ),
		regionId: view.getUint16( 8, true ),
		x: x!,
		y: y!,
		z: z!,
		startMs: now - view.getUint32( 22, true ),
		starter: new TextDecoder( "utf-8" ).decode( p.subarray( FIXED_BYTES ) )
	};
}

/*
================
createFireworks
================
*/
export function createFireworks() {
	let shows: readonly FireworkShow[] = [];
	return {
		/*
		================
		receive

		Consumes a show frame; false for any other opcode. A show heard again
		(a re-entered scene) keeps its first start, so its picture never jumps.
		================
		*/
		receive( frame: WireFrame, now: number ): boolean {
			if ( frame.opcode !== OP_FIREWORK_SHOW ) return false;
			const show = decodeShow( frame.payload, now );
			const burning = shows.filter( other => now - other.startMs < FIREWORK_SHOW_MS );
			shows = burning.some( other => other.id === show.id && other.seed === show.seed ) ?
				burning :
				[ ...burning.filter( other => other.id !== show.id ), show ];
			return true;
		},
		/*
		================
		notice

		Who lit the show heard last, for a player who stands near a fresh one.
		================
		*/
		notice( pose: Pose | null | undefined, now: number ): SystemNotice | null {
			const show = shows.at( -1 );
			if ( !show || !pose || now - show.startMs > JUST_LIT_MS ) return null;
			if ( planarDistance( pose, show ) > FIREWORK_NOTICE_RANGE ) return null;
			return {
				key: "",
				value: 0,
				text: `${show.starter} has started a firework show. Look up!`,
				notificationBanner: true
			};
		},
		all: () => shows,
		/*
		================
		clear
		================
		*/
		clear() {
			shows = [];
		}
	};
}
