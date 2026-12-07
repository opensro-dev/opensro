/*
===========================================================================

attendance.ts - the attendance calendar codec (port-only 0x3FD2 / 0x7FD2, not native)

#3255: with SRO_ATTENDANCE on, the server sends one snapshot of the
character's attendance month (0x3FD2) on first sight and whenever it
changes; the calendar window's check-in and reward claims are the
request 0x7FD2. A client that predates the frames drops 0x3FD2 and never
sends 0x7FD2.

Snapshot body, little-endian (see the server wire,
internal/game/item/wire/attendance.go): u32 monthKey (YYYYMM), u8 today
(1..31), u8 daysInMonth, u32 checked (bit d-1 for day d), u8
continuityClaimed, u8 accumulationClaimed (bit i for tier i), u8
continuityTiers then that many tiers, u8 accumulationTiers then the
same, u64 nextResetMs, u64 serverNowMs. A tier is u8 days, u8 items,
then that many (u16 count, u16 codenameLen, codename UTF-8): release
protocol 29's attendance contract 1, where protocol 28 carried one
codename per tier.

Request body: empty or u8 0 checks in today; u8 1, u8 tier claims a
continuity tier; u8 2, u8 tier claims an accumulation tier.

===========================================================================
*/
import type { AttendanceFeed, AttendanceReward, AttendanceTier } from "@/engine/contracts/attendance";
import type { WireFrame } from "@/engine/contracts/network";
import { viewOf } from "@/engine/foundation/binary/byte-view";

export const OP_ATTENDANCE_SNAPSHOT = 0x3fd2;
export const OP_ATTENDANCE_REQUEST = 0x7fd2;
// The 0x7FD2 operation bytes.
export const ATTENDANCE_OP_CHECK_IN = 0;
export const ATTENDANCE_OP_CLAIM_CONTINUITY = 1;
export const ATTENDANCE_OP_CLAIM_ACCUMULATION = 2;
// A claim mask is one byte: eight tiers at most.
export const ATTENDANCE_MAX_TIERS = 8;

// u32 monthKey, u8 today, u8 daysInMonth, u32 checked, two u8 claim masks.
const HEAD_BYTES = 12;
const CLOCK_BYTES = 16;
// A tier's head: u8 days, u8 items.
const TIER_HEAD_BYTES = 2;
// An item's head: u16 count, u16 codenameLen.
const ITEM_HEAD_BYTES = 4;
// Between a reward's count and its name.
const COUNT_MARK = "x ";
// A reward hover id: the prefix, then column:tier (a tier's line) or
// column:tier:item (one item).
const REWARD_ID_PREFIX = "attendance-reward:";
const TIER_ID_PARTS = 2;
const ITEM_ID_PARTS = 3;
// An item tooltip's second line, before the count; a tier tooltip's
// heading, after the days.
const COUNT_LINE = "Count: ";
const DAYS_WORD = " days";

export type AttendanceSnapshotFields = Omit<AttendanceFeed, "revision">;
export type AttendanceColumn = "continuity" | "accumulation";

/*
================
readRewards

One tier's items at `at`; returns them and the offset past them. A
truncated or non-UTF-8 item is a protocol error.
================
*/
function readRewards( p: Uint8Array, at: number, count: number ): { rewards: AttendanceReward[]; next: number; } {
	const v = viewOf( p );
	const rewards: AttendanceReward[] = [];
	for ( let i = 0; i < count; i++ ) {
		if ( at + ITEM_HEAD_BYTES > p.length ) throw new Error( "Truncated attendance snapshot" );
		const itemCount = v.getUint16( at, true );
		const length = v.getUint16( at + 2, true );
		at += ITEM_HEAD_BYTES;
		if ( at + length > p.length ) throw new Error( "Truncated attendance snapshot" );
		let codename: string;
		try {
			codename = new TextDecoder( "utf-8", { fatal: true } ).decode( p.subarray( at, at + length ) );
		} catch {
			throw new Error( "Invalid attendance reward" );
		}
		rewards.push( { codename, count: itemCount } );
		at += length;
	}
	return { rewards, next: at };
}

