/*
===========================================================================

particle-graph-plans.test.mjs - the particle graph plan store stays bounded

Live 12-06 (entry-B_ElZiBo.js): the renderer failed for players with
"Binding size (268435456) of [Buffer "particle-graph-plans"] is larger than
the maximum storage buffer binding size (134217728)". Every replanned model
brings a new plan image, and the store appended each one and never let any
go. These tests drive the store through the graphs' own entry points and
read the buffers the strict fake GPU saw created.

===========================================================================
*/

import "../helpers/native-source-loader.mjs";
import { createStrictGpu, GPU_BUFFER_USAGE, GPU_SHADER_STAGE } from "../helpers/strict-gpu.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.GPUBufferUsage = GPU_BUFFER_USAGE;
globalThis.GPUShaderStage = GPU_SHADER_STAGE;
const { createParticleGraphs } = await import( "../../src/engine/runtime/renderer/device/particle-graphs.ts" );

// The device's storage binding limit in bytes: room for 16 plans.
const STORAGE_LIMIT = 1 << 16;
// The words of one stand-in plan and state image.
const IMAGE_WORDS = 1024;
// Bytes a word.
const WORD_BYTES = 4;
// Replans in a long session: far more plans than the limit holds.
const REPLANS = 200;
// The plan buffer's label.
const PLAN_LABEL = "particle-graph-plans";

/*
================
deviceOf

The strict fake's device as the WebGPU device it stands in for.
================
*/
const deviceOf = gpu => /** @type {GPUDevice} */ (/** @type {unknown} */ (gpu.device));

/*
================
graphsWithPlanSizes

Graphs on a strict fake whose plan buffer sizes are recorded as created.
================
*/
function graphsWithPlanSizes() {
	const gpu = createStrictGpu(), device = deviceOf( gpu ), sizes = [];
	const createBuffer = device.createBuffer.bind( device );
	device.createBuffer = descriptor => {
		if ( descriptor.label === PLAN_LABEL ) sizes.push( descriptor.size );
		return createBuffer( descriptor );
	};
	const graphs = createParticleGraphs( { device, retire: () => {}, storageLimit: STORAGE_LIMIT } );
	return { graphs, sizes };
}

/*
================
image

A fresh plan image, as a replanned model brings.
================
*/
function image( words = IMAGE_WORDS ) {
	return { plan: new Uint32Array( words ), state: new Uint32Array( IMAGE_WORDS ), horizon: 1 };
}

test("replanned models never grow the plan store past the binding limit", () => {
	const { graphs, sizes } = graphsWithPlanSizes();
	const steady = graphs.create( image(), 0 );
	for ( let i = 0; i < REPLANS; i++ ) {
		const id = graphs.create( image(), 0 );
		graphs.release( id );
		graphs.beginFrame();
	}
	assert.ok( Math.max( ...sizes ) <= STORAGE_LIMIT, `a plan buffer of ${Math.max( ...sizes )} bytes` );
	assert.equal( graphs.stats().planWords, IMAGE_WORDS, "only the steady instance's plan is live" );
	assert.ok( graphs.recordSource( steady, 0, 1 ), "the steady instance survives every compaction" );
	graphs.dispose();
});

test("an image with no room draws nothing and leaves the renderer running", () => {
	const { graphs, sizes } = graphsWithPlanSizes();
	const limitWords = STORAGE_LIMIT / WORD_BYTES;
	graphs.create( image( limitWords - 1 ), 0 );
	const homeless = graphs.create( image( IMAGE_WORDS ), 0 );
	graphs.step( homeless, {
		last: 0,
		target: 1,
		start: 0,
		stop: Infinity,
		keepRoots: false,
		shiftX: 0,
		shiftZ: 0,
		scale: [ 1, 1, 1 ],
		transform: new Float32Array( 16 ),
		job: -1,
		channel: null
	} );
	assert.ok( Math.max( ...sizes ) <= STORAGE_LIMIT );
	assert.equal( graphs.stats().failure, null );
	graphs.release( homeless );
	graphs.dispose();
});
