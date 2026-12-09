/*
===========================================================================

replay-camera.test.mjs - the replay's camera and census, both ends

The input owner reports each camera change and places a recorded view
(input.ts observeCamera, placeCamera); the client's Replay recorder
samples the camera through it (runtime/replay/input-capture.ts) and
takes a census of the shown world at Stop; the player holds the replayed
camera on the recorded one (tools/perf/replay/camera-track.mjs) and
compares the census at the clip's end (census.mjs). These pin both
hooks, when a sample is kept, when the player holds, and what the
census names.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";
import { camerasOf, cameraTimeline, createCameraTrack } from "../../tools/perf/replay/camera-track.mjs";
import { censusDiff } from "../../tools/perf/replay/census.mjs";
import { defined } from "../helpers/defined.mjs";

const { createInputCapture } = await import(
	sourceFileUrl( path.join( root, "src/engine/runtime/replay/input-capture.ts" ) ).href
);
const { createInput } = await import( sourceFileUrl( path.join( root, "src/engine/runtime/input/input.ts" ) ).href );

const VIEW = { width: 1600, height: 900, dpr: 1 };

/*
================
withWindow

Runs body with the capture's window globals on a plain EventTarget.
================
*/
async function withWindow( body ) {
	const target = new EventTarget();
	const saved = {};
	const globals = {
		addEventListener: target.addEventListener.bind( target ),
		innerWidth: VIEW.width,
		innerHeight: VIEW.height,
		devicePixelRatio: 1,
		Node: globalThis.Node ?? class {}
	};
	for ( const [key, value] of Object.entries( globals ) ) {
		saved[key] = Object.getOwnPropertyDescriptor( globalThis, key );
		Object.defineProperty( globalThis, key, { value, configurable: true, writable: true } );
	}
	try {
		await body( target );
	} finally {
		for ( const [key, descriptor] of Object.entries( saved ) ) {
			if ( descriptor ) Object.defineProperty( globalThis, key, descriptor );
			else delete globalThis[key];
		}
	}
}

test("the input owner reports a drag and a wheel to its observer, and places a view inside the pitch limit", () => {
	const input = createInput(), heard = [], before = input.camera();
	input.observeCamera( view => heard.push( view ) );
	input.accept( { kind: "pointer", x: 100, y: 100, buttons: 2, timeMs: 0 } );
	input.accept( { kind: "pointer", x: 120, y: 100, buttons: 2, timeMs: 1 } );
	input.accept( { kind: "wheel", delta: -120, timeMs: 2 } );
	// The press itself turns nothing; the drag and the wheel each report.
	assert.equal( heard.length, 2 );
	// 20 px at input.ts DRAG_RADIANS_PER_PIXEL (.005).
	assert.ok( Math.abs( heard[0].yaw - before.yaw - .1 ) < 1e-9 );
	assert.equal( heard[1].yaw, heard[0].yaw );
	assert.notEqual( heard[1].distance, heard[0].distance );
	input.observeCamera( null );
	input.accept( { kind: "pointer", x: 140, y: 100, buttons: 2, timeMs: 3 } );
	assert.equal( heard.length, 2 );
	input.placeCamera( { yaw: 1.25, pitch: 9, distance: 42 } );
	const placed = input.camera();
	assert.equal( placed.yaw, 1.25 );
	assert.equal( placed.distance, 42 );
	assert.ok( placed.pitch < 9 && placed.pitch > 1 );
	assert.throws( () => input.placeCamera( { yaw: NaN, pitch: 0, distance: 80 } ) );
});

test("the capture samples the camera at the start, each change it is told of (thinned), each checkpoint, and stops", async () => {
	await withWindow( async () => {
		// What the capture handed the input owner (a holder: TypeScript does
		// not follow an assignment made inside the observe callback).
		const hook = /** @type {{ observer: ((view: object) => void) | null }} */ ({ observer: null });
		let view = { yaw: 0, pitch: .3, distance: 80 };
		const camera = { read: () => view, observe: next => hook.observer = next };
		// The recording starts now, on the epoch clock the capture counts from.
		const startedAt = performance.timeOrigin + performance.now();
		const capture = createInputCapture( startedAt, { contains: () => false }, camera );
		const heard = defined( hook.observer );
		// Changes in the same instant as the start sample are thinned away.
		heard( { ...view, yaw: .1 } );
		heard( { ...view, yaw: .2 } );
		view = { ...view, yaw: .5 };
		capture.checkpoint();
		const { cameras } = capture.stop();
		assert.equal( hook.observer, null );
		assert.deepEqual( cameras.map( sample => sample.yaw ), [ 0, .5 ] );
		assert.equal( cameras[0].t, 0 );
	} );
});

test("camera samples join the input timeline in time order, thinned to the player's check interval", () => {
	const recording = {
		cameras: [
			{ t: 90, yaw: 0, pitch: 0, distance: 80 },
			...[ 120, 130, 300 ].map( t => ({ t, yaw: t, pitch: 0, distance: 80 }) )
		]
	};
	const cameras = camerasOf( recording, 100 );
	assert.deepEqual( cameras.map( sample => sample.at ), [ 20, 30, 200 ] );
	const input = [ { at: 10, type: "mousedown" }, { at: 150, type: "mouseup" }, { at: 400, type: "keydown" } ];
	const timeline = cameraTimeline( input, cameras );
	// 30 is closer than CHECK_MS to the sample at 20: dropped.
	assert.deepEqual( timeline.map( event => [ event.type, event.at ] ), [
		[ "mousedown", 10 ],
		[ "camera", 20 ],
		[ "mouseup", 150 ],
		[ "camera", 200 ],
		[ "keydown", 400 ]
	] );
});

test("the track places the recorded view and measures the drift first; with free it only measures", async () => {
	const run = async free => {
		let camera = { yaw: 0, pitch: 0, distance: 80 };
		const placed = [];
		const page = {
			evaluate: async ( fn, view ) => {
				if ( view === undefined ) return { ...camera };
				placed.push( view );
				camera = { ...view };
			}
		};
		const track = createCameraTrack( { page, free } );
		await track.check( { type: "camera", at: 0, yaw: .05, pitch: -.02, distance: 70 } );
		await track.check( { type: "camera", at: 100, yaw: .05, pitch: -.02, distance: 70 } );
		return { placed, report: track.report() };
	};
	const held = await run( false );
	assert.deepEqual( held.placed, [ { yaw: .05, pitch: -.02, distance: 70 }, {
		yaw: .05,
		pitch: -.02,
		distance: 70
	} ] );
	assert.deepEqual( held.report, {
		samples: 2,
		checked: 2,
		held: 2,
		maxDrift: { yaw: .05, pitch: .02, distance: 10 }
	} );
	const measured = await run( true );
	assert.deepEqual( measured.placed, [] );
	assert.equal( measured.report.held, 0 );
	assert.equal( measured.report.maxDrift.distance, 10 );
});

test("the census names what only one side holds, a changed kind on both lists", () => {
	const recorded = [ [ 1, "player" ], [ 2, "monster" ], [ 3, "npc" ] ];
	assert.deepEqual( censusDiff( recorded, [ ...recorded ] ), {
		recorded: 3,
		replayed: 3,
		same: true,
		missing: [],
		extra: []
	} );
	const diff = censusDiff( recorded, [ [ 1, "player" ], [ 2, "pet" ], [ 4, "monster" ] ] );
	assert.equal( diff.same, false );
	assert.deepEqual( diff.missing, [ [ 2, "monster" ], [ 3, "npc" ] ] );
	assert.deepEqual( diff.extra, [ [ 2, "pet" ], [ 4, "monster" ] ] );
});
