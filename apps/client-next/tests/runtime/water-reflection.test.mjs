/*
===========================================================================

water-reflection.test.mjs - mirror geometry and GPU target lifetime

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createStrictGpu, GPU_BUFFER_USAGE, GPU_TEXTURE_USAGE } from "../helpers/strict-gpu.mjs";
const { waterReflectionMatrix, waterTextureProjection } = await import(
	"../../src/engine/foundation/rendering/water-reflection.ts"
);
const { createWaterReflection } = await import( "../../src/engine/runtime/renderer/device/water-reflection.ts" );
const { createRetirement } = await import( "../../src/engine/runtime/renderer/device/retirement.ts" );
const { identity, viewProjection } = await import( "../../src/engine/foundation/rendering/world-math.ts" );
globalThis.GPUBufferUsage = GPU_BUFFER_USAGE;
globalThis.GPUTextureUsage = GPU_TEXTURE_USAGE;

test("reflection remembers format changes while absent and recreates live targets only when needed", () => {
	const formats = [], retired = [];
	const device = {
		createBuffer: () => ({ destroy() {} }),
		queue: { writeBuffer() {} },
		createTexture( descriptor ) {
			formats.push( descriptor.format );
			return { createView: () => ({ format: descriptor.format }), destroy() {} };
		}
	};
	const water = createWaterReflection( /** @type {any} */ (device), "bgra8unorm", value => retired.push( value ) );
	try {
		assert.equal( water.reformat( "rgba16float" ), false );
		assert.deepEqual( formats, [], "a format preference alone allocates nothing" );
		water.update( identity(), 0, true, 0 );
		assert.deepEqual( formats, [ "rgba16float", "depth24plus" ] );
		const first = water.view();
		assert.equal( water.reformat( "rgba16float" ), false );
		assert.equal( water.view(), first );
		assert.equal( water.reformat( "bgra8unorm" ), true );
		assert.notEqual( water.view(), first );
		assert.equal( retired.length, 1 );
		water.update( undefined, 0, true, 0 );
		assert.equal( water.reformat( "rgba16float" ), false );
		water.update( identity(), 0, true, 0 );
		water.update( undefined, 0, true, 0 );
		assert.equal( water.reformat( "bgra8unorm" ), false );
		water.update( identity(), 0, true, 0 );
		assert.deepEqual( formats, [
			"rgba16float",
			"depth24plus",
			"bgra8unorm",
			"rgba16float",
			"depth24plus",
			"bgra8unorm",
			"depth24plus"
		] );
	} finally {
		water.dispose();
	}
});

