/*
===========================================================================

frame-queue.test.mjs - frames held back while the GPU is behind

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { frameOwners, startRuntime } from "../helpers/runtime-boundary.mjs";
import { createStrictGpu, GPU_BUFFER_USAGE, GPU_SHADER_STAGE, GPU_TEXTURE_USAGE } from "../helpers/strict-gpu.mjs";
const { createRenderer } = await import( "../../src/engine/runtime/renderer/renderer.ts" );
const { videoPreferences } = await import( "../../src/engine/foundation/ui/experimental-render.ts" );

// The globals a browser gives the runtime, replaced by each case.
const scope = /** @type {any} */ (globalThis);
scope.GPUBufferUsage = GPU_BUFFER_USAGE;
scope.GPUTextureUsage = GPU_TEXTURE_USAGE;
scope.GPUShaderStage = GPU_SHADER_STAGE;
const CHROME = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/159.0.0.0 Safari/537.36";
const FIREFOX = "Mozilla/5.0 (Macintosh; rv:162.0) Gecko/20100101 Firefox/162.0";
const VIEWPORT = { width: 100, height: 100 };
// Longer than any browser takes to report a frame the GPU is not behind on.
const LATE_MS = 25;
// Longer than a frame may be held for a GPU that reports nothing.
const SILENT_MS = 120_000;
const FRAMES_WHILE_SILENT = 10;
// A frame, one undrawn refresh, and the next frame, in RAF time.
const REFRESHES_MS = [ 1000, 1015, 1030 ];
// frame-work.ts: a tenth of the frame's period is optional work, 1.7 ms at
// its 60 Hz default and 3 ms over the whole wait.
const WHOLE_WAIT_ALLOWANCE_MS = 2.5;

/*
================
deferred
================
*/
function deferred() {
	/** @type {(value?: any) => void} */
	let resolve = () => {};
	/** @type {(error: Error) => void} */
	let reject = () => {};
	const promise = new Promise( ( yes, no ) => {
		resolve = yes;
		reject = no;
	} );
	return { promise, resolve, reject };
}

/*
================
settle
================
*/
function settle() {
	return new Promise( resolve => setImmediate( resolve ) );
}

/*
================
startRenderer

The real renderer on a fake device whose frames finish, and whose loss
comes, when the case says so. Lower input delay is on unless the case
brings its own preferences.
================
*/
/**
 * @param {import("node:test").TestContext} t
 * @param {string} userAgent
 * @param {Record<string, unknown>} [preferences]
 */
async function startRenderer( t, userAgent, preferences = { lowerInputDelay: true } ) {
	const clock = { now: 1000 };
	t.mock.method( performance, "now", () => clock.now );
	const { device } = createStrictGpu(), lost = deferred(), /** @type {any[]} */ frames = [];
	const gpu = /** @type {any} */ (device);
	gpu.lost = lost.promise;
	gpu.queue.onSubmittedWorkDone = () => {
		const frame = deferred();
		frames.push( frame );
		return frame.promise;
	};
	const original = Object.getOwnPropertyDescriptor( globalThis, "navigator" );
	Object.defineProperty( globalThis, "navigator", {
		configurable: true,
		value: {
			userAgent,
			gpu: {
				requestAdapter: async () => ({ features: new Set(), requestDevice: async () => device }),
				getPreferredCanvasFormat: () => "bgra8unorm"
			}
		}
	} );
	t.after( () => {
		if ( original ) Object.defineProperty( globalThis, "navigator", original );
		else Reflect.deleteProperty( globalThis, "navigator" );
	} );
	const context = {
		configure() {},
		unconfigure() {},
		getCurrentTexture: () => ({ createView: () => ({}) })
	};
	const renderer = createRenderer( /** @type {any} */ ({ getContext: () => context }) );
	renderer.experimentalVideo( videoPreferences( preferences ) );
	await settle();
	return { renderer, frames, lost, clock };
}

/*
================
drawThree

Three frames, none finished: the queue has room before each.
================
*/
function drawThree( renderer, clock ) {
	for ( let i = 0; i < 3; i++ ) {
		assert.equal( renderer.frameQueueFull(), false, `${i} waiting` );
		renderer.frame( VIEWPORT );
		assert.equal( renderer.phase(), "running", renderer.error() );
	}
	clock.now += LATE_MS;
}

test("three unfinished frames fill the queue, and each one finished makes room for one", async t => {
	const { renderer, frames, clock } = await startRenderer( t, CHROME );
	drawThree( renderer, clock );
	assert.equal( renderer.frameQueueFull(), true );
	frames[0].resolve();
	await settle();
	assert.equal( renderer.frameQueueFull(), false );
	renderer.frame( VIEWPORT );
	assert.equal( renderer.frameQueueFull(), true );
	frames[1].reject( Error( "Device lost" ) );
	await settle();
	assert.equal( renderer.frameQueueFull(), false, "a failed wait gives its place back" );
});

test("three frames a fast display just sent are no backlog", async t => {
	const { renderer, clock } = await startRenderer( t, CHROME );
	for ( let i = 0; i < 3; i++ ) {
		renderer.frame( VIEWPORT );
		clock.now += 1000 / 240;
	}
	assert.equal( renderer.frameQueueFull(), false );
	clock.now += LATE_MS;
	assert.equal( renderer.frameQueueFull(), true );
});