/*
================
readTiers

One tier list at `at`; returns it and the offset past it. A short list
is a protocol error, never a partial calendar.
================
*/
function readTiers( p: Uint8Array, at: number ): { tiers: AttendanceTier[]; next: number; } {
	if ( at + 1 > p.length ) throw new Error( "Truncated attendance snapshot" );
	const count = p[at]!;
	if ( count > ATTENDANCE_MAX_TIERS ) throw new Error( "Invalid attendance tier count" );
	const tiers: AttendanceTier[] = [];
	at += 1;
	for ( let i = 0; i < count; i++ ) {
		if ( at + TIER_HEAD_BYTES > p.length ) throw new Error( "Truncated attendance snapshot" );
		const days = p[at]!;
		const items = readRewards( p, at + TIER_HEAD_BYTES, p[at + 1]! );
		tiers.push( { days, rewards: items.rewards } );
		at = items.next;
	}
	return { tiers, next: at };
}

/*
================
AttendanceItemName

Resolves a reward to its display name (the reference's English name
the worker filled in); the codename where none is given.
================
*/
export type AttendanceItemName = ( reward: AttendanceReward ) => string;

/*
================
attendanceRewardLabel

One item as a reward row shows it: "12x Pandora's Box" (the count first,
so a cut-off line still says how many). Without a name resolver the
codename stands in.
================
*/
export function attendanceRewardLabel( reward: AttendanceReward, name?: AttendanceItemName ): string {
	return reward.count + COUNT_MARK + (name ? name( reward ) : reward.codename);
}

/*
================
attendanceTierLabel

A tier's items on one line, comma-separated, for a row with room for
one line only.
================
*/
export function attendanceTierLabel( tier: AttendanceTier, name?: AttendanceItemName ): string {
	return tier.rewards.map( reward => attendanceRewardLabel( reward, name ) ).join( ", " );
}

/*
================
attendanceRewardId

The hover id over one reward item (column:tier:item), or over a whole
tier's line when itemIndex is left out (column:tier). Both skins
register it; attendanceTooltip reads it back, so a name the row cuts
short is whole in the tooltip.
================
*/
export function attendanceRewardId( column: AttendanceColumn, tierIndex: number, itemIndex?: number ): string {
	const tier = REWARD_ID_PREFIX + column + ":" + tierIndex;
	return itemIndex === undefined ? tier : tier + ":" + itemIndex;
}

/*
================
attendanceTooltip

The tooltip lines of a reward hover id in this feed: one item's name,
then how many the tier pays; a whole tier's days, then each item's full
label. Undefined for any other id or a tier or item the feed lacks.
================
*/
export function attendanceTooltip(
	feed: AttendanceFeed | null,
	id: string,
	name?: AttendanceItemName
): string[] | undefined {
	if ( !feed || !id.startsWith( REWARD_ID_PREFIX ) ) return undefined;
	const parts = id.slice( REWARD_ID_PREFIX.length ).split( ":" );
	const tiers = parts[0] === "continuity" ?
		feed.continuityTiers :
		parts[0] === "accumulation" ?
		feed.accumulationTiers :
		undefined;
	const tier = tiers?.[Number( parts[1] )];
	if ( !tier ) return undefined;
	if ( parts.length === TIER_ID_PARTS ) {
		return [ tier.days + DAYS_WORD, ...tier.rewards.map( reward => attendanceRewardLabel( reward, name ) ) ];
	}
	const reward = parts.length === ITEM_ID_PARTS ? tier.rewards[Number( parts[2] )] : undefined;
	if ( !reward ) return undefined;
	return [ name ? name( reward ) : reward.codename, COUNT_LINE + reward.count ];
}

