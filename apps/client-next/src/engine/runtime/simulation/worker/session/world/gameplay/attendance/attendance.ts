/*
===========================================================================

attendance.ts - the attendance calendar feed (port-only 0x3FD2, not native)

#3255: with SRO_ATTENDANCE on, the server sends one snapshot of the
account's attendance month whenever it changes. This owner decodes the
latest snapshot (foundation/gameplay/attendance.ts) for the calendar
window, and presents each reward item with its reference's name symbol
and icon (the inventory's tables) so the Rewards tab can draw them;
nothing arrives when the flag is off.

===========================================================================
*/
import type { AttendanceFeed, AttendanceTier } from "@/engine/contracts/attendance";
import type { WireFrame } from "@/engine/contracts/network";
import { decodeAttendanceSnapshot, OP_ATTENDANCE_SNAPSHOT } from "@/engine/foundation/gameplay/attendance";

/*
================
AttendanceReferences

The item references the presentation reads: a codename's display name and
icon (undefined while unknown), and a version that rises when the tables
grow (the worker inventory's referenceByCodename / referenceVersion).
================
*/
export interface AttendanceReferences {
	readonly byCodename: ( codename: string ) => { readonly name: string; readonly icon?: string; } | undefined;
	readonly version: () => number;
}

/*
================
presentTiers

A tier list with each reward's display name and icon filled in where the
reference is known; an empty name is left out, so the codename shows.
================
*/
function presentTiers( tiers: readonly AttendanceTier[], references: AttendanceReferences ): AttendanceTier[] {
	return tiers.map( tier => ({
		days: tier.days,
		rewards: tier.rewards.map( reward => {
			const ref = references.byCodename( reward.codename );
			if ( !ref ) return reward;
			return {
				...reward,
				...(ref.name ? { name: ref.name } : {}),
				...(ref.icon === undefined ? {} : { icon: ref.icon })
			};
		} )
	}) );
}

/*
================
createAttendance
================
*/
export function createAttendance() {
	let feed: AttendanceFeed | null = null;
	// The presented feed, kept while neither the feed nor the references
	// change: gameplay's journal compares it by identity.
	let presented: { source: AttendanceFeed; version: number; feed: AttendanceFeed; } | null = null;
	// Never reset: a revision restarting after a teleport would look
	// like the calendar standing still to the window.
	let revision = 0;

	return {
		/*
		================
		receive

		Consumes an attendance snapshot; false for any other opcode. A
		snapshot replaces the feed wholesale. A malformed snapshot is a
		protocol error and leaves the last feed standing.
		================
		*/
		receive( frame: WireFrame ): boolean {
			if ( frame.opcode !== OP_ATTENDANCE_SNAPSHOT ) return false;
			feed = { ...decodeAttendanceSnapshot( frame.payload ), revision: ++revision };
			return true;
		},
		view: () => feed,
		/*
		================
		present

		The feed with every reward's name symbol and icon, the same object
		until the feed or the references change.
		================
		*/
		present( references: AttendanceReferences ): AttendanceFeed | null {
			if ( !feed ) return null;
			const version = references.version();
			if ( presented?.source === feed && presented.version === version ) return presented.feed;
			const out = {
				...feed,
				continuityTiers: presentTiers( feed.continuityTiers, references ),
				accumulationTiers: presentTiers( feed.accumulationTiers, references )
			};
			presented = { source: feed, version, feed: out };
			return out;
		},
		/*
		================
		clear

		Drops the feed but keeps the revision (see above).
		================
		*/
		clear() {
			feed = null;
		}
	};
}
