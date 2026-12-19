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

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import type {
	TempleReputationArea,
	TempleReputationFeed,
	TempleReputationStamp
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
