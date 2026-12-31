/*
===========================================================================

renderer-diagnostics.test.mjs - device selections survive device replacement

The renderer replaces a failed device with a new one. The diagnostic
selection it was built with, and the Experimental video preference it
received, must reach every replacement.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const built = await build( {
	entryPoints: [ "src/engine/runtime/renderer/renderer.ts" ],
	bundle: true,
	platform: "node",
	format: "esm",
	write: false,
	plugins: [ {
		name: "device-observation",
		setup( b ) {
			b.onLoad( { filter: /renderer[\\/]device[\\/]device\.ts$/ }, () => ({
				contents:
					"export const createDevice=(enabled,...rest)=>globalThis.__diagnosticDevice(enabled,rest.at(-1));",
				loader: "ts"
			}) );
		}
	} ]
} );
const { createRenderer } = await import(
	"data:text/javascript;base64," + Buffer.from( built.outputFiles[0].contents ).toString( "base64" )
);

const VIDEO = Object.freeze( {
	renderScale: 100,
	postProcessing: true,
	anisotropicFiltering: true,
	heightFog: false,
	dynamicSun: false,
	floatBloom: false,
	hdrToneMap: false,
	sunShadow: false,
	perPixelLighting: false,
	msaa: false,
	sceneFxaa: false,
	lowerInputDelay: false
} );

/*
================
diagnosticDevices

Install a fake device factory that records each device's flag, its
replacement and the Experimental video values it receives. features(i)
gives the i-th device's texture features (none, at once, by default).
================
*/
/**
 * @param {import("node:test").TestContext} t
 * @param {( index: number ) => Promise<readonly string[]>} [features]
 */
function diagnosticDevices( t, features = () => Promise.resolve( [] ) ) {
	const original = Object.getOwnPropertyDescriptor( globalThis, "__diagnosticDevice" );
	t.after( () => {
		if ( original ) Object.defineProperty( globalThis, "__diagnosticDevice", original );
		else delete globalThis.__diagnosticDevice;
	} );
	const devices = [];
	globalThis.__diagnosticDevice = ( flag, direct ) => {
		const row = {
			flag,
			direct,
			error: /** @type {string | null} */ (null),
			phase: "starting",
			disposed: false,
			video: /** @type {unknown[]} */ ([])
		};
		const rowFeatures = features( devices.length );
		devices.push( row );
		return {
			phase: () => row.phase,
			// A device still building its pipelines: the longest leg of a
			// start (device-start.ts), so the recovery waits these tests
			// step the clock through never read as a stalled start.
			startStage: () => "pipelines",
			adapterFacts: () => null,
			recoverable: () => true,
			error: () => row.error,
			textureOptions() {},
			experimentalVideo( value ) {
				row.video.push( value );
			},
			gpuTiming: () => null,
			gpuWork: () => ({ submits: 0, uploadWrites: 0, uploadBytes: 0 }),
			gpuAllocations: () => ({ buffers: 0, bufferBytes: 0, textures: 0, textureBytes: 0 }),
			textureFeatures: () => rowFeatures,
			geometry: () => null,
			images: () => null,
			dispose() {
				row.disposed = true;
			}
		};
	};
	return devices;
}

/*
================
fakeClock

The recovery budget is paced by frame time (performance.now at the
frame), so a test that fails devices back to back must own the clock:
time only moves when advance() says so, across every wait in the
budget (30 s is the longest).
================
*/
/**
 * @param {import("node:test").TestContext} t
 */
function fakeClock( t ) {
	let now = 0;
	const original = Object.getOwnPropertyDescriptor( globalThis, "performance" );
	Object.defineProperty( globalThis, "performance", {
		configurable: true,
		value: { now: () => now }
	} );
	t.after( () => {
		if ( original ) Object.defineProperty( globalThis, "performance", original );
		else Reflect.deleteProperty( globalThis, "performance" );
	} );
	return {
		advancePastBudget: () => {
			now += 30000;
		}
	};
}

