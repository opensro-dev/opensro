/*
===========================================================================

indirect-draw-gate.test.mjs - adapters that hang on indirect draws

Intel's gen-12lp D3D12 driver hangs the GPU on indirect draws
(gpu-facts.ts adapterHangsOnIndirectDraws), so on that adapter the two
geometry culls choose on the CPU: object draws submit their counts
(zero for a sphere outside the view) and terrain draws their packed
kept count, and a rain or snow draw submits its whole region (its
vertex stage drops the drops past the compact's count), so no draw ever
holds indirect arguments. These tests pin
the gate and both CPU paths on fake devices; the GPU paths stay pinned
by index-cull.test.mjs and object-cull-slot.test.mjs.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { GPU_BUFFER_USAGE } from "../helpers/strict-gpu.mjs";

globalThis.GPUBufferUsage = GPU_BUFFER_USAGE;
const { adapterHangsOnIndirectDraws, avoidsIndirectDraws } = await import(
	sourceFileUrl( "src/engine/foundation/rendering/gpu-facts.ts" ).href
);
const { createObjectCull } = await import(
	sourceFileUrl( "src/engine/runtime/renderer/device/object-cull.ts" ).href
);
const { createIndexCull } = await import( sourceFileUrl( "src/engine/runtime/renderer/device/index-cull.ts" ).href );
const { createWeatherParticles } = await import(
	sourceFileUrl( "src/engine/runtime/renderer/device/weather-particles.ts" ).href
);
const { RANGE_WORDS, WEATHER_CAPACITY } = await import(
	sourceFileUrl( "src/engine/foundation/rendering/gpu-record-layouts.ts" ).href
);
const { DeviceDraw } = await import( sourceFileUrl( "src/engine/runtime/renderer/device/device-draw.ts" ).href );

/*
================
fakeDevice

Buffers keep their bytes; every compute pass is logged as its dispatches.
================
*/
function fakeDevice() {
	const passes = /** @type {any[]} */ ([]);
	const pipeline = label => ({ label, getBindGroupLayout: () => ({}) });
	const device = /** @type {any} */ ({
		limits: {},
		createBuffer( descriptor ) {
			return {
				...descriptor,
				bytes: new Uint8Array( descriptor.size ),
				destroyed: false,
				destroy() {
					this.destroyed = true;
				}
			};
		},
		createShaderModule: () => ({}),
		createComputePipelineAsync: async descriptor => pipeline( descriptor.label ),
		createBindGroup: descriptor => descriptor,
		queue: {
			writeBuffer( buffer, offset, data, start = 0, size = data.byteLength - start ) {
				buffer.bytes.set( new Uint8Array( data, start, size ), offset );
			}
		}
	});
	const encoder = {
		beginComputePass() {
			const pass = { dispatches: /** @type {number[]} */ ([]) };
			passes.push( pass );
			return {
				setPipeline() {},
				setBindGroup() {},
				dispatchWorkgroups: count => pass.dispatches.push( count ),
				end() {}
			};
		}
	};
	return { device, encoder, passes };
}

/*
================
boxPlanes

Six planes keeping the box of half-extent half around x-shift cx: a
sphere survives while it touches the box (sphereInFrustum's rule).
================
*/
function boxPlanes( half, cx = 0 ) {
	const planes = new Float64Array( 30 );
	const set = ( i, a, b, c, d ) => planes.set( [ a, b, c, d, 1 ], i * 5 );
	set( 0, 1, 0, 0, half - cx );
	set( 1, -1, 0, 0, half + cx );
	set( 2, 0, 1, 0, half );
	set( 3, 0, -1, 0, half );
	set( 4, 0, 0, 1, half );
	set( 5, 0, 0, -1, half );
	return planes;
}

test("the gate names only Intel gen-12lp", () => {
	const facts = ( vendor, architecture ) => /** @type {any} */ ({ features: [], limits: {}, vendor, architecture });
	assert.equal( adapterHangsOnIndirectDraws( facts( "intel", "gen-12lp" ) ), true );
	assert.equal( adapterHangsOnIndirectDraws( facts( "intel", "gen-12hp" ) ), false );
	assert.equal( adapterHangsOnIndirectDraws( facts( "intel", "xe-hpg" ) ), false );
	assert.equal( adapterHangsOnIndirectDraws( facts( "nvidia", "kepler" ) ), false );
	assert.equal( adapterHangsOnIndirectDraws( facts( "amd", "rdna-3" ) ), false );
	assert.equal( adapterHangsOnIndirectDraws( facts( undefined, undefined ) ), false );
});

test("a replacement keeps the gate when its adapter gives no name", () => {
	const facts = ( vendor, architecture ) => /** @type {any} */ ({ features: [], limits: {}, vendor, architecture });
	const lost = "Device lost (unknown): fixture loss";
	assert.equal( avoidsIndirectDraws( false, facts( "intel", "gen-12lp" ), lost ), true, "known to hang" );
	assert.equal( avoidsIndirectDraws( true, facts( undefined, undefined ), lost ), true, "and still, unnamed" );
	assert.equal( avoidsIndirectDraws( false, facts( "qualcomm", "adreno-7xx" ), "DXGI_ERROR_DEVICE_HUNG" ), true );
	assert.equal( avoidsIndirectDraws( false, facts( "qualcomm", "adreno-7xx" ), lost ), false );
	assert.equal( avoidsIndirectDraws( false, null, null ), false );
});

