/*
===========================================================================

temple-reputation.ts - the Temple area Point feed (port-only, #5994)

The v1.696 client's AP window asks 0x74DF with the one-byte body {1}
(client RVA 0x680e70) and reads 0xB4DF (client RVA 0xa05240). This owner
decodes that answer into the latest feed; the server sides it with
SRO_PHARAOH_TEMPLE and sends nothing when the switch is off, so the
window only waits.

0xB4DF mode 0: byte 0, then two 17-byte rows in Anubis then Haroeris
order (u8 state, 4-byte start stamp, 4-byte end stamp, u32
Trader/Hunter total, u32 Robber total). 0xB4E0 is the totals-only form:
four little-endian dwords in the same area order, updating the totals
and keeping any gate state and schedule stamps already held.

It also watches the 0x3058 temple event notices: 0x18 is the countdown
(shown by unique-notices.ts, never consumed here), 0x17 is the union
entrance state and stamps (updates the matching area, then is shown by
unique-notices.ts) and 0x19 is the close (sets the state back to 0 and
is consumed silently).

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import { EVENT_NOTICE_OPCODE } from "@/engine/contracts/opcodes";
import {
	TEMPLE_NOTICE_CLOSE,
	TEMPLE_NOTICE_COUNTDOWN,
	TEMPLE_NOTICE_UNION,
	TEMPLE_PAIR_ANUBIS,
	TEMPLE_PAIR_HAROERIS,
	TEMPLE_PAIR_SELKIS,
	type TempleReputationArea,
	type TempleReputationFeed,
	type TempleReputationStamp
} from "@/engine/contracts/temple-reputation";

export const OP_TEMPLE_REPUTATION_REQUEST = 0x74df;
export const OP_TEMPLE_REPUTATION_SNAPSHOT = 0xb4df;
export const OP_TEMPLE_REPUTATION_TOTALS = 0xb4e0;

const MODE_FULL = 0;
const MAX_STATE = 3;
const ROW_BYTES = 17;
const SNAPSHOT_BYTES = 1 + 2 * ROW_BYTES;
const TOTALS_BYTES = 16;
const STAMP_BYTES = 4;
const TOTALS_OFFSET = 1 + 2 * STAMP_BYTES;
const UNION_BYTES = 3 + 2 * STAMP_BYTES;
const SHORT_NOTICE_BYTES = 3;
const COUNTDOWN_BYTES = 3;

/*
================
encodeTempleReputationAsk

The AP window's ask body: the native one-byte tag {1}.
================
*/
export function encodeTempleReputationAsk(): Uint8Array {
	return new Uint8Array( [ 1 ] );
}

/*
================
zeroStamp

The four-byte stamp of an association that has advertised no schedule.
================
*/
function zeroStamp(): TempleReputationStamp {
	return { month: 0, day: 0, hour: 0, minute: 0 };
}

/*
================
readStamp

Four bytes month, day, hour, minute off the wire.
================
*/
function readStamp( p: Uint8Array, at: number ): TempleReputationStamp {
	return {
		month: p[at]!,
		day: p[at + 1]!,
		hour: p[at + 2]!,
		minute: p[at + 3]!
	};
}

/*
================
readArea

One 17-byte snapshot row at `at`: state, two stamps and two totals.
================
*/
function readArea( p: Uint8Array, v: DataView, at: number ): TempleReputationArea {
	const state = p[at]!;
	if ( state > MAX_STATE ) throw new Error( "Invalid temple reputation state" );
	const start = readStamp( p, at + 1 );
	const end = readStamp( p, at + 1 + STAMP_BYTES );
	const totals = at + TOTALS_OFFSET;
	return {
		state,
		start,
		end,
		hunter: v.getInt32( totals, true ),
		robber: v.getInt32( totals + 4, true )
	};
}

/*
================
emptyArea

A row with no gate state, no schedule and no points yet.
================
*/
function emptyArea(): TempleReputationArea {
	return { state: 0, start: zeroStamp(), end: zeroStamp(), hunter: 0, robber: 0 };
}

/*
================
withTotals

A row keeping its state and stamps but taking the totals-only answer.
================
*/
function withTotals( area: TempleReputationArea, hunter: number, robber: number ): TempleReputationArea {
	return { ...area, hunter, robber };
}

/*
================
readUnionArea

One 0x17 union notice's state and stamps applied to its area, keeping
the totals.
================
*/
function readUnionArea( area: TempleReputationArea, p: Uint8Array ): TempleReputationArea {
	return {
		...area,
		state: p[2]!,
		start: readStamp( p, 3 ),
		end: readStamp( p, 3 + STAMP_BYTES )
	};
}

