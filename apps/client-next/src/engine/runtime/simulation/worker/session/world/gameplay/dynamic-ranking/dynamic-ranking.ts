/*
===========================================================================

dynamic-ranking.ts - the Dynamic Ranking answer (port-only, not native)

When the operator enables it (SRO_DYNAMIC_RANKING), a player's
request (0x7FDC, one board byte, sent when the Dynamic Ranking window
opens, picks a board, and again while the window stays open) is
answered with that board's top fifty (0x3FDC). This owner decodes
the answer into the latest feed; nothing arrives when it is off, and
a server with the flag off sends nothing at all - the window only
waits.

Body, little-endian: u64 serverNowMs, u8 board (0 level, 1 unique
kills), u16 count, then the rows. A row is u8 nameLength, name bytes,
u16 level, u32 uniqueKills.

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import type { DynamicRankingBoard, DynamicRankingFeed, DynamicRankingRow } from "@/engine/contracts/dynamic-ranking";

export const OP_DYNAMIC_RANKING_REQUEST = 0x7fdc;
export const OP_DYNAMIC_RANKING_SNAPSHOT = 0x3fdc;
const MAX_ROWS = 50;
const HEADER_BYTES = 8;

const names = new TextDecoder( "utf-8", { fatal: true } );

// The wire's board byte for one board, and back.
const BOARD_BYTES: readonly DynamicRankingBoard[] = [ "level", "uniques" ];

/*
================
dynamicRankingBoardByte

The request byte the window's board is asked with.
================
*/
export function dynamicRankingBoardByte( board: DynamicRankingBoard ): number {
	return BOARD_BYTES.indexOf( board );
}

/*
================
readDynamicRankingRow

One row off the wire at `at`, and the offset just past it. The name
is the server's UTF-8 text; malformed bytes are a protocol error,
never a partial row.
================
*/
function readDynamicRankingRow( p: Uint8Array, v: DataView, at: number ): readonly [DynamicRankingRow, number] {
	if ( at + 1 > p.length ) throw new Error( "Truncated dynamic ranking row" );
	const nameLength = p[at]!;
	at += 1;
	if ( at + nameLength + 6 > p.length ) throw new Error( "Truncated dynamic ranking row" );
	const name = names.decode( p.subarray( at, at + nameLength ) );
	at += nameLength;
	const level = v.getUint16( at, true );
	at += 2;
	const uniqueKills = v.getUint32( at, true );
	return [ { name, level, uniqueKills }, at + 4 ];
}

/*
================
createDynamicRanking
================
*/
export function createDynamicRanking() {
	let feed: DynamicRankingFeed | null = null;
	// The board the latest ask named. An answer for any other board is
	// the earlier ask's, overtaken by the player's pick, and drops.
	let asked: DynamicRankingBoard = "level";
	// Never reset: the HUD opens on a rise, so a revision restarting
	// after a teleport would hide a later answer.
	let revision = 0;
	return {
		/*
================
noteAsked

Records the board the window just asked for (a send of 0x7FDC).
================
		*/
		noteAsked( board: DynamicRankingBoard ) {
			asked = board;
		},
		/*
================
receive

Consumes a ranking frame; false for any other opcode. The answer
replaces its board's list wholesale; an answer for a board the
window no longer shows drops. A malformed frame is a protocol
error, never a partial list.
================
		*/
		receive( frame: WireFrame ): boolean {
			if ( frame.opcode !== OP_DYNAMIC_RANKING_SNAPSHOT ) return false;
			const p = frame.payload, v = new DataView( p.buffer, p.byteOffset, p.byteLength );
			if ( p.length < HEADER_BYTES + 3 ) throw new Error( "Truncated dynamic ranking frame" );
			const serverNowMs = Number( v.getBigUint64( 0, true ) );
			const board = BOARD_BYTES[p[HEADER_BYTES]!];
			if ( board === undefined ) throw new Error( "Invalid dynamic ranking board" );
			const count = v.getUint16( HEADER_BYTES + 1, true );
			if ( count > MAX_ROWS ) throw new Error( "Invalid dynamic ranking count" );
			const rows: DynamicRankingRow[] = [];
			let at = HEADER_BYTES + 3;
			for ( let i = 0; i < count; i++ ) {
				const [row, next] = readDynamicRankingRow( p, v, at );
				rows.push( row );
				at = next;
			}
			if ( at !== p.length ) throw new Error( "Invalid dynamic ranking snapshot tail" );
			if ( board !== asked ) return true;
			feed = { serverNowMs, board, rows, revision: ++revision };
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