test("capture matches native mirrored orbit and leaves the underwater camera unchanged", () => {
	for ( const fov of [ .8, 1.2 ] ) {
		for ( const aspect of [ 1, 4 / 3, 16 / 9 ] ) {
			/** @type {import("../../src/engine/contracts/scene.ts").WorldCamera} */
			const camera = {
				eye: [ 4, 23, -8 ],
				target: [ 2, 19, 6 ],
				originRegion: 257,
				fov,
				near: .1,
				far: 500
			};
			const original = viewProjection( camera, aspect );
			const captured = waterReflectionMatrix( original, 20 );
			const expected = viewProjection( { ...camera, eye: [ 4, 17, -8 ], target: [ 2, 21, 6 ] }, aspect );
			for ( let i = 0; i < 16; i++ ) assert.ok( Math.abs( captured[i] - expected[i] ) < .00001 );
			assert.deepEqual( waterReflectionMatrix( original, 20, false ), original );
			const restored = waterReflectionMatrix( captured, 20 );
			for ( let i = 0; i < 16; i++ ) assert.ok( Math.abs( restored[i] - original[i] ) < .00001 );
		}
	}
});
test("native projected texture coordinates use camera Z and reverse vertical coefficients underwater", () => {
	// Literal float words loaded by 8BA79B, 8BAA28/49 and 8BA7D0/F1.
	const words = new Uint32Array( waterTextureProjection( true ).buffer );
	assert.deepEqual( Array.from( words ), [ 0x3f266666, 0x3f4ccccd, 0x3f000000, 0xbf051eb8 ] );
	assert.deepEqual( Array.from( new Uint32Array( waterTextureProjection( false ).buffer ) ), [
		0x3f266666,
		0xbf4ccccd,
		0x3f000000,
		0x3f051eb8
	] );
});
test("reflection allocates once, retires after submission, recreates and disposes completely", () => {
	const gpu = createStrictGpu(), retirement = createRetirement();
	const water = createWaterReflection(
		/** @type {GPUDevice} */ (/** @type {unknown} */ (gpu.device)),
		"rgba8unorm",
		retirement.retire
	);
	assert.equal( gpu.live(), 2 );
	assert.equal( water.update( undefined, 0, true, 0 ), false );
	assert.equal( water.update( identity(), 0, true, 0 ), true );
	const first = water.view();
	assert.equal( gpu.live(), 4 );
	assert.equal( water.update( identity(), 0, true, 1 ), false );
	assert.equal( water.view(), first );
	retirement.open();
	const encoder = gpu.device.createCommandEncoder( { label: "water-frame" } );
	water.encode( /** @type {GPUCommandEncoder} */ (/** @type {unknown} */ (encoder)), [] );
	assert.equal( water.update( undefined, 0, true, 2 ), true );
	assert.equal( retirement.waiting(), 2 );
	assert.doesNotThrow( () => gpu.device.queue.submit( [ encoder.finish() ] ) );
	retirement.close();
	assert.equal( gpu.live(), 2 );
	water.update( identity(), 0, false, 3 );
	assert.notEqual( water.view(), first );
	water.dispose();
	assert.equal( gpu.live(), 0 );
});

test("a 4x mirror resolves and stores only the resolve; a 1x mirror stores itself", () => {
	const device = {
		createBuffer: () => ({ destroy() {} }),
		queue: { writeBuffer() {} },
		createTexture: descriptor => ({ createView: () => ({ samples: descriptor.sampleCount ?? 1 }), destroy() {} })
	};
	const water = createWaterReflection( /** @type {any} */ (device), "rgba8unorm", () => {} );
	/*
	================
	attachment

	The mirror pass's colour attachment for one encode.
	================
	*/
	function attachment() {
		/** @type {any} */
		let colour;
		const encoder = {
			beginRenderPass( descriptor ) {
				colour = descriptor.colorAttachments[0];
				return { setBlendConstant() {}, end() {} };
			}
		};
		water.encode( /** @type {any} */ (encoder), [] );
		if ( !colour ) throw Error( "the mirror encoded no pass" );
		return colour;
	}
	try {
		water.update( identity(), 0, true, 0 );
		const single = attachment();
		assert.equal( single.storeOp, "store" );
		assert.equal( single.resolveTarget, undefined );
		water.reformat( "rgba8unorm", 4 );
		water.update( identity(), 0, true, 1 );
		const multi = attachment();
		assert.equal( multi.view.samples, 4 );
		assert.equal( multi.resolveTarget, water.view() );
		assert.equal( multi.storeOp, "discard" );
	} finally {
		water.dispose();
	}
});

test("the water bump is read through its mips, not mip 0 alone (#6283)", async () => {
	// 8BA130 sets stage 0's MIN/MAG only and keeps the terrain pass's linear
	// MIPFILTER; a mip-0 read aliased the four-times bump tiling into
	// per-pixel speckle on distant water when reflections were on.
	const { readFile } = await import( "node:fs/promises" );
	const source = await readFile(
		new URL( "../../src/engine/runtime/renderer/device/pipelines.ts", import.meta.url ),
		"utf8"
	);
	const body = source.slice( source.indexOf( "fn waterBumpOffset(" ), source.indexOf( "struct Out {" ) );
	assert.ok( body.includes( "textureSample(sphereMap,waterBumpSampler," ), "the bump sample uses implicit mips" );
	assert.ok( !body.includes( "textureSampleLevel(" ), "no fixed-level bump read" );
});
