/*
===========================================================================

viewer-startup.test.mjs - a still waits for the renderer to start

#4015: the viewer counted settle frames while renderer.frame() still
no-oped in its start-up phase (the device warm-up compiles the pipelines
first; a software adapter such as SwiftShader - the only WebGPU in a
GPU-less VM - needs seconds for that). The readback then refused a doll
target that did not exist yet and the still failed "render". The frame
now waits for phase "running" before anything settles, and a renderer
that never starts fails as the timeout it is. The model loads meanwhile:
the character steps run from the first frame, so its downloads overlap
the device's warm-up. Only a still waits for a doll's glows; the
interactive view's first picture does not.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createViewer } = await import( "../../src/engine/runtime/viewer/viewer.ts" );
const { createViewerTimeline } = await import( "../../src/engine/runtime/viewer/viewer-timeline.ts" );

// One frame at 60 Hz, and a compile of about ten seconds of them.
const FRAME_MS = 16;
const COMPILE_FRAMES = 625;
// A still's glows run 600 ms of its own clock (1/64 s a frame).
const WARM_FRAMES = 38;
// viewer.ts GLOW_WAIT_MS: how long a still waits for its effects.
const GLOW_WAIT_MS = 8000;
const SETTLE_SLACK = 6;

/*
================
quietTimeline

The load timeline a test host carries: a still clock and no log.
================
*/
function quietTimeline() {
	return {
		timeline: createViewerTimeline( false, { now: () => 0, origin: 0, log() {} } ),
		downloads: () => []
	};
}
// The page globals the viewer installs (__viewerStill), untyped in this
// test: the fakes stand in for browser objects.
const scope = /** @type {any} */ (globalThis);

/*
================
fakeHost

A viewer host whose renderer starts in the given phase and whose doll
target exists once it runs: readDoll records every call and answers a
small opaque still. The character owner knows the monster and has it
ready and dressed, so a running renderer frames it at once. options:
the page's query (a batch still by default) and whether the doll has
glows. They never draw until state.glowing says so, and the particle
passes are built from the start unless state.graphs says otherwise. The
model starts no effects unless state.effects says so, and state.seconds is
the presentation clock of the last step.
================
*/
function fakeHost( phase, options = { search: "?monster=1933&still=1&batch=1", glows: false } ) {
	const state = {
		phase,
		readbacks: 0,
		steps: 0,
		error: /** @type {string | null} */ (null),
		glowing: false,
		effects: "none",
		seconds: -1,
		factReads: 0,
		graphs: /** @type {any} */ ({ particleGraphs: { graphsReady: true } })
	};
	const host = {
		...quietTimeline(),
		canvas: { width: 0, height: 0 },
		picture: {
			clientWidth: 0,
			clientHeight: 0,
			width: 0,
			height: 0,
			addEventListener() {},
			getContext: () => null
		},
		search: options.search,
		wake() {},
		renderer: {
			setViewerLight() {},
			phase: () => state.phase,
			error: () => state.error,
			adapterFacts: () => {
				state.factReads++;
				return state.graphs;
			},
			setUi() {},
			frame() {},
			characterBounds: () => /** @type {const} */ ([ -1, 0, -1, 1, 2, 1 ]),
			readDoll: () => {
				state.readbacks++;
				const rgba = new Uint8ClampedArray( 4 * 4 * 4 ).fill( 255 );
				return Promise.resolve( { width: 4, height: 4, rgba } );
			}
		},
		characters: {
			receiveLifecycle() {},
			step( _entities, _gameplay, seconds ) {
				state.steps++;
				state.seconds = seconds;
			},
			ready: () => true,
			knows: () => true,
			itemType: () => undefined,
			dressed: () => true,
			linkedRide: () => undefined,
			glows: () => options.glows,
			glowing: () => state.glowing,
			effects: () => state.effects,
			error: () => null,
			failure: () => null
		}
	};
	return { host: /** @type {any} */ (host), state };
}

