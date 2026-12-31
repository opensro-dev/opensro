/*
===========================================================================

particle-graph-state-staging.test.mjs - creating a particle graph
instance uploads its image's initial state with the instance's random
cursor patched in. The queue copies the words as writeBuffer is called,
so one reusable staging array serves every creation; a fresh slice of
the state template per instance was thousands of identical allocations
(up to ~600 KB each) in the 2026-12-07 heap window.

===========================================================================
*/

import "../helpers/native-source-loader.mjs";
import { createStrictGpu, GPU_BUFFER_USAGE, GPU_SHADER_STAGE } from "../helpers/strict-gpu.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.GPUBufferUsage = GPU_BUFFER_USAGE;
globalThis.GPUShaderStage = GPU_SHADER_STAGE;
const { createParticleGraphs } = await import( "../../src/engine/runtime/renderer/device/particle-graphs.ts" );
const { ST_INDEX } = await import( "../../src/engine/foundation/animation/particle-graph-image.ts" );

// Room for the plans and states these fixtures use.
const STORAGE_LIMIT = 1 << 20;
// State words of the small fixture image; distinct from its plan words
// so the writes are told apart by length.
const STATE_WORDS = 16;
// State words of the larger image created after the small ones.
const LARGE_STATE_WORDS = 64;

/*
================
deviceOf

The strict fake's device as the WebGPU device it stands in for.
================
*/
const deviceOf = gpu => /** @type {GPUDevice} */ (/** @type {unknown} */ (gpu.device));

/*
================
recordingGraphs

Graphs on a strict fake whose queue writes are recorded: a snapshot of
the words at call time (a later creation may reuse the staging array)
and the backing array's identity.
================
*/
function recordingGraphs() {
	const gpu = createStrictGpu(), device = deviceOf( gpu ), writes = [];
	device.queue.writeBuffer = ( buffer, offset, data ) => {
		if ( !ArrayBuffer.isView( data ) ) return;
		const view = /** @type {Uint32Array} */ (data);
		writes.push( { buffer, offset, words: Array.from( view ), backing: view.buffer } );
	};
	const graphs = createParticleGraphs( { device, retire: () => {}, storageLimit: STORAGE_LIMIT } );
	return { graphs, writes };
}

/*
================
image

A plan image whose state words are recognizable: 100, 101, ... so a
patched cursor word stands out.
================
*/
function image( stateWords ) {
	return {
		plan: new Uint32Array( 8 ),
		state: Uint32Array.from( { length: stateWords }, ( _, i ) => 100 + i ),
		horizon: 1
	};
}

test("creating instances uploads the initial state from one staging array", () => {
	const { graphs, writes } = recordingGraphs();
	const small = image( STATE_WORDS );
	const first = graphs.create( small, 777 );
	const second = graphs.create( small, 888 );
	const states = writes.filter( write => write.words.length === STATE_WORDS );
	assert.equal( states.length, 2, "one state upload per creation" );
	assert.equal( states[0].words[ST_INDEX], 777, "the first cursor is patched in" );
	assert.equal( states[1].words[ST_INDEX], 888, "the second cursor is patched in" );
	for ( let i = 0; i < STATE_WORDS; i++ ) {
		if ( i !== ST_INDEX ) assert.equal( states[1].words[i], 100 + i, `word ${i} comes from the template` );
	}
	assert.equal( states[1].backing, states[0].backing, "one staging array serves every creation" );
	assert.notEqual( second, first, "instances stay independent" );
	graphs.dispose();
});

test("the staging array grows for a larger state and stays correct", () => {
	const { graphs, writes } = recordingGraphs();
	graphs.create( image( STATE_WORDS ), 5 );
	graphs.create( image( LARGE_STATE_WORDS ), 6 );
	const large = writes.filter( write => write.words.length === LARGE_STATE_WORDS );
	assert.equal( large.length, 1, "the larger state uploads once" );
	assert.equal( large[0].words[ST_INDEX], 6, "its cursor is patched in" );
	assert.equal(
		large[0].words[LARGE_STATE_WORDS - 1],
		100 + LARGE_STATE_WORDS - 1,
		"the tail comes from the template"
	);
	graphs.dispose();
});

test("particle storage follows demand and drops only an idle suffix after submission", async () => {
	const { createStatePages } = await import( "../../src/engine/runtime/renderer/device/particle-graph-pages.ts" );
	const gpu = createStrictGpu(), device = deviceOf( gpu );
	const pages = createStatePages( device, 64 << 20 );
	const first = pages.first();
	assert.equal( first.words * 4, 4 << 20 );
	const [page, offset] = pages.allocate( image( STATE_WORDS ), 1 );
	assert.equal( first, page );
	const large = { ...image( STATE_WORDS ), state: new Uint32Array( (2 << 20) + 1 ) };
	const [second, at] = pages.allocate( large, 2 );
	assert.equal( second.words, large.state.length, "a large single graph fits immediately" );
	const release = ( page, offset, words ) => pages.release( /** @type {any} */ ({ page, offset, words }) );
	release( first, offset, STATE_WORDS );
	for ( let i = 0; i < 700; i++ ) pages.settle();
	assert.equal( pages.index( second ), 1, "live draw indices remain stable" );
	release( second, at, large.state.length );
	assert.equal( pages.pages.length, 2 );
	pages.settle();
	assert.equal( pages.pages.length, 2, "a brief pause reuses storage" );
	const [reused, start] = pages.allocate( image( STATE_WORDS ), 3 );
	assert.equal( reused, first );
	for ( let i = 0; i < 700; i++ ) pages.settle();
	assert.equal( pages.pages.length, 1 );
	release( first, start, STATE_WORDS );
	for ( let i = 0; i < 700; i++ ) pages.settle();
	assert.equal( pages.pages.length, 0 );
	assert.equal( pages.first().words, first.words );
	pages.dispose();
});
