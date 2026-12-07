/*
===========================================================================

attendance.ts - the attendance calendar feed's shapes (port-only, not native)

#3255: with SRO_ATTENDANCE on, the server keeps every entered session
told of its account's attendance month (wire 0x3FD2; one month for all
the account's characters). The month is a bit set of the days checked,
the claim masks of the two reward columns (Continuity and Accumulation)
and each column's tiers with the day count that earns them and the
items, each with its count, they pay. The client's check-in
and claims ride 0x7FD2; the server decides every one, so the window
never counts a reward the server did not say.

===========================================================================
*/

export interface AttendanceReward {
	// The item codename.
	readonly codename: string;
	// How many of it the tier pays.
	readonly count: number;
	// Filled in by the worker once the item's reference is known: its
	// English display name (the reference row's name, as the bag shows
	// it) and its icon (relative to Media/icon).
	readonly name?: string;
	readonly icon?: string;
}

export interface AttendanceTier {
	// The streak or checked-day count that earns the tier.
	readonly days: number;
	// The items the tier pays, in the server's order.
	readonly rewards: readonly AttendanceReward[];
}

export interface AttendanceFeed {
	// YYYYMM of the attendance month.
	readonly monthKey: number;
	// Day of the month (1..31); the day turns at 04:00 UTC.
	readonly today: number;
	readonly daysInMonth: number;
	// Bit d-1 is set for each checked day d.
	readonly checked: number;
	// Bit i is set for each received tier i of the column.
	readonly continuityClaimed: number;
	readonly accumulationClaimed: number;
	readonly continuityTiers: readonly AttendanceTier[];
	readonly accumulationTiers: readonly AttendanceTier[];
	readonly nextResetMs: number;
	// The server clock at the build instant: the countdown's anchor.
	readonly serverNowMs: number;
	// Rises with every snapshot; never resets (see the worker lane).
	readonly revision: number;
}
