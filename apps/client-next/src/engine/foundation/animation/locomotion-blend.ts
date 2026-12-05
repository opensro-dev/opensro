/*
===========================================================================

locomotion-blend.ts - the walk, run and stand crossfades of a moving actor

Owns the locomotion clip an actor plays and the clips it leaves: the new
clip enters over a short ramp while each one it replaces fades out by its
own deadline (8E5DD0/8E6ED0). Every layer it publishes carries the line
its time and weight follow (LayerClock), so a steady walker or a fade in
progress runs on the GPU from the render clock with no new sample.

===========================================================================
*/
import type { CharacterLayer, LayerClock } from "@/engine/contracts/character";
import { animationActivation, type AnimationActivation } from "./animation-activation";
import { NO_CLOCK_END } from "./gpu-pose-layers";

// 8E5DD0/8E6ED0: run enters over 100 ms, walk over 200 ms, and each
// outgoing motion keeps its own 200 ms exit deadline.
const RUN_ENTER_SECONDS = .1;
const WALK_ENTER_SECONDS = .2;
const EXIT_SECONDS = .2;

/*
================
Outgoing

A replaced layer as it was when replaced, and when its fade ends.
================
*/
interface Outgoing {
	readonly layer: CharacterLayer;
	readonly ends: number;
}

/*
================
LocomotionBlend
================
*/
export interface LocomotionBlend {
	rate?: number;
	clip: string;
	started: number;
	loop: boolean;
	enter: number;
	outgoing: readonly Outgoing[];
	activation: AnimationActivation;
}

/*
================
outgoingClock

The line an outgoing layer follows: its time runs on from where it was
replaced, its weight falls to zero at ends.
================
*/
function outgoingClock( row: Outgoing, started: number, now: number ): LayerClock {
	const rate = row.layer.rate ?? 1, span = row.ends - started;
	return {
		at: now,
		time: row.layer.time + (now - started) * rate,
		rate,
		weight: row.layer.weight * (row.ends - now) / span,
		weightRate: -row.layer.weight / span,
		end: NO_CLOCK_END
	};
}

/*
================
outgoingAt
================
*/
function outgoingAt( state: LocomotionBlend, now: number ): Outgoing[] {
	const age = Math.max( 0, now - state.started );
	return state.outgoing.filter( row => row.ends > now ).map( row => ({
		ends: row.ends,
		layer: {
			...row.layer,
			time: row.layer.time + age * (row.layer.rate ?? 1),
			weight: row.layer.weight * Math.max( 0, (row.ends - now) / (row.ends - state.started) ),
			clock: outgoingClock( row, state.started, now )
		}
	}) );
}

/*
================
incomingClock

The line the entering layer follows: its time from its start at its
rate, its weight up its entry ramp (full at once without one).
================
*/
function incomingClock( state: LocomotionBlend, now: number ): LayerClock {
	const rate = state.rate ?? 1, age = now - state.started;
	return {
		at: now,
		time: age * rate,
		rate,
		weight: state.enter ? age / state.enter : 1,
		weightRate: state.enter ? 1 / state.enter : 0,
		end: NO_CLOCK_END
	};
}

/*
================
incomingAt
================
*/
function incomingAt( state: LocomotionBlend, now: number ): CharacterLayer | null {
	if ( !state.clip ) return null;
	const age = Math.max( 0, now - state.started ), weight = state.enter ? Math.min( 1, age / state.enter ) : 1;
	// An installation carries no pose until its entry blend gives it weight, and
	// outgoing rows are already filtered the same way. Publishing it a frame early
	// adds a phantom installation with its own cursor and sound lane.
	if ( weight <= 0 ) return null;
	return {
		...(state.rate === undefined || state.rate === 1 ? {} : { rate: state.rate }),
		clip: state.clip,
		time: age * (state.rate ?? 1),
		loop: state.loop,
		weight,
		lane: "timed",
		activation: state.activation,
		clock: incomingClock( state, now )
	};
}

/*
================
stopLocomotion
================
*/
export function stopLocomotion( previous: LocomotionBlend | undefined, now: number ): LocomotionBlend | undefined {
	if ( !previous ) return undefined;
	const outgoing = outgoingAt( previous, now ), incoming = incomingAt( previous, now );
	if ( incoming ) outgoing.push( { layer: incoming, ends: now + EXIT_SECONDS } );
	return { ...previous, clip: "", started: now, outgoing };
}

/*
================
locomotionLayers

Reversing again must not restart earlier exits and grow the mixer
indefinitely.
================
*/
export function locomotionLayers( state: LocomotionBlend, now: number ): CharacterLayer[] {
	if ( !state.outgoing.length ) {
		const incoming = incomingAt( state, now );
		return incoming ? [ incoming ] : [];
	}
	state.outgoing = state.outgoing.filter( row => row.ends > now );
	const layers = outgoingAt( state, now ).map( row => row.layer ), incoming = incomingAt( state, now );
	if ( incoming ) layers.push( incoming );
	return layers;
}

/*
================
changeLocomotion
================
*/
export function changeLocomotion(
	previous: LocomotionBlend | undefined,
	clip: string,
	loop: boolean,
	now: number,
	role: string,
	restart = false
): LocomotionBlend {
	if ( !restart && previous && previous.clip === clip && previous.loop === loop ) return previous;
	const outgoing = previous ? outgoingAt( previous, now ) : [],
		incoming = previous ? incomingAt( previous, now ) : null;
	if ( incoming ) outgoing.push( { layer: incoming, ends: now + EXIT_SECONDS } );
	return {
		clip,
		loop,
		started: now,
		enter: outgoing.length ? (role === "run" ? RUN_ENTER_SECONDS : WALK_ENTER_SECONDS) : 0,
		outgoing,
		activation: animationActivation( now )
	};
}
