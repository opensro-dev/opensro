/*
===========================================================================

unique-history.ts - the Unique History answer (port-only, not native)

When the operator enables it (SRO_UNIQUE_HISTORY), a player's request
(0x7FDA, sent when the Unique History window opens) is answered with
the shard's latest unique kills (0x3FDA). This owner decodes the
answer into the latest feed; nothing arrives when it is off, and a
server with the flag off sends nothing at all - the window only waits.

Body, little-endian: u64 serverNowMs, u16 count, then the kills,
newest first. A kill is u32 refObjID, u8 nameLength, name bytes,
u8 killerLength, killer bytes, u64 atMs.

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import type { UniqueHistoryFeed, UniqueHistoryKill } from "@/engine/contracts/unique-history";

export const OP_UNIQUE_HISTORY_REQUEST = 0x7fda;
export const OP_UNIQUE_HISTORY_SNAPSHOT = 0x3fda;
const MAX_KILLS = 100;
const HEADER_BYTES = 8;

const names = new TextDecoder( "utf-8", { fatal: true } );

/*
================
readUniqueHistoryKill

One kill off the wire at `at`, and the offset just past it. The name
and killer are the server's UTF-8 text; malformed bytes are a protocol
error, never a partial kill.
================
*/
function readUniqueHistoryKill( p: Uint8Array, v: DataView, at: number ): readonly [UniqueHistoryKill, number] {
	if ( at + 5 > p.length ) throw new Error( "Truncated unique history kill" );
	const refObjId = v.getUint32( at, true );
	at += 4;
	const nameLength = p[at]!;
	at += 1;
	if ( at + nameLength + 9 > p.length ) throw new Error( "Truncated unique history kill" );
	const name = names.decode( p.subarray( at, at + nameLength ) );
	at += nameLength;
	const killerLength = p[at]!;
	at += 1;
	if ( at + killerLength + 8 > p.length ) throw new Error( "Truncated unique history kill" );
	const killer = names.decode( p.subarray( at, at + killerLength ) );
	at += killerLength;
	const atMs = Number( v.getBigUint64( at, true ) );
	return [ { refObjId, name, killer, atMs }, at + 8 ];
}

/*
================
createUniqueHistory
================
*/
export function createUniqueHistory() {
	let feed: UniqueHistoryFeed | null = null;
	// Never reset: the HUD opens on a rise, so a revision restarting
	// after a teleport would hide a later answer.
	let revision = 0;
	return {
		/*
================
receive

Consumes a history frame; false for any other opcode. The answer
replaces the list wholesale. A malformed frame is a protocol error,
never a partial list.
================
		*/
		receive( frame: WireFrame ): boolean {
			if ( frame.opcode !== OP_UNIQUE_HISTORY_SNAPSHOT ) return false;
			const p = frame.payload, v = new DataView( p.buffer, p.byteOffset, p.byteLength );
			if ( p.length < HEADER_BYTES + 2 ) throw new Error( "Truncated unique history frame" );
			const serverNowMs = Number( v.getBigUint64( 0, true ) );
			const count = v.getUint16( HEADER_BYTES, true );
			if ( count > MAX_KILLS ) throw new Error( "Invalid unique history count" );
			const kills: UniqueHistoryKill[] = [];
			let at = HEADER_BYTES + 2;
			for ( let i = 0; i < count; i++ ) {
				const [kill, next] = readUniqueHistoryKill( p, v, at );
				kills.push( kill );
				at = next;
			}
			if ( at !== p.length ) throw new Error( "Invalid unique history snapshot tail" );
			feed = { serverNowMs, kills, revision: ++revision };
			return true;
		},
		current: () => feed,
		/*
================
clear

Drops the feed but keeps the revision (see above). The window asks
again when it next opens.
================
		*/
		clear() {
			feed = null;
		}
	};
}
