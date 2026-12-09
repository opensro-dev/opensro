/*
===========================================================================

posture.ts - knock-down, recovery and emote postures

Pure projection state, retained only by the character presentation
owner: transitionPosture steps it on events, postureLayers projects its
layers and posturePlays describes the same layers as montage plays
(actor-clock.ts MontagePlay), so each carries one line per section.

===========================================================================
*/
import type { CharacterLayer } from "@/engine/contracts/character";
import type { MontagePlay } from "./actor-clock";
import { NO_CLOCK_END } from "./gpu-pose-layers";

// An emote enters over 0.2 s before its clip runs; a recovery does not.
const EMOTE_ENTRY_SECONDS = .2;
// A posture's clip leaves over 0.2 s after it ends.
const POSTURE_EXIT_SECONDS = .2;
// An emote's state outlives its clip by its entry and exit (0.4 s).
const EMOTE_TAIL_SECONDS = .4;
// The knock-down recovers 0.5 s after its native recovery duration.
const RECOVERY_SLACK_MS = 500;
const MS_PER_SECOND = 1000;

/*
================
Posture / PostureEvent
================
*/
export type Posture =
	| { readonly kind: "down"; readonly started: number; readonly recoverAt: number; }
	| { readonly kind: "recover"; readonly started: number; }
	| { readonly kind: "emote"; readonly started: number; readonly clip: string; };
export type PostureEvent =
	| { readonly kind: "down"; readonly at: number; readonly recoveryMs: number; }
	| { readonly kind: "emote"; readonly at: number; readonly action: number; }
	| { readonly kind: "cancel"; }
	| { readonly kind: "tick"; readonly at: number; readonly duration: number; };

/*
================
transitionPosture
================
*/
export function transitionPosture( state: Posture | undefined, event: PostureEvent ): Posture | undefined {
	switch ( event.kind ) {
		case "cancel":
			return undefined;
		case "down":
			if ( !Number.isInteger( event.recoveryMs ) || event.recoveryMs < 0 ) {
				throw Error( "Missing native recovery duration" );
			}
			// SetMotionState does not restart a state that is already active.
			if ( state?.kind === "down" ) return state;
			return {
				kind: "down",
				started: event.at,
				recoverAt: event.at + (event.recoveryMs + RECOVERY_SLACK_MS) / MS_PER_SECOND
			};
		case "emote":
			if ( state?.kind === "down" || state?.kind === "recover" || state?.kind === "emote" ) return state;
			return { kind: "emote", started: event.at, clip: `emote${event.action}` };
		case "tick":
			return tickPosture( state, event );
	}
}

/*
================
tickPosture
================
*/
function tickPosture(
	state: Posture | undefined,
	event: { readonly at: number; readonly duration: number; }
): Posture | undefined {
	if ( !state ) return undefined;
	if ( state.kind === "down" ) return event.at > state.recoverAt ? { kind: "recover", started: event.at } : state;
	const tail = state.kind === "emote" ? EMOTE_TAIL_SECONDS : POSTURE_EXIT_SECONDS;
	return event.at - state.started >= event.duration + tail ? undefined : state;
}

/*
================
postureLayers
================
*/
export function postureLayers( state: Posture, now: number, duration: number ): CharacterLayer[] {
	const age = Math.max( 0, now - state.started );
	if ( state.kind === "down" ) {
		const loop: CharacterLayer = { clip: "downwait", time: age, loop: true, weight: 1, lane: "timed" };
		return age < duration ? [ { clip: "down", time: age, loop: false, weight: 1, lane: "event" }, loop ] : [ loop ];
	}
	const entry = state.kind === "emote" ? EMOTE_ENTRY_SECONDS : 0, cursor = Math.max( 0, age - entry );
	const weight = Math.min(
		1,
		entry ? age / entry : 1,
		Math.max( 0, 1 - (cursor - duration) / POSTURE_EXIT_SECONDS )
	);
	return [ {
		clip: state.kind === "emote" ? state.clip : "wakeup",
		time: Math.min( cursor, duration ),
		loop: false,
		weight,
		lane: "event"
	} ];
}

/*
================
posturePlays

postureLayers' layers as plays, by lane: a knock-down's clip and its
wait loop run from its start at full weight; a recovery or an emote
enters over its entry (its clip holds at zero meanwhile), runs to its
duration and leaves over the exit.
================
*/
export function posturePlays( state: Posture, duration: number ): { event: MontagePlay; timed: MontagePlay; } {
	const started = state.started;
	const held: MontagePlay = {
		started,
		hold: 0,
		rate: 1,
		end: NO_CLOCK_END,
		blendIn: 0,
		outAt: Infinity,
		blendOut: 0
	};
	if ( state.kind === "down" ) return { event: held, timed: held };
	const entry = state.kind === "emote" ? EMOTE_ENTRY_SECONDS : 0;
	return {
		event: {
			started,
			hold: entry,
			rate: 1,
			end: duration,
			blendIn: entry,
			outAt: started + entry + duration,
			blendOut: POSTURE_EXIT_SECONDS
		},
		timed: held
	};
}
