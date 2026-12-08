/*
===========================================================================

particle-graph-plans.test.mjs - the particle graph plan store stays bounded

Live 12-06 (entry-B_ElZiBo.js): the renderer failed for players with
"Binding size (268435456) of [Buffer "particle-graph-plans"] is larger than
the maximum storage buffer binding size (134217728)". Every replanned model
brings a new plan image, and the store appended each one and never let any
go. These tests drive the store through the graphs' own entry points and
read the buffers the strict fake GPU saw created and the bytes written to
them.

Party hunt 12-08: shedding every released plan at once rewrote the whole
store about every 3 s, and its regrowth wrote it again; those bursts
stalled queue writes 100-330 ms. A plan no instance uses now idles in
the store until idle plans pass a budget.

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

// A device limit with room for far more than the idle budget of plans.
const LARGE_STORAGE_LIMIT = 1 << 27;
// Casts of one skill between pulls.
const CASTS = 50;
// Plans larger than the store's first size, so live plans outgrow it.
const LARGE_IMAGE_WORDS = 1 << 16;
// Plans kept in use through the replans.
const LIVE_PLANS = 2;

/*
================
graphsWithPlanSizes

Graphs on a strict fake whose plan buffer sizes are recorded as created,
and the bytes written to plan buffers counted.
================
*/
function graphsWithPlanSizes( storageLimit = STORAGE_LIMIT ) {
	const gpu = createStrictGpu(), device = deviceOf( gpu ), sizes = [], plansWritten = { bytes: 0 };
	const createBuffer = device.createBuffer.bind( device );
	device.createBuffer = descriptor => {
		if ( descriptor.label === PLAN_LABEL ) sizes.push( descriptor.size );
		return createBuffer( descriptor );
	};
	const writeBuffer = device.queue.writeBuffer.bind( device.queue );
	device.queue.writeBuffer = ( buffer, offset, data, dataOffset, size ) => {
		if ( buffer.label === PLAN_LABEL ) {
			const unit = ArrayBuffer.isView( data ) && "BYTES_PER_ELEMENT" in data ?
				Number( data.BYTES_PER_ELEMENT ) :
				1;
			plansWritten.bytes += size !== undefined ? size * unit : data.byteLength - (dataOffset ?? 0) * unit;
		}
		return writeBuffer( buffer, offset, data, dataOffset, size );
	};
	const graphs = createParticleGraphs( { device, retire: () => {}, storageLimit } );
	return { graphs, sizes, plansWritten };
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

test("a skill cast again names its idle plan without an upload", () => {
	const { graphs, sizes, plansWritten } = graphsWithPlanSizes( LARGE_STORAGE_LIMIT );
	const steady = graphs.create( image(), 0 ), skill = image();
	const first = graphs.create( skill, 0 );
	graphs.release( first );
	graphs.beginFrame();
	const written = plansWritten.bytes, buffers = sizes.length;
	for ( let i = 0; i < CASTS; i++ ) {
		const cast = graphs.create( skill, 0 );
		graphs.release( cast );
		graphs.beginFrame();
	}
	assert.equal( plansWritten.bytes - written, 0, "no plan bytes written for a cast skill" );
	assert.equal( sizes.length, buffers, "no plan store rebuilt" );
	assert.equal( graphs.stats().planWords, IMAGE_WORDS, "only the steady instance's plan is in use" );
	assert.ok( graphs.recordSource( steady, 0, 1 ) );
	graphs.dispose();
});

test("shedding idle plans leaves room for the next new plan", () => {
	const { graphs, sizes } = graphsWithPlanSizes( LARGE_STORAGE_LIMIT );
	const live = [];
	for ( let i = 0; i < LIVE_PLANS; i++ ) live.push( graphs.create( image( LARGE_IMAGE_WORDS ), 0 ) );
	let sheds = 0;
	for ( let i = 0; i < REPLANS; i++ ) {
		const before = sizes.length;
		graphs.beginFrame();
		const after = sizes.length;
		graphs.release( graphs.create( image( LARGE_IMAGE_WORDS ), 0 ) );
		if ( after === before ) continue;
		sheds++;
		assert.equal( sizes.length, after, `replan ${i}: the first new plan after shedding regrew the store` );
	}
	assert.ok( sheds > 0, "idle plans were shed" );
	for ( const id of live ) assert.ok( graphs.recordSource( id, 0, 1 ) );
	graphs.dispose();
});