test("on a gated adapter an object draw is chosen on the CPU and never indirect", async () => {
	const { device, encoder, passes } = fakeDevice();
	let pipelines = 0;
	device.createComputePipelineAsync = async () => {
		pipelines++;
		return {};
	};
	const cull = createObjectCull( device, () => {}, false );
	await cull.ready;
	assert.equal( pipelines, 0, "no cull pipeline is compiled" );
	const draw = new DeviceDraw(
		/** @type {any} */ ({ pipeline: {}, vertices: {}, indices: {}, count: 36 }),
		/** @type {any} */ ({}),
		4,
		7
	);
	cull.adopt( draw, [ 0, 0, 0, 1 ] );
	assert.equal( draw.indirect, null );
	assert.equal( draw.instanceCount, 0, "nothing is submitted until the first cull decides" );
	cull.view( boxPlanes( 100 ), null );
	cull.encode( encoder );
	assert.equal( draw.instanceCount, 7, "a sphere in view keeps every instance" );
	assert.equal( draw.indexCount, 36 );
	const revision = DeviceDraw.revision;
	cull.view( boxPlanes( 100, 5000 ), null );
	cull.encode( encoder );
	assert.equal( draw.instanceCount, 0, "a sphere outside the view draws nothing" );
	assert.ok( DeviceDraw.revision > revision, "a changed verdict re-records the bundles that baked it" );
	cull.view( boxPlanes( 100 ), null );
	cull.encode( encoder );
	assert.equal( draw.instanceCount, 7, "a sphere back in view draws every instance again" );
	assert.equal( passes.length, 0, "no compute pass is ever dispatched" );
});

test("on a gated adapter a terrain draw packs its survivors on the CPU", async () => {
	const { device, encoder, passes } = fakeDevice();
	const cull = createIndexCull( device, () => {}, false );
	await cull.ready;
	const indices = device.createBuffer( { label: "indices", size: 600 * 4 } );
	const draw = new DeviceDraw(
		/** @type {any} */ ({ pipeline: {}, vertices: {}, indices, firstIndex: 40, baseVertex: 0, count: 600 }),
		/** @type {any} */ ({}),
		1,
		1
	);
	cull.adopt( draw, 600 );
	assert.equal( draw.indirect, null );
	assert.equal( draw.indexCount, 0, "nothing is packed until the first cull" );
	const source = new Uint32Array( 30 );
	for ( let i = 0; i < 10; i++ ) source[i] = 100 + i;
	for ( let i = 0; i < 20; i++ ) source[10 + i] = 200 + i;
	cull.source( draw, 0, source );
	const words = new Uint32Array( 2 * RANGE_WORDS ), floats = new Float32Array( words.buffer );
	floats.set( [ 0, 0, 0, 10 ], 0 );
	words[4] = 0;
	words[5] = 10;
	floats.set( [ 5000, 0, 0, 10 ], RANGE_WORDS );
	words[RANGE_WORDS + 4] = 10;
	words[RANGE_WORDS + 5] = 20;
	cull.ranges( draw, words, 2 );
	cull.view( boxPlanes( 100 ), null );
	cull.encode( encoder );
	assert.equal( draw.indexCount, 10, "only the surviving range is packed" );
	const packed = new Uint32Array( indices.bytes.buffer, 40 * 4, 10 );
	assert.deepEqual( [ ...packed ], [ ...source.subarray( 0, 10 ) ] );
	assert.equal( passes.length, 0, "no compute pass is ever dispatched" );
	// Moving the view over the far range packs it instead.
	const revision = DeviceDraw.revision;
	cull.view( boxPlanes( 100, 5000 ), null );
	cull.encode( encoder );
	assert.equal( draw.indexCount, 20 );
	assert.ok( DeviceDraw.revision > revision, "a changed kept count re-records the bundles that baked it" );
	const packedFar = new Uint32Array( indices.bytes.buffer, 40 * 4, 20 );
	assert.deepEqual( [ ...packedFar ], [ ...source.subarray( 10, 30 ) ] );
});

test("on a gated adapter a weather draw submits its whole region, never indirect", () => {
	const { device } = fakeDevice();
	const region = 1, count = WEATHER_CAPACITY[region] * 3;
	const draw = () =>
		new DeviceDraw(
			/** @type {any} */ ({ pipeline: {}, vertices: {}, indices: {}, count }),
			/** @type {any} */ ({}),
			9,
			9
		);
	const gated = draw(), open = draw();
	createWeatherParticles( device, () => {}, false ).attach( region, gated, new Float32Array( 6 ) );
	createWeatherParticles( device, () => {} ).attach( region, open, new Float32Array( 6 ) );
	assert.equal( gated.indirect, null );
	assert.equal( gated.indexCount, count, "the draw submits every slot of its region" );
	assert.notEqual( open.indirect, null, "other adapters keep the compact's indirect count" );
});