test("diagnostic selection reaches initial and replacement device owners", t => {
	for ( const enabled of [ false, true ] ) {
		const devices = diagnosticDevices( t );
		const clock = fakeClock( t );
		const renderer = createRenderer( {}, undefined, undefined, { gpuTiming: enabled } );
		assert.equal( renderer.gpuTiming().enabled, enabled );
		for ( let i = 0; i < 3; i++ ) {
			devices[i].phase = "failed";
			renderer.frame( { width: 1024, height: 768 } );
			clock.advancePastBudget();
			renderer.frame( { width: 1024, height: 768 } );
			assert.equal( devices[i].disposed, true );
			assert.equal( devices.length, i + 2 );
		}
		assert.deepEqual( devices.map( d => d.flag ), [ enabled, enabled, enabled, enabled ] );
		renderer.dispose();
		assert.ok( devices.every( d => d.disposed ) );
	}
});

test("once a graphics chip hung, no later device of the page draws indirectly", t => {
	const devices = diagnosticDevices( t ), clock = fakeClock( t );
	const renderer = createRenderer( {}, undefined, undefined, {} );
	const lose = error => {
		const row = devices.at( -1 );
		row.error = error;
		row.phase = "failed";
		renderer.frame( { width: 1024, height: 768 } );
		clock.advancePastBudget();
		renderer.frame( { width: 1024, height: 768 } );
	};
	lose( "Device lost (unknown): out of memory" );
	assert.equal( devices.at( -1 ).direct, false, "another loss changes nothing" );
	lose(
		"Device lost (unknown): ID3D12Device::GetDeviceRemovedReason failed with DXGI_ERROR_DEVICE_HUNG (0x887A0006)"
	);
	assert.equal( devices.at( -1 ).direct, true );
	lose( "Device lost (unknown): out of memory" );
	assert.equal( devices.at( -1 ).direct, true, "it stays so for the page" );
	renderer.dispose();
});

test("texture features come from the replacement of a device lost before it learned them", async t => {
	/** @type {((features: readonly string[]) => void)[]} */
	const known = [];
	const devices = diagnosticDevices(
		t,
		() => /** @type {Promise<readonly string[]>} */ (new Promise( resolve => known.push( resolve ) ))
	);
	const renderer = createRenderer( {}, undefined, undefined, {} );
	devices[0].phase = "failed";
	renderer.frame( { width: 1024, height: 768 } );
	assert.equal( devices.length, 2 );
	known[1]( [ "texture-compression-astc" ] );
	assert.deepEqual( await renderer.textureFeatures(), [ "texture-compression-astc" ] );
	renderer.dispose();
});

test("texture features are empty once no device will learn them, so texture reads never wait", async t => {
	const devices = diagnosticDevices( t, () => new Promise( () => {} ) );
	const clock = fakeClock( t );
	const renderer = createRenderer( {}, undefined, undefined, {} );
	for ( let i = 0; i < 8; i++ ) {
		devices[i].phase = "failed";
		renderer.frame( { width: 1024, height: 768 } );
		clock.advancePastBudget();
		renderer.frame( { width: 1024, height: 768 } );
	}
	assert.equal( devices.length, 9, "eight recoveries are attempted" );
	devices[8].phase = "failed";
	renderer.frame( { width: 1024, height: 768 } );
	// One more recovery remains: the software-adapter attempt (#4882).
	assert.equal( devices.length, 10, "the software attempt follows the ladder" );
	devices[9].phase = "failed";
	renderer.frame( { width: 1024, height: 768 } );
	assert.equal( devices.length, 10, "then the renderer gives up" );
	assert.deepEqual( await renderer.textureFeatures(), [] );
	renderer.dispose();
});

test("the Experimental video preference reaches the device and every replacement", t => {
	const devices = diagnosticDevices( t );
	const renderer = createRenderer( {}, undefined, undefined, {} );
	renderer.experimentalVideo( VIDEO );
	assert.deepEqual( devices[0].video, [ VIDEO ] );
	devices[0].phase = "failed";
	renderer.frame( { width: 1024, height: 768 } );
	assert.equal( devices.length, 2 );
	assert.deepEqual( devices[1].video, [ VIDEO ] );
	renderer.dispose();
});
