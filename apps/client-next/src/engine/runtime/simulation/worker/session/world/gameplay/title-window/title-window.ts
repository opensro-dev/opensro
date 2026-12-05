/*
===========================================================================

title-window.ts - the owned-titles snapshot and the choice echo

The later client's title system (#3502), shipped on. The player
asks for the window (0x7FDB, empty body, sent when the Title
window opens) and the server answers the owned titles and the one
worn (0x3FDB; contracts/title-window.ts has the layout). Choosing
(0x7FDD, one u32 id, 0 = untitle) sends no answer of its own: the
server answers with the wearer's own peer-title frame (0x3FC3),
the same frame watchers receive when the worn title changed.

This owner decodes the snapshot into the latest feed, watches the
peer-title frames for the local player's (entities.ts owns their
application; this is an observation, never a consumption) and
confirms a choice this client asked for: the later client posts
the chosen title to its own chat on a choose
(CIFTitle_PostCurrentTitleNotice), and the port posts it when the
echo confirms - a refused choice (unowned or unknown id, answered
silently server-side) never prints. Until slice C lands grants,
nothing else changes the owned set, so the window asks on open
alone; the echo keeps the feed's worn id current between asks.

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import type { TitleWindowFeed, TitleWindowRow } from "@/engine/contracts/title-window";
import { titleLabel } from "@/engine/foundation/gameplay/title-format";

export const OP_TITLE_WINDOW_REQUEST = 0x7fdb;
export const OP_TITLE_WINDOW_SNAPSHOT = 0x3fdb;
export const OP_TITLE_CHOOSE = 0x7fdd;
// The peer-title frame this owner observes for the local player's
// echo (entities.ts applies it; its own PEER_TITLE_OPCODE).
export const OP_TITLE_PEER_FRAME = 0x3fc3;
const HEADER_BYTES = 6;
const ROW_FIXED_BYTES = 15;
const PEER_FIXED_BYTES = 10;

const formats = new TextDecoder( "utf-8", { fatal: true } );

/*
================
readTitleRow

One row off the wire at `at`, and the offset just past it. The
format is the server's UTF-8 text; malformed bytes are a protocol
error, never a partial row.
================
*/
function readTitleRow( p: Uint8Array, v: DataView, at: number ): readonly [TitleWindowRow, number] {
	if ( at + ROW_FIXED_BYTES > p.length ) throw new Error( "Truncated title row" );
	const id = v.getUint32( at, true );
	const category = p[at + 4]!;
	const grantedAtMs = Number( v.getBigInt64( at + 5, true ) );
	const formatLength = v.getUint16( at + 13, true );
	at += ROW_FIXED_BYTES;
	if ( at + formatLength > p.length ) throw new Error( "Truncated title row" );
	const format = formats.decode( p.subarray( at, at + formatLength ) );
	return [ { id, category, grantedAtMs, format }, at + formatLength ];
}

/*
================
createTitleWindow
================
*/
export function createTitleWindow( localGid: () => number | undefined ) {
	let feed: TitleWindowFeed | null = null;
	// The choice this client sent and still awaits the echo for;
	// undefined while no choice is outstanding. A fresh choice
	// replaces an unanswered one.
	let pending: number | undefined;
	// The confirmed choice's chat label, waiting for the chat owner
	// to take it (gameplay.ts bridges it on the frame's step).
	let notice: string | null = null;
	// Never reset: the HUD opens on a rise, so a revision restarting
	// after a teleport would hide a later answer.
	let revision = 0;

	/*
================
observePeerTitle

The local player's own peer-title frame, watched - never consumed
(entities.ts applies it after gameplay). A malformed frame is
entities' protocol error to raise; this watch simply steps aside.
A self echo settles the feed's worn id, and one landing on the
choice this client asked for confirms it: a nonzero choice queues
its chat label, an untitle queues nothing.
================
	*/
	function observePeerTitle( frame: WireFrame ) {
		const p = frame.payload;
		if ( p.length < PEER_FIXED_BYTES ) return;
		const v = new DataView( p.buffer, p.byteOffset, p.byteLength );
		const formatLength = v.getUint16( 8, true );
		if ( PEER_FIXED_BYTES + formatLength !== p.length ) return;
		if ( v.getUint32( 0, true ) !== localGid() ) return;
		const id = v.getUint32( 4, true );
		if ( feed && feed.wornId !== id ) {
			feed = { ...feed, wornId: id, revision: ++revision };
		}
		if ( pending === undefined ) return;
		const chosen = pending;
		pending = undefined;
		if ( id !== chosen || id === 0 ) return;
		try {
			notice = titleLabel( formats.decode( p.subarray( PEER_FIXED_BYTES, p.length ) ) ) || null;
		} catch {
			notice = null;
		}
	}

	return {
		/*
================
noteChoose

Records the choice the window just sent (a send of 0x7FDD), whose
echo the next self peer-title frame settles.
================
		*/
		noteChoose( id: number ) {
			pending = id;
		},
		/*
================
takeNotice

The confirmed choice's chat label ("<Big Spender>"), once; null
while no confirmed choice waits.
================
		*/
		takeNotice(): string | null {
			const label = notice;
			notice = null;
			return label;
		},
		/*
================
receive

Consumes a title snapshot frame; observes (without consuming) a
peer-title frame; false for any other opcode. The snapshot
replaces the owned set wholesale. A malformed snapshot is a
protocol error, never a partial list.
================
		*/
		receive( frame: WireFrame ): boolean {
			if ( frame.opcode === OP_TITLE_PEER_FRAME ) observePeerTitle( frame );
			if ( frame.opcode !== OP_TITLE_WINDOW_SNAPSHOT ) return false;
			const p = frame.payload, v = new DataView( p.buffer, p.byteOffset, p.byteLength );
			if ( p.length < HEADER_BYTES ) throw new Error( "Truncated title snapshot" );
			const wornId = v.getUint32( 0, true );
			const count = v.getUint16( 4, true );
			const rows: TitleWindowRow[] = [];
			let at = HEADER_BYTES;
			for ( let i = 0; i < count; i++ ) {
				const [row, next] = readTitleRow( p, v, at );
				rows.push( row );
				at = next;
			}
			if ( at !== p.length ) throw new Error( "Invalid title snapshot tail" );
			feed = { wornId, rows, revision: ++revision };
			return true;
		},
		current: () => feed,
		/*
================
clear

Drops the feed and any outstanding choice (keeps the revision,
see above). The window asks again when it next opens.
================
		*/
		clear() {
			feed = null;
			pending = undefined;
			notice = null;
		}
	};
}
