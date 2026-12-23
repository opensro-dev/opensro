/*
===========================================================================

particle-graph-facts.test.mjs - what a report says of the graph build

The graph passes build after the renderer has started, and an effect that
begins before them never shows. These tests hold the build open on the
strict fake GPU and read the facts a bug report carries.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { createStrictGpu, GPU_BUFFER_USAGE, GPU_SHADER_STAGE } from "../helpers/strict-gpu.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.GPUBufferUsage = GPU_BUFFER_USAGE;
globalThis.GPUShaderStage = GPU_SHADER_STAGE;
const { createParticleGraphs } = await import( "../../src/engine/runtime/renderer/device/particle-graphs.ts" );

const STORAGE_LIMIT = 1 << 20;

/*
================
heldGraphs

Graphs whose pipelines wait until open is called, or fail with its error.
================
*/
function heldGraphs() {
	const gpu = createStrictGpu(), device = /** @type {any} */ (gpu.device);
	const build = device.createComputePipelineAsync.bind( device );
	let open = /** @type {(error?: Error) => void} */ (() => {});
	const gate = new Promise( resolve => open = resolve );
	device.createComputePipelineAsync = async descriptor => {
		const error = await gate;
		if ( error ) throw error;
		return build( descriptor );
	};
	return { graphs: createParticleGraphs( { device, retire: () => {}, storageLimit: STORAGE_LIMIT } ), open };
}

test("the facts count the effects that began before the graphs were built", async () => {
	const { graphs, open } = heldGraphs();
	graphs.noteEarly();
	graphs.noteEarly();
	const waiting = graphs.facts();
	assert.deepEqual( [ waiting.graphsReady, waiting.graphsEarly ], [ false, 2 ] );
	open();
	await graphs.ready;
	graphs.noteEarly();
	const built = graphs.facts();
	assert.deepEqual( [ built.graphsReady, built.graphsEarly ], [ true, 2 ] );
	assert.ok( Number.isInteger( built.graphsBuildMs ) );
	await new Promise( resolve => setTimeout( resolve, 20 ) );
	assert.equal( graphs.facts().graphsBuildMs, built.graphsBuildMs, "the clock stops with the build" );
});

test("a failed build stays unready and says so", async () => {
	const { graphs, open } = heldGraphs();
	graphs.noteEarly();
	open( new Error( "driver refused" ) );
	await graphs.ready;
	graphs.noteEarly();
	const facts = graphs.facts();
	assert.deepEqual( [ facts.graphsReady, facts.graphsEarly ], [ false, 1 ], "a failed build counts no later effect" );
	assert.equal( graphs.failed(), true );
	assert.equal( graphs.available(), false );
});
