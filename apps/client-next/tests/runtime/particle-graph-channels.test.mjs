/*
===========================================================================

particle-graph-channels.test.mjs - each graph step's holder comes from its
own pass

Every characters pass (the world, the HUD portrait, the party portraits,
the dolls) composes its socket jobs in its own channel and faces its own
camera. The graph executor is shared by all of them: a job number means
nothing without the channel that named it, and a view header written by
one pass must not turn another pass's rows. The portrait pass queued its
steps after the world's, so a shared channel drew the world's weapon glows
from the portrait's jobs, far from the sword.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { createStrictGpu, GPU_BUFFER_USAGE, GPU_SHADER_STAGE } from "../helpers/strict-gpu.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.GPUBufferUsage = GPU_BUFFER_USAGE;
globalThis.GPUShaderStage = GPU_SHADER_STAGE;
const { createParticleGraphs } = await import( "../../src/engine/runtime/renderer/device/particle-graphs.ts" );

// A storage budget far above what two tiny instances need.
const STORAGE_LIMIT = 1 << 20;
// The words of the stand-in plan and state images.
const IMAGE_WORDS = 64;
// The job number both passes name: equal on purpose.
const SHARED_JOB = 3;

/*
================
graphStep

One frame's step of an instance on socket job job of channel.
================
*/
function graphStep( job, channel ) {
	return {
		last: 0,
		target: 1,
		start: 0,
		stop: Infinity,
		keepRoots: false,
		shiftX: 0,
		shiftZ: 0,
		scale: [ 1, 1, 1 ],
		transform: new Float32Array( 16 ),
		job,
		channel
	};
}

/*
================
deviceOf

The strict fake's device as the WebGPU device it stands in for: it
implements every call the graphs make, not the whole interface.
================
*/
const deviceOf = gpu => /** @type {GPUDevice} */ (/** @type {unknown} */ (gpu.device));

test("each graph step copies its holder from the channel that queued it", async () => {
	const gpu = createStrictGpu();
	const graphs = createParticleGraphs( { device: deviceOf( gpu ), retire: () => {}, storageLimit: STORAGE_LIMIT } );
	await graphs.ready;
	const image = { plan: new Uint32Array( IMAGE_WORDS ), state: new Uint32Array( IMAGE_WORDS ), horizon: 1 };
	const world = graphs.create( image, 0 ), portrait = graphs.create( image, 0 );
	const copies = [];
	const channel = name => ({
		copyWorld: ( _encoder, job ) => {
			copies.push( [ name, job ] );
			return true;
		}
	});
	graphs.step( world, graphStep( SHARED_JOB, channel( "world" ) ) );
	graphs.step( portrait, graphStep( SHARED_JOB, channel( "portrait" ) ) );
	graphs.encode( deviceOf( gpu ).createCommandEncoder() );
	assert.deepEqual( copies, [ [ "world", SHARED_JOB ], [ "portrait", SHARED_JOB ] ] );
	graphs.dispose();
});

test("every pass claims its own view header", () => {
	const gpu = createStrictGpu();
	const graphs = createParticleGraphs( { device: deviceOf( gpu ), retire: () => {}, storageLimit: STORAGE_LIMIT } );
	const world = graphs.claimView(), portrait = graphs.claimView();
	assert.notEqual( world, portrait, "two passes never share a camera" );
	graphs.releaseView( portrait );
	assert.equal( graphs.claimView(), portrait, "a returned header is reused" );
	graphs.dispose();
});