/*
================
createTempleReputation
================
*/
export function createTempleReputation() {
	let feed: TempleReputationFeed | null = null;
	// Never reset: the HUD opens on a fresh answer, so a revision restarting
	// after a teleport would hide a later snapshot from the window.
	let revision = 0;

	/*
 ================
 receiveTempleNotice

 One 0x3058 frame when it is one of the temple kinds. The countdown
 (0x18) is left to unique-notices.ts; the union notice (0x17) updates
 the matching area and is also left to unique-notices.ts, so false is
 returned after a valid update; the close (0x19) updates the state and
 is consumed.
 ================
 */
	function receiveTempleNotice( p: Uint8Array ): boolean {
		if ( p.length < 1 ) return false;
		const kind = p[0]!;
		if ( kind === TEMPLE_NOTICE_COUNTDOWN ) {
			if ( p.length !== COUNTDOWN_BYTES ) throw new Error( "Invalid temple countdown" );
			return false;
		}
		if ( kind === TEMPLE_NOTICE_UNION ) {
			if ( p.length < SHORT_NOTICE_BYTES ) throw new Error( "Truncated temple union notice" );
			const pair = p[1]!, state = p[2]!;
			if ( pair > TEMPLE_PAIR_SELKIS || state > MAX_STATE ) throw new Error( "Invalid temple union notice" );
			if ( pair === TEMPLE_PAIR_SELKIS ) {
				if ( p.length !== SHORT_NOTICE_BYTES ) throw new Error( "Invalid temple union notice" );
				return false;
			}
			if ( p.length !== UNION_BYTES ) throw new Error( "Invalid temple union notice" );
			if ( feed ) {
				feed = pair === TEMPLE_PAIR_ANUBIS ?
					{ anubis: readUnionArea( feed.anubis, p ), haroeris: feed.haroeris, revision: ++revision } :
					{ anubis: feed.anubis, haroeris: readUnionArea( feed.haroeris, p ), revision: ++revision };
			}
			return false;
		}
		if ( kind !== TEMPLE_NOTICE_CLOSE ) return false;
		if ( p.length !== SHORT_NOTICE_BYTES ) throw new Error( "Invalid temple close notice" );
		const pair = p[1]!, state = p[2]!;
		if ( pair > TEMPLE_PAIR_SELKIS || state > MAX_STATE ) throw new Error( "Invalid temple close notice" );
		if ( feed && pair !== TEMPLE_PAIR_SELKIS ) {
			feed = pair === TEMPLE_PAIR_ANUBIS ?
				{ anubis: { ...feed.anubis, state }, haroeris: feed.haroeris, revision: ++revision } :
				{ anubis: feed.anubis, haroeris: { ...feed.haroeris, state }, revision: ++revision };
		}
		return true;
	}

	/*
 ================
 receiveTotals

 Consumes the 16-byte totals-only body (0xB4E0): four little-endian
 dwords, Anubis then Haroeris, each Trader/Hunter then Robber.
 ================
 */
	function receiveTotals( p: Uint8Array ): boolean {
		if ( p.length !== TOTALS_BYTES ) throw new Error( "Truncated temple reputation totals" );
		const v = new DataView( p.buffer, p.byteOffset, p.byteLength );
		const anubis = withTotals( feed?.anubis ?? emptyArea(), v.getInt32( 0, true ), v.getInt32( 4, true ) );
		const haroeris = withTotals( feed?.haroeris ?? emptyArea(), v.getInt32( 8, true ), v.getInt32( 12, true ) );
		feed = { anubis, haroeris, revision: ++revision };
		return true;
	}

	return {
		/*
 ================
 receive

 Consumes a temple reputation answer frame; false for any other opcode.
 0xB4DF mode 0 replaces both rows wholesale; mode 1 (the notice variant)
 and unknown modes are consumed without changing the feed, as the native
 handler leaves them. A malformed body is a protocol error, never a
 partial feed.
 ================
 */
		receive( frame: WireFrame ): boolean {
			if ( frame.opcode === OP_TEMPLE_REPUTATION_TOTALS ) return receiveTotals( frame.payload );
			if ( frame.opcode === EVENT_NOTICE_OPCODE ) return receiveTempleNotice( frame.payload );
			if ( frame.opcode !== OP_TEMPLE_REPUTATION_SNAPSHOT ) return false;
			const p = frame.payload;
			if ( p.length < 1 ) throw new Error( "Truncated temple reputation snapshot" );
			if ( p[0]! !== MODE_FULL ) return true;
			if ( p.length !== SNAPSHOT_BYTES ) throw new Error( "Invalid temple reputation snapshot length" );
			const v = new DataView( p.buffer, p.byteOffset, p.byteLength );
			const anubis = readArea( p, v, 1 );
			const haroeris = readArea( p, v, 1 + ROW_BYTES );
			feed = { anubis, haroeris, revision: ++revision };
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