/*
================
withBrowserGlobals

window, navigator.gpu and the PNG encoder's canvas as the viewer page
has them, restored after.
================
*/
async function withBrowserGlobals( run ) {
	const saved = new Map();
	for ( const key of [ "window", "navigator", "devicePixelRatio", "OffscreenCanvas", "ImageData" ] ) {
		saved.set( key, Object.getOwnPropertyDescriptor( globalThis, key ) );
	}
	const page = /** @type {any} */ ({ opener: null, addEventListener() {}, removeEventListener() {} });
	page.parent = page;
	Object.defineProperty( globalThis, "window", { value: page, configurable: true, writable: true } );
	Object.defineProperty( globalThis, "navigator", { value: { gpu: {} }, configurable: true } );
	Object.defineProperty( globalThis, "devicePixelRatio", { value: 1, configurable: true } );
	Object.defineProperty( globalThis, "OffscreenCanvas", {
		value: class {
			constructor( width, height ) {
				this.width = width;
				this.height = height;
			}
			getContext() {
				return { putImageData() {} };
			}
			async convertToBlob() {
				return new Blob( [ new Uint8Array( [ 137, 80, 78, 71 ] ) ], { type: "image/png" } );
			}
		},
		configurable: true,
		writable: true
	} );
	Object.defineProperty( globalThis, "ImageData", {
		value: class {
			constructor( data, width, height ) {
				this.data = data;
				this.width = width;
				this.height = height;
			}
		},
		configurable: true,
		writable: true
	} );
	try {
		await run();
	} finally {
		for ( const [key, descriptor] of saved ) {
			if ( descriptor ) Object.defineProperty( globalThis, key, descriptor );
			else delete scope[key];
		}
	}
}

/*
================
tick

Lets the viewer's readback promise chain run between driven frames.
================
*/
function tick() {
	return new Promise( resolve => setImmediate( resolve ) );
}

test("a still waits out the renderer's start-up, then reads the doll", () =>
	withBrowserGlobals( async () => {
		const { host, state } = fakeHost( "starting" );
		const viewer = createViewer( host );
		const still = scope.window.__viewerStill;
		let settled = false;
		still.then( () => settled = true, () => settled = true );
		// Start-up frames draw nothing and settle nothing.
		for ( let i = 0; i < 5; i++ ) assert.equal( viewer.frame( i * 16 ), "draw" );
		await tick();
		assert.equal( state.readbacks, 0 );
		assert.equal( settled, false );

		state.phase = "running";
		let png = /** @type {string | null} */ (null);
		still.then( value => png = value );
		for ( let i = 0; i < 16 && !png; i++ ) {
			viewer.frame( 100 + i * 16 );
			await tick();
		}
		assert.ok( typeof png === "string" && png.startsWith( "data:image/png;base64," ) );
		assert.ok( state.readbacks >= 1 );
	} ));

test("a renderer that never starts fails the still as a timeout, not a render", () =>
	withBrowserGlobals( async () => {
		const { host, state } = fakeHost( "starting" );
		const viewer = createViewer( host );
		const still = scope.window.__viewerStill;
		const rejection = assert.rejects( still, /timeout/ );
		// 30 s of driven frames without the phase ever reaching "running".
		for ( let i = 0; i < 2500; i++ ) viewer.frame( i * 16 );
		await rejection;
		assert.equal( state.readbacks, 0 );
	} ));

test("a renderer that fails names its reason in the still's render failure (#5658)", () =>
	withBrowserGlobals( async () => {
		const { host, state } = fakeHost( "running" );
		state.phase = "failed";
		state.error = "device lost: the GPU process exited";
		const viewer = createViewer( host );
		const still = scope.window.__viewerStill;
		const rejection = assert.rejects( still, /^Error: render: device lost: the GPU process exited$/ );
		viewer.frame( 0 );
		await rejection;
		assert.equal( state.readbacks, 0 );
	} ));

test("the model loads while the renderer starts", () =>
	withBrowserGlobals( async () => {
		const { host, state } = fakeHost( "starting" );
		const viewer = createViewer( host );
		for ( let i = 0; i < 5; i++ ) assert.equal( viewer.frame( i * 16 ), "draw" );
		await tick();
		// Every start-up frame stepped the presentation (which asks for the
		// model's parts), and none read the doll back.
		assert.equal( state.steps, 5 );
		assert.equal( state.readbacks, 0 );
	} ));

