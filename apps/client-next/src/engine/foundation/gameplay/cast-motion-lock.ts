/*
===========================================================================

cast-motion-lock.ts - the local player cannot walk out of a skill's action

CIDecoSkill_InitializeCast (8E0A23) enters action state 2 on the caster, and
CICharactor_OnCastAnimationEvent leaves it only when the skill's last motion
stage ends (CIDecoSkill_AdvanceMotionStage), or a cancellation extinguishes
the skill. CICharactor_CanPerformLocomotion (877240) refuses locomotion while
any bit of 0x2476 is set in the action-state word (+0x644), and bit 2 is in
it. A ground click meanwhile is only stored: CNavigationDeadreckon keeps the
destination and sends the walk once locomotion is allowed again
(TickOrCheckArrival).

The motion is authored to the skill's action actor: Action_CastingTime then
Action_ActionDuration (skilldata columns 12 and 13, the same lifetime the
server closes the cast with). The lock is timed on the local clock from the
cast's opening, so a slow round trip never lengthens it.

A Force wall's cast never reaches its last stage while the wall stands: the
server sends no WAIT release for it (CastLifecycle_ProcessPersistent 584337),
so the caster holds action state 2, rooted in the casting pose, until the
wall's retirement cancels the cast (holdsCaster).

A sequence root (chain) is the same: its linked stages run on the root's
decoration, whose one clip carries every stage's swings, so the lock holds
until that clip ends.

The server sends no close at the normal end of an action (v1.188 B071 mode
2 is a cancellation or a failure only). When the character presentation
draws a cast, its clip decides (cast-motion-end.ts): the lock holds until
the last motion stage's natural end, as 8E60C0 leaves state 2 there.

===========================================================================
*/
import type { CastState } from "@/engine/contracts/gameplay";
import type { CastMotionWindow } from "./cast-motion-end";
import type { SkillMetadata } from "./skill-catalog";

/*
================
CastMotionRunning

The motion-end owner's view of one open cast (cast-motion-end.ts running).
================
*/
export type CastMotionRunning = ( cast: CastState, now: number, window: CastMotionWindow | undefined ) => boolean;

/*
================
createCastMotionLock

Owns the action window of each catalogued skill.
================
*/
export function createCastMotionLock() {
	let windows = new Map<number, number>(), held = new Set<number>(), chained = new Set<number>();
	return {
		/*
		================
		catalog

		Index the action windows of an admitted skill catalogue.
		================
		*/
		catalog( rows: readonly SkillMetadata[] ) {
			const next = new Map<number, number>(), holding = new Set<number>(), chaining = new Set<number>();
			for ( const row of rows ) {
				if ( row.actionMs ) next.set( row.id, row.actionMs );
				if ( row.holdsCaster ) holding.add( row.id );
				if ( row.chain ) chaining.add( row.id );
			}
			windows = next;
			held = holding;
			chained = chaining;
		},
		/*
		================
		locked

		Whether a cast of caster still holds action state 2 at now: open (not
		extinguished by a cancellation or the server's close) and inside its
		skill's action window, or a held wall cast at all. A skill without a known window holds while its
		cast is open and committed (the server-count fallback).
		================
		*/
		locked(
			casts: readonly CastState[],
			caster: number,
			now: number,
			committed: boolean,
			running?: CastMotionRunning
		): boolean {
			for ( const cast of casts ) {
				if ( cast.caster !== caster || cast.resultOnly || cast.cancelledAtMs !== undefined ) continue;
				if ( held.has( cast.skill ) ) return true;
				const window = windows.get( cast.skill );
				if ( window === undefined ) {
					if ( committed ) return true;
					continue;
				}
				// The clip decides: its natural end, a chain's root clip included.
				if ( running ) {
					if ( running( cast, now, { actionMs: window, chain: chained.has( cast.skill ) } ) ) return true;
					continue;
				}
				// A sequence root holds until its motion ends.
				if ( chained.has( cast.skill ) && cast.cancellationRequestedAtMs === undefined ) return true;
				if ( now < (cast.receivedAtMs ?? now) + window ) return true;
			}
			return false;
		},
		/*
		================
		clear
		================
		*/
		clear() {
			windows = new Map();
			held = new Set();
			chained = new Set();
		}
	};
}
