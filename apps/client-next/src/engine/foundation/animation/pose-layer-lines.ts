/*
===========================================================================

pose-layer-lines.ts - a pose's requested layers, read, checked and compared

A retained pose (animation-pose.ts) takes a layer request every frame and
must decide, without allocating, whether it is a new revision. This module
owns that decision's pure half: reading one requested layer into reused
storage (refusing one outside the pose's contract), folding its time into
the clip, and comparing it with the layer the pose already holds, both as
a value (sameLayer) and as a clocked line (sameLine, drifted). It holds no
pose state.

===========================================================================
*/
import type { CharacterClip, CharacterLayer, LayerClock } from "@/engine/contracts/character";
import type { PoseLayer } from "./gpu-pose-layers";

// An effect's age is a difference of clocks in seconds. A loop boundary
// can land a few ulps before birth. Only forgive sub-nanosecond noise.
const BIRTH_ROUNDOFF_SECONDS = 1e-9;
// The name a refused layer request's error carries (invalidAnimationLayer).
const INVALID_LAYER_ERROR = "InvalidAnimationLayer";
// How far, in seconds of clip time or units of weight, a later frame's
// clocked layer may lie off the line its pose holds and still be on it:
// a producer recomputes its line every frame, so the two differ by f64
// rounding (1e-12), never by a frame (1e-3).
const CLOCK_EPSILON = 1e-6;

/*
================
LayerRequest

One requested layer before resolution: a layer of the request, or the
single clip evaluate names (full weight, timed lane).
================
*/
export type LayerRequest = {
	clip: string;
	time: number;
	weight: number;
	lane: PoseLayer["lane"];
	loop: boolean;
	clock: LayerClock | undefined;
};

/*
================
createLayerRequest
================
*/
export function createLayerRequest(): LayerRequest {
	return { clip: "", time: 0, weight: 1, lane: "timed", loop: true, clock: undefined };
}

/*
================
invalidAnimationLayer / isInvalidAnimationLayer

A layer request outside the pose's contract (a missing layer, a time or
weight out of range, an unknown lane). It is thrown before anything is
published, so the retained pose stays whole; the caller decides what one
bad actor costs (character-poses.ts evaluateGuarded). Told apart by its
name, not its text.
================
*/
export function invalidAnimationLayer(): Error {
	const error = new Error( "Invalid animation layer" );
	error.name = INVALID_LAYER_ERROR;
	return error;
}
export function isInvalidAnimationLayer( error: unknown ): boolean {
	return error instanceof Error && error.name === INVALID_LAYER_ERROR;
}

/*
================
readLayerRequest

The i-th layer evaluate asked for, into into; throws on an invalid one.
Every pose evaluates every frame, so nothing here allocates.
================
*/
export function readLayerRequest(
	into: LayerRequest,
	layers: readonly CharacterLayer[] | undefined,
	i: number,
	single: LayerRequest
) {
	const source = layers?.[i];
	if ( layers && !source ) throw invalidAnimationLayer();
	const from = source ?? single;
	into.clip = from.clip;
	into.time = from.time < 0 && from.time >= -BIRTH_ROUNDOFF_SECONDS ? 0 : from.time;
	into.weight = from.weight;
	into.lane = from.lane;
	into.loop = from.loop;
	into.clock = from.clock;
	if (
		!Number.isFinite( into.time ) || into.time < 0 || !Number.isFinite( into.weight ) ||
		into.weight < 0 || into.weight > 1 || (into.lane !== "event" && into.lane !== "timed")
	) throw invalidAnimationLayer();
}

/*
================
clipTime

A layer's time within clip: wrapped when it loops, held at the end when it
does not; zero for a missing or empty clip.
================
*/
export function clipTime( clip: CharacterClip | undefined, time: number, loop: boolean ): number {
	if ( !clip?.duration ) return 0;
	return loop ? time % clip.duration : Math.min( time, clip.duration );
}

/*
================
sameLayer

Whether b is the layer a already holds, for the pose revision: the same
clip at the same effective time, with the same weight and lane. The
times compared are clipTime's output, which has already folded loop in
(wrapped or clamped), so loop itself is not compared: at an equal
effective time the sampled pose is identical however the flag is set,
and wherever loop would change the pose it changes the effective time
first. The frozen evaluator (tests/fixtures, #5917) defines this flag
exactly so. Lines are stricter: sameLine keeps its loop term, because
a clocked line's future reads do depend on how its time wraps.
================
*/
export function sameLayer( a: PoseLayer | undefined, b: PoseLayer ): boolean {
	return !!a && a.clip === b.clip && a.time === b.time && a.weight === b.weight && a.lane === b.lane &&
		sameLine( a, b );
}

/*
================
sameLine

Whether b runs on the line a holds (LayerClock): the same clip, lane,
loop, rates and end, and b's clock read back to a's frame gives a's
time and weight. Two unclocked layers are on one line only when equal
(sameLayer compares them); a clock and none never are.
================
*/
export function sameLine( a: PoseLayer, b: PoseLayer ): boolean {
	const from = a.clock, to = b.clock;
	if ( !from || !to ) return from === to;
	if ( from === to ) return true;
	if (
		a.clip !== b.clip || a.lane !== b.lane || a.loop !== b.loop || from.rate !== to.rate ||
		from.weightRate !== to.weightRate || from.end !== to.end
	) return false;
	const span = to.at - from.at;
	return Math.abs( from.time + from.rate * span - to.time ) <= CLOCK_EPSILON &&
		Math.abs( from.weight + from.weightRate * span - to.weight ) <= CLOCK_EPSILON;
}

/*
================
drifted

Whether layer i of the request left the line the resolved layer holds:
for unclocked layers, any change does.
================
*/
export function drifted( resolved: PoseLayer | undefined, candidate: PoseLayer ): boolean {
	if ( !resolved ) return true;
	if ( !resolved.clock ) return !sameLayer( resolved, candidate );
	return resolved.clip !== candidate.clip || !sameLine( resolved, candidate );
}

/*
================
copyLayer

Copies layer into the slot at i of into, reusing its object.
================
*/
export function copyLayer( into: PoseLayer[], i: number, layer: PoseLayer ) {
	const slot = into[i];
	if ( !slot ) {
		into[i] = { ...layer };
		return;
	}
	slot.clip = layer.clip;
	slot.time = layer.time;
	slot.weight = layer.weight;
	slot.lane = layer.lane;
	slot.loop = layer.loop;
	slot.clock = layer.clock;
}
