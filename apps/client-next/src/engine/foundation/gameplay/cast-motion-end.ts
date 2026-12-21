/*
===========================================================================

cast-motion-end.ts - a skill decoration ends with its last motion stage

The v1.150 client never waits for a packet to end an ordinary cast. The
kind-100 animation event of the last motion stage's clip runs
CICharactor_OnSkillMotionAnimEvent (8E60C0) -> AdvanceMotionStage
(8DF480), which finds no further stage and calls LeaveActionState(2); the
exit callback ExitCastState (8E6120) then runs the deco's own
RequestCancellation (8DCF40): pending results flush, the attachments go
out, the token unregisters. A B505 mode 2 arriving later finds no token
(SkillInstanceRegistry_Find 8E2BC0) and is skipped. The v1.188 server
sends B071 mode 2 only for a cancellation or a failure (0x586770,
0x586d4d, 0x586e78), never at the normal end of an action.

The clip lives in the character presentation, so the presentation reports
here: "drawn" when a cast's clock exists, and the simulation time its
motion ended (the last clip's natural end, or the moment another cast's
clip took the caster's action state: SetMotionState(2) leaves 0x0A04,
which runs ExitCastState on the old deco).

A cast nobody draws (an unloaded body, a caster out of view) ends with a
port-only bound: its authored action window (Action_CastingTime plus
Action_ActionDuration) from its last stage, plus UNDRAWN_SLACK_MS. A drawn
cast whose report never comes (a clock retired with its body) is bounded
the same way by DRAWN_GUARD_MS. Neither bound moves a drawn clip.

===========================================================================
*/
import type { CastState } from "@/engine/contracts/gameplay";

// Port-only bound for an undrawn cast past its authored action window.
const UNDRAWN_SLACK_MS = 1000;
// Port-only leak guard for a drawn cast whose motion end was never reported.
const DRAWN_GUARD_MS = 10000;
// Reports retained per token at most (casts the presentation drew).
const MAX_REPORTED_CASTS = 4096;

/*
================
CastMotionReport

One presentation fact about a server cast: atMs undefined when its clock
exists, the simulation time its motion ended otherwise.
================
*/
export interface CastMotionReport {
	readonly token: number;
	readonly atMs?: number;
}

/*
================
CastMotionWindow

The authored action window of a skill, and whether its caster stays held
until the server retires it (a Force wall).
================
*/
export interface CastMotionWindow {
	readonly actionMs?: number;
	readonly holdsCaster?: boolean;
	// A sequence root: its next stage joins after its own window ends.
	readonly chain?: boolean;
}

/*
================
createCastMotionEnds
================
*/
export function createCastMotionEnds() {
	const drawn = new Set<number>(), ended = new Map<number, number>();
	/*
	================
	castBase

	The last stage of a chain re-arms the window (a linked stage joins the
	root's deco), as the server's chain bracket did.
	================
	*/
	function castBase( cast: CastState ): number | undefined {
		return cast.continuedAtMs ?? cast.receivedAtMs;
	}
	return {
		/*
		================
		report
		================
		*/
		report( rows: readonly CastMotionReport[] ) {
			for ( const row of rows ) {
				if ( !Number.isInteger( row.token ) ) continue;
				if ( drawn.size >= MAX_REPORTED_CASTS && !drawn.has( row.token ) ) continue;
				drawn.add( row.token );
				if ( row.atMs !== undefined && Number.isFinite( row.atMs ) && !ended.has( row.token ) ) {
					ended.set( row.token, row.atMs );
				}
			}
		},
		/*
		================
		running

		Whether an open cast's motion still holds action state 2 at now. An
		undrawn sequence root holds through the slack too: the server issues
		its next stage at the root's action end, a tick after its window.
		================
		*/
		running( cast: CastState, now: number, window: CastMotionWindow | undefined ): boolean {
			const end = ended.get( cast.token );
			if ( end !== undefined ) return now < end;
			if ( drawn.has( cast.token ) ) return true;
			const base = castBase( cast );
			if ( !window?.actionMs || base === undefined ) return true;
			return now < base + window.actionMs + (window.chain ? UNDRAWN_SLACK_MS : 0);
		},
		/*
		================
		due

		The open casts whose motion has ended by now, with the time it ended.
		================
		*/
		due(
			casts: readonly CastState[],
			now: number,
			windowOf: ( skill: number ) => CastMotionWindow | undefined
		): { token: number; atMs: number; }[] {
			const out: { token: number; atMs: number; }[] = [];
			for ( const cast of casts ) {
				if ( cast.resultOnly || cast.cancelledAtMs !== undefined ) continue;
				const end = ended.get( cast.token );
				if ( end !== undefined ) {
					if ( end <= now ) out.push( { token: cast.token, atMs: end } );
					continue;
				}
				const window = windowOf( cast.skill ), base = castBase( cast );
				if ( window?.holdsCaster || !window?.actionMs || base === undefined ) continue;
				const limit = base + window.actionMs + (drawn.has( cast.token ) ? DRAWN_GUARD_MS : UNDRAWN_SLACK_MS);
				if ( now >= limit ) out.push( { token: cast.token, atMs: limit } );
			}
			return out;
		},
		/*
		================
		prune

		Forget the tokens no longer in the cast table.
		================
		*/
		prune( casts: readonly CastState[] ) {
			if ( !drawn.size ) return;
			const live = new Set( casts.map( cast => cast.token ) );
			for ( const token of drawn ) {
				if ( live.has( token ) ) continue;
				drawn.delete( token );
				ended.delete( token );
			}
		},
		/*
		================
		clear
		================
		*/
		clear() {
			drawn.clear();
			ended.clear();
		}
	};
}
