/*
===========================================================================

gpu-pose-layers.test.mjs - which pose layers the GPU skeleton pass counts

A layer is sampled only when it can contribute: a weight now, or a clock
that ramps one in. Past MAX_GPU_LAYERS the faintest are left out, never the
pose: a chase stacks a fade per run/stand reversal, and a refused pose drew
its bind pose.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createGpuSampleRequest, gpuPoseRefusal, gpuPoseSample, MAX_GPU_LAYERS } = await import(
	"../../src/engine/foundation/animation/gpu-pose-layers.ts"
);

// One clip every layer plays; the refusal reads only its identity.
const CLIP = { name: "run", duration: 1, channels: [] };
// A clock whose weight has reached zero and keeps falling (a spent fade).
const SPENT = { at: 0, time: 0, rate: 1, weight: 0, weightRate: -4, end: 0.25 };

/*
================
layer
================
*/
/** @returns {import("../../src/engine/foundation/animation/gpu-pose-layers").PoseLayer} */
function layer( weight, clock ) {
	return { clip: CLIP, time: 0, weight, lane: "event", loop: true, clock };
}

test("a clocked layer faded to zero is left out of the GPU sample", () => {
	const layers = [ layer( 1, undefined ), layer( 0, SPENT ), layer( 0, SPENT ) ];
	const sample = gpuPoseSample( layers, createGpuSampleRequest( CLIP ) );
	assert.deepEqual( sample.layers.map( slot => slot.weight ), [ 1 ] );
});

test("a pose past the GPU layer limit is sampled from its heaviest layers, not refused", () => {
	// A chase's pile of run and stand fades: twelve live layers, weights 0.01 .. 0.12.
	const layers = Array.from( { length: MAX_GPU_LAYERS + 4 }, ( _, i ) => layer( (i + 1) / 100, undefined ) );
	assert.equal( gpuPoseRefusal( layers, new Map(), false ), null );
	const sample = gpuPoseSample( layers, createGpuSampleRequest( CLIP ) );
	assert.equal( sample.layers.length, MAX_GPU_LAYERS );
	assert.deepEqual( sample.layers.map( slot => slot.weight ), layers.slice( 4 ).map( row => row.weight ) );
});

test("a pose that samples nothing is refused, unless its model rests in its bind pose", () => {
	assert.equal( gpuPoseRefusal( [], new Map(), false ), "no clip" );
	assert.equal( gpuPoseRefusal( [], new Map(), true ), null );
	// A clip the pass cannot sample is still named on a model that rests.
	const refusal = gpuPoseRefusal( [ layer( 1, undefined ) ], new Map( [ [ CLIP, "cubic" ] ] ), true );
	assert.equal( refusal, "clip not on gpu: cubic" );
});
