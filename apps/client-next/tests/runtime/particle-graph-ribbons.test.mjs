/*
===========================================================================

particle-graph-ribbons.test.mjs - the ribbon pass uploads the rows it wrote

2026-12-08, main after #6058: every browser refused the ribbon pass at
character select with "Failed to execute 'writeBuffer' on 'GPUQueue':
Number of bytes to write is too large". The page's row words were passed
to the upload before closing them (rows plus the draw's descriptors) grew
the array, so the upload named more words than the old array held. The
strict fake checks a write's range as the browser does; this test drives
a ribbon draw whose rows and descriptor outgrow the first array.

===========================================================================
*/

import "../helpers/native-source-loader.mjs";
import { createStrictGpu, GPU_BUFFER_USAGE, GPU_SHADER_STAGE } from "../helpers/strict-gpu.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.GPUBufferUsage = GPU_BUFFER_USAGE;
globalThis.GPUShaderStage = GPU_SHADER_STAGE;
const { createParticleGraphs } = await import( "../../src/engine/runtime/renderer/device/particle-graphs.ts" );

// The device's storage binding limit in bytes.
const STORAGE_LIMIT = 1 << 20;
// The words of the stand-in plan and state image.
const IMAGE_WORDS = 64;
// Rows of one ribbon draw. One row (with the 4-word header) fills the first
// 32-word row array exactly, so the draw's descriptor has to grow it.
const ROWS = 1;
// Points a row.
const POINTS = 4;
// Floats a view matrix.
const MATRIX_FLOATS = 16;
// Bytes a ribbon vertex target holds: generous room for every strip.
const TARGET_BYTES = 1 << 16;

/*
================
deviceOf

The strict fake's device as the WebGPU device it stands in for.
================
*/
const deviceOf = gpu => /** @type {GPUDevice} */ (/** @type {unknown} */ (gpu.device));

/*
================
ribbonRequest

One graph ribbon draw of ROWS rows on instance, with width and colour
tables, so its descriptor follows the rows in the upload.
================
*/
function ribbonRequest( instance ) {
	return {
		emitter: 0,
		spline: false,
		points: POINTS,
		ribbon: { lifetime: 1, loop: false, widths: [ 1, 1 ], fps: 30, colors: [ 1, 1, 1, 1 ], colorFps: 30 },
		rows: ROWS,
		instances: new Int32Array( ROWS ).fill( instance ),
		fractions: new Float32Array( ROWS ),
		times: new Float32Array( ROWS ),
		opacities: new Float32Array( ROWS ).fill( 1 ),
		view: new Float32Array( MATRIX_FLOATS )
	};
}

test("a ribbon draw whose rows outgrow the first array uploads them whole", async () => {
	const gpu = createStrictGpu(), device = deviceOf( gpu );
	const graphs = createParticleGraphs( { device, retire: () => {}, storageLimit: STORAGE_LIMIT } );
	await graphs.ready;
	assert.ok( graphs.available(), "both passes built" );
	const image = { plan: new Uint32Array( IMAGE_WORDS ), state: new Uint32Array( IMAGE_WORDS ), horizon: 1 };
	const instance = graphs.create( image, 0 );
	const target = device.createBuffer( {
		label: "ribbon-vertices",
		size: TARGET_BYTES,
		usage: GPU_BUFFER_USAGE.COPY_DST
	} );
	graphs.ribbon( ribbonRequest( instance ), target, 0 );
	const encoder = device.createCommandEncoder( { label: "frame" } );
	graphs.encode( encoder );
	device.queue.submit( [ encoder.finish() ] );
	graphs.dispose();
});
