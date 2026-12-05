/*
===========================================================================

gpu-pose-layers.test.mjs - which pose layers the GPU skeleton pass counts

A layer counts toward MAX_GPU_LAYERS only when it can contribute: a weight
now, or a clock that ramps one in. A clocked layer that has faded out stays
in the pose's list (its producer keeps the line) but must not count, or a
chase's spent crossfades refuse the pose.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { gpuPoseRefusal, MAX_GPU_LAYERS } = await import(
	"../../src/engine/foundation/animation/gpu-pose-layers.ts"
);

// One clip every layer plays; the refusal reads only its identity.
const CLIP = { name: "run", duration: 1, channels: [] };
// A clock whose weight has reached zero and keeps falling (a spent fade).
const SPENT = { at: 0, time: 0, rate: 1, weight: 0, weightRate: -4, end: 0.25 };
// A clock whose weight ramps in from zero (a crossfade starting).
const RISING = { at: 0, time: 0, rate: 1, weight: 0, weightRate: 4, end: 0.25 };

/*
================
layer
================
*/
function layer( weight, clock ) {
	return { clip: CLIP, time: 0, weight, lane: "event", loop: true, clock };
}

test("a clocked layer faded to zero does not count toward the GPU layer limit", () => {
	const live = Array.from( { length: MAX_GPU_LAYERS }, () => layer( 1 / MAX_GPU_LAYERS, undefined ) );
	const spent = Array.from( { length: 3 }, () => layer( 0, SPENT ) );
	assert.equal( gpuPoseRefusal( [ ...live, ...spent ], new Map(), 1 ), null );
});

test("a clocked layer ramping in from zero counts, so one past the limit is refused", () => {
	const live = Array.from( { length: MAX_GPU_LAYERS }, () => layer( 1 / MAX_GPU_LAYERS, undefined ) );
	assert.equal( gpuPoseRefusal( [ ...live, layer( 0, RISING ) ], new Map(), 1 ), "layers" );
});
