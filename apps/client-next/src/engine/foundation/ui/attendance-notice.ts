/*
===========================================================================

attendance-notice.ts - the attendance reward notice: which tier, its line

Port-only, custom (wave 1 slice 9). While a tier of the month is earned
and not yet received, a notice beside the Features button names its
rewards and offers Receive, so no player has to find the Attendance
Calendar first. This is the pure half: the tier, the line and the
activate id. The DOM is runtime/platform/attendance-notice.ts; the claim
is the calendar's own (attendance-hud.ts activate), so the server still
decides it.

===========================================================================
*/
import type { AttendanceFeed } from "@/engine/contracts/attendance";
import type { UiAttendanceNotice } from "@/engine/contracts/ui";
import {
	type AttendanceColumn,
	type AttendanceItemName,
	attendanceTierLabel,
	tierClaimed,
	tierEarned
} from "@/engine/foundation/gameplay/attendance";

// The notice's activate ids: this prefix, then the calendar's claim id.
export const ATTENDANCE_NOTICE_PREFIX = "attendance-notice:";
// The calendar's claim id (attendance-hud.ts activate).
const CLAIM_PREFIX = "attendance-claim:";
// The line before the tier's rewards.
const NOTICE_LEAD = "Attendance reward ready: ";
// The columns in the order the notice offers them, as the window lists them.
const COLUMNS = [ "continuity", "accumulation" ] as const;

/*
================
AttendanceClaimable

One earned, unreceived tier: its column and index.
================
*/
export interface AttendanceClaimable {
	readonly column: AttendanceColumn;
	readonly index: number;
}

/*
================
attendanceClaimable

The first tier the month has earned and not received, Continuity first,
or null when none waits.
================
*/
export function attendanceClaimable( feed: AttendanceFeed ): AttendanceClaimable | null {
	for ( const column of COLUMNS ) {
		const tiers = column === "continuity" ? feed.continuityTiers : feed.accumulationTiers;
		const mask = column === "continuity" ? feed.continuityClaimed : feed.accumulationClaimed;
		const index = tiers.findIndex( ( _, i ) => tierEarned( feed, column, i ) && !tierClaimed( mask, i ) );
		if ( index >= 0 ) return { column, index };
	}
	return null;
}

/*
================
attendanceNotice

The notice for the feed: its activate id and line, or undefined with no
feed or no tier waiting.
================
*/
export function attendanceNotice(
	feed: AttendanceFeed | null,
	name?: AttendanceItemName
): UiAttendanceNotice | undefined {
	if ( !feed ) return undefined;
	const claim = attendanceClaimable( feed );
	if ( !claim ) return undefined;
	const tier = (claim.column === "continuity" ? feed.continuityTiers : feed.accumulationTiers)[claim.index]!;
	return {
		id: ATTENDANCE_NOTICE_PREFIX + CLAIM_PREFIX + claim.column + ":" + claim.index,
		text: NOTICE_LEAD + attendanceTierLabel( tier, name )
	};
}