test("only a still waits for its glows; the interactive view reads its first picture at once", () =>
	withBrowserGlobals( async () => {
		/** @type {[string, boolean][]} */
		const cases = [ [ "?monster=1933&still=1", true ], [ "?monster=1933", false ] ];
		for ( const [search, waits] of cases ) {
			const { host, state } = fakeHost( "running", { search, glows: true } );
			const viewer = createViewer( host );
			// Half a second of frames, the doll's glows never drawing.
			for ( let i = 0; i < 30; i++ ) {
				viewer.frame( i * 16 );
				await tick();
			}
			assert.equal( state.readbacks === 0, waits, search );
		}
	} ));

/*
================
framesUntilStill

How many of count frames, from first on, pass before the still is read.
================
*/
async function framesUntilStill( viewer, state, first, count ) {
	for ( let i = 0; i < count; i++ ) {
		viewer.frame( (first + i) * FRAME_MS );
		await tick();
		if ( state.readbacks ) return i;
	}
	return count;
}

test("a still is not read while the particle passes still compile", () =>
	withBrowserGlobals( async () => {
		const { host, state } = fakeHost( "running", { search: "?monster=1933&still=1", glows: true } );
		// The effect actors are out at once; the passes that draw them are not.
		state.glowing = true;
		state.graphs = { particleGraphs: { graphsReady: false } };
		const viewer = createViewer( host );
		assert.equal( await framesUntilStill( viewer, state, 0, COMPILE_FRAMES ), COMPILE_FRAMES );
		state.graphs = { particleGraphs: { graphsReady: true } };
		const reads = state.factReads;
		const warm = await framesUntilStill( viewer, state, COMPILE_FRAMES, COMPILE_FRAMES );
		assert.equal( state.factReads, reads + 1, "a glow that draws needs no further read" );
		assert.ok( warm >= WARM_FRAMES && warm < WARM_FRAMES + SETTLE_SLACK, `read after ${warm} frames` );
	} ));

test("a still's clock stands until the model's effects are in, and then draws the same frames", () =>
	withBrowserGlobals( async () => {
		const clocks = [];
		for ( const loading of [ 1, WARM_FRAMES ] ) {
			const { host, state } = fakeHost( "running", { search: "?monster=50645&still=1", glows: false } );
			state.effects = "loading";
			const viewer = createViewer( host );
			assert.equal( await framesUntilStill( viewer, state, 0, loading ), loading );
			assert.equal( state.seconds, 0, "the animation has not begun" );
			state.effects = "loaded";
			assert.ok( await framesUntilStill( viewer, state, loading, COMPILE_FRAMES ) <= SETTLE_SLACK );
			clocks.push( state.seconds );
		}
		assert.equal( clocks[0], clocks[1], "how long the effects took never reaches the picture" );
	} ));

test("a still goes on without effects that never arrive", () =>
	withBrowserGlobals( async () => {
		const { host, state } = fakeHost( "running", { search: "?monster=50645&still=1", glows: false } );
		state.effects = "loading";
		const viewer = createViewer( host );
		const frames = Math.ceil( GLOW_WAIT_MS / FRAME_MS ) + SETTLE_SLACK;
		assert.ok( await framesUntilStill( viewer, state, 0, frames ) < frames );
	} ));

test("a live view never reads the device's facts for its glow", () =>
	withBrowserGlobals( async () => {
		const { host, state } = fakeHost( "running", { search: "?monster=1933", glows: true } );
		const viewer = createViewer( host );
		for ( let i = 0; i < WARM_FRAMES; i++ ) {
			state.glowing = i > WARM_FRAMES / 2;
			viewer.frame( i * FRAME_MS );
			await tick();
		}
		assert.equal( state.factReads, 0 );
	} ));

test("a still goes on without its glows when their passes cannot be built", () =>
	withBrowserGlobals( async () => {
		const { host, state } = fakeHost( "running", { search: "?monster=1933&still=1", glows: true } );
		state.glowing = true;
		state.graphs = { particleGraphs: { graphsReady: false }, degradedPipelines: [ "particle-graph" ] };
		const viewer = createViewer( host );
		assert.ok( await framesUntilStill( viewer, state, 0, COMPILE_FRAMES ) < WARM_FRAMES + SETTLE_SLACK );
	} ));