/*
================
decodeAttendanceSnapshot

The feed fields of a 0x3FD2 body. A truncated, oversized or malformed
body throws.
================
*/
export function decodeAttendanceSnapshot( payload: Uint8Array ): AttendanceSnapshotFields {
	if ( payload.length < HEAD_BYTES + 2 + CLOCK_BYTES ) throw new Error( "Truncated attendance snapshot" );
	const v = viewOf( payload );
	const monthKey = v.getUint32( 0, true );
	const today = payload[4]!;
	const daysInMonth = payload[5]!;
	if ( today < 1 || today > 31 || daysInMonth < 1 || daysInMonth > 31 ) {
		throw new Error( "Invalid attendance month" );
	}
	const continuity = readTiers( payload, HEAD_BYTES );
	const accumulation = readTiers( payload, continuity.next );
	if ( accumulation.next + CLOCK_BYTES !== payload.length ) throw new Error( "Invalid attendance snapshot" );
	return {
		monthKey,
		today,
		daysInMonth,
		checked: v.getUint32( 6, true ),
		continuityClaimed: payload[10]!,
		accumulationClaimed: payload[11]!,
		continuityTiers: continuity.tiers,
		accumulationTiers: accumulation.tiers,
		nextResetMs: Number( v.getBigUint64( accumulation.next, true ) ),
		serverNowMs: Number( v.getBigUint64( accumulation.next + 8, true ) )
	};
}

/*
================
encodeAttendanceCheckIn

Check in today.
================
*/
export function encodeAttendanceCheckIn(): Uint8Array {
	return Uint8Array.of( ATTENDANCE_OP_CHECK_IN );
}

function tierRequest( op: number, tierIndex: number ): Uint8Array {
	if ( !Number.isInteger( tierIndex ) || tierIndex < 0 || tierIndex >= ATTENDANCE_MAX_TIERS ) {
		throw new Error( "Invalid attendance tier" );
	}
	return Uint8Array.of( op, tierIndex );
}

/*
================
encodeAttendanceClaimContinuity
================
*/
export function encodeAttendanceClaimContinuity( tierIndex: number ): Uint8Array {
	return tierRequest( ATTENDANCE_OP_CLAIM_CONTINUITY, tierIndex );
}

/*
================
encodeAttendanceClaimAccumulation
================
*/
export function encodeAttendanceClaimAccumulation( tierIndex: number ): Uint8Array {
	return tierRequest( ATTENDANCE_OP_CLAIM_ACCUMULATION, tierIndex );
}

/*
================
dayChecked

Whether day (1..31) is checked in the bit set.
================
*/
export function dayChecked( checked: number, day: number ): boolean {
	if ( !Number.isInteger( day ) || day < 1 || day > 31 ) return false;
	return ((checked >>> (day - 1)) & 1) === 1;
}

/*
================
tierClaimed

Whether tier `index` is received in the claim mask.
================
*/
export function tierClaimed( mask: number, index: number ): boolean {
	if ( !Number.isInteger( index ) || index < 0 || index >= ATTENDANCE_MAX_TIERS ) return false;
	return ((mask >>> index) & 1) === 1;
}

/*
================
accumulationReached

The checked days of the month: what the accumulation tiers count. The
server decides the claim; this only tells the window which Receive to
offer.
================
*/
export function accumulationReached( checked: number ): number {
	let n = checked >>> 0, count = 0;
	while ( n ) {
		count += n & 1;
		n >>>= 1;
	}
	return count;
}

/*
================
continuityReached

The longest run of consecutive checked days in the month: what the
continuity tiers count (the server's rule, platform/attendance).
================
*/
export function continuityReached( checked: number ): number {
	let best = 0, run = 0;
	for ( let day = 1; day <= 31; day++ ) {
		run = dayChecked( checked, day ) ? run + 1 : 0;
		if ( run > best ) best = run;
	}
	return best;
}

/*
================
tierEarned

Whether the month's checked days reach tier `index` of the column. The
window's hint for the Receive buttons; the server's word is the claim.
================
*/
export function tierEarned( feed: AttendanceFeed, column: AttendanceColumn, index: number ): boolean {
	const tier = (column === "continuity" ? feed.continuityTiers : feed.accumulationTiers)[index];
	if ( !tier ) return false;
	return (column === "continuity" ? continuityReached( feed.checked ) : accumulationReached( feed.checked )) >=
		tier.days;
}