test("a GPU that stops reporting holds the picture only for a while, and holds again once it reports", async t => {
	const { renderer, frames, clock } = await startRenderer( t, CHROME );
	drawThree( renderer, clock );
	assert.equal( renderer.frameQueueFull(), true );
	clock.now += SILENT_MS;
	for ( let i = 0; i < FRAMES_WHILE_SILENT; i++ ) {
		assert.equal( renderer.frameQueueFull(), false, "the picture goes on" );
		renderer.frame( VIEWPORT );
		clock.now += LATE_MS;
	}
	assert.equal( frames.length, 3, "no further completion is waited for" );
	for ( const frame of frames.slice( 0, 3 ) ) frame.resolve();
	await settle();
	drawThree( renderer, clock );
	assert.equal( renderer.frameQueueFull(), true, "the limit is back" );
});

test("a fresh profile counts no frames and never holds one back", async t => {
	const { renderer, frames, clock } = await startRenderer( t, CHROME, {} );
	drawThree( renderer, clock );
	assert.equal( renderer.frameQueueFull(), false );
	assert.equal( frames.length, 0, "no completion was asked for" );
});

test("Lower input delay applies as soon as it is switched", async t => {
	const { renderer, clock } = await startRenderer( t, CHROME, {} );
	renderer.experimentalVideo( videoPreferences( { lowerInputDelay: true } ) );
	drawThree( renderer, clock );
	assert.equal( renderer.frameQueueFull(), true );
	renderer.experimentalVideo( videoPreferences() );
	assert.equal( renderer.frameQueueFull(), false, "switching it off lets go at once" );
});

test("a lost device's unfinished frames never hold back its replacement", async t => {
	const { renderer, lost, clock } = await startRenderer( t, CHROME );
	drawThree( renderer, clock );
	assert.equal( renderer.frameQueueFull(), true );
	lost.resolve( { reason: "unknown", message: "GPU reset" } );
	await settle();
	assert.equal( renderer.frameQueueFull(), false );
});

test("Firefox, which reports finished work late, is never held back", async t => {
	const { renderer, clock } = await startRenderer( t, FIREFOX );
	drawThree( renderer, clock );
	assert.equal( renderer.frameQueueFull(), false );
});

/*
================
refresh

One display refresh of the real frame loop with the GPU's queue full or
not. Returns the input batches it sent and the frames it began.
================
*/
function refresh( full, visibilityState ) {
	const owners = frameOwners( "characters", [], [], [] ), seen = { sent: 0, begun: 0 };
	let requests = 0;
	owners.renderer.frameQueueFull = () => full;
	owners.input.drain = () => ({});
	owners.simulation.sendInput = () => seen.sent++;
	owners.characters.step = () => seen.begun++;
	/** @type {(now: number) => void} */
	let callback = () => {};
	scope.__runtimeOwners = owners;
	scope.location = { search: "", origin: "http://localhost" };
	scope.document = { visibilityState };
	scope.requestAnimationFrame = fn => {
		callback = fn;
		return ++requests;
	};
	scope.cancelAnimationFrame = () => {};
	const runtime = startRuntime( {}, {} );
	try {
		callback( performance.now() );
		if ( !seen.begun ) assert.equal( requests, 2, "the loop asks for the next refresh" );
		return seen;
	} finally {
		runtime.dispose();
	}
}

test("a full queue holds the frame back and still delivers the input", () => {
	assert.deepEqual( refresh( true, "visible" ), { sent: 1, begun: 0 } );
	assert.deepEqual( refresh( false, "visible" ), { sent: 1, begun: 1 } );
});

test("a hidden window's maintenance never waits for the GPU", () => {
	assert.deepEqual( refresh( true, "hidden" ), { sent: 1, begun: 1 } );
});

/*
================
allowanceAfterRefresh

The optional work the second frame may admit when the refresh before it
was held for the GPU, or was drawn like any other.
================
*/
async function allowanceAfterRefresh( held ) {
	const owners = frameOwners( "characters", [], [], [] );
	let allowance = 0, frames = 0, refreshes = 0, callback = /** @type {(now: number) => void} */ (() => {});
	Object.assign( owners.renderer, { phase: () => "running", frameQueueFull: () => held && refreshes === 2 } );
	Object.assign( owners.platform, { readUiViewport: () => VIEWPORT, readViewport: () => VIEWPORT } );
	owners.characters.takePresentationDegradations = () => [];
	owners.ui.stats = () => ({ pending: 0, failed: [] });
	owners.renderer.worldStats = () => ({ visibleGroups: 0, pendingGroups: 0, pendingTextures: 0 });
	owners.renderer.characterStats = () => ({});
	owners.renderer.gpuWork = () => ({ submits: 0, uploadWrites: 0, uploadBytes: 0 });
	owners.characters.step = () => {};
	owners.characters.frameWork = work => {
		frames++;
		allowance = work.remaining();
	};
	for ( const [key, owner] of Object.entries( owners ) ) {
		// Whatever else the loop asks of an owner has no answer here.
		owners[key] = new Proxy( owner, { get: ( target, name ) => target[name] ?? (() => undefined) } );
	}
	scope.__runtimeOwners = owners;
	scope.location = { search: "", origin: "http://localhost" };
	scope.document = { visibilityState: "visible" };
	scope.requestAnimationFrame = fn => {
		callback = fn;
		return 1;
	};
	scope.cancelAnimationFrame = () => {};
	const runtime = startRuntime( /** @type {any} */ ({}), /** @type {any} */ ({}) );
	try {
		for ( const now of REFRESHES_MS ) {
			refreshes++;
			callback( now );
			await settle();
		}
		assert.equal( frames, held ? 2 : 3, "every frame not held ran" );
		return allowance;
	} finally {
		runtime.dispose();
	}
}

test("a frame held for the GPU is budgeted for the whole wait", async () => {
	assert.ok( await allowanceAfterRefresh( true ) > WHOLE_WAIT_ALLOWANCE_MS );
	assert.ok( await allowanceAfterRefresh( false ) < WHOLE_WAIT_ALLOWANCE_MS );
});
