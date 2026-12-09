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
import { lineSampleTime, lineWeight } from "./actor-clock";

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
	// Its fade's line, made once (outgoingClock).
	line?: LayerClock;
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
	// The entering clip's line, made once per blend (incomingClock).
	line?: LayerClock;
}

/*
================
outgoingClock

The line an outgoing layer follows, anchored where it was replaced
(started): its time runs on at its rate, its weight falls to zero at ends.
Made once per fade, as an Unreal montage instance lives for its whole
blend out (FAnimMontageInstance); the layer's time and weight are read
from it (lineSampleTime, lineWeight).
================
*/
function outgoingClock( row: Outgoing, started: number ): LayerClock {
	if ( row.line ) return row.line;
	const rate = row.layer.rate ?? 1;
	return row.line = {
		at: started,
		time: row.layer.time,
		rate,
		weight: row.layer.weight,
		weightRate: -row.layer.weight / (row.ends - started),
		end: NO_CLOCK_END
	};
}

/*
================
outgoingAt
================
*/
function outgoingAt( state: LocomotionBlend, now: number ): Outgoing[] {
	return state.outgoing.filter( row => row.ends > now ).map( row => {
		const line = outgoingClock( row, state.started );
		return {
			ends: row.ends,
			layer: { ...row.layer, time: lineSampleTime( line, now ), weight: lineWeight( line, now ), clock: line }
		};
	} );
}

/*
================
incomingClock

The line the entering layer follows, anchored at its start: its time from
zero at its rate, its weight up its entry ramp (full at once without
one). Made once per blend.
================
*/
function incomingClock( state: LocomotionBlend ): LayerClock {
	// The actor's stride retimes the rate and a settled walk drops the ramp
	// in place (actor-motion.ts); either makes the line again.
	const rate = state.rate ?? 1, weightRate = state.enter ? 1 / state.enter : 0, line = state.line;
	if ( line && line.at === state.started && line.rate === rate && line.weightRate === weightRate ) return line;
	return state.line = {
		at: state.started,
		time: 0,
		rate,
		weight: state.enter ? 0 : 1,
		weightRate,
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
	const line = incomingClock( state ), weight = lineWeight( line, now );
	// An installation carries no pose until its entry blend gives it weight, and
	// outgoing rows are already filtered the same way. Publishing it a frame early
	// adds a phantom installation with its own cursor and sound lane.
	if ( weight <= 0 ) return null;
	return {
		...(state.rate === undefined || state.rate === 1 ? {} : { rate: state.rate }),
		clip: state.clip,
		time: lineSampleTime( line, now ),
		loop: state.loop,
		weight,
		lane: "timed",
		activation: state.activation,
		clock: line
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
