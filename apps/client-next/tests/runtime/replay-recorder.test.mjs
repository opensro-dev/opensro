/*
===========================================================================

replay-recorder.test.mjs - tests for tools/perf/replay/record.mjs and
camera-track.mjs

The recorder runs the console recorders in the page and the game worker
and drains them; the player keeps the replayed camera on the recorded
one. These pin what a recording keeps (never the login's password or its
keys), how drains from several workers merge, and when the player turns
the camera.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { camerasOf, cameraDrag, cameraTimeline, createCameraTrack } from "../../tools/perf/replay/camera-track.mjs";
import { createSession, drainRecorder, dropBeforeWorld } from "../../tools/perf/replay/record.mjs";

const WIRE_RECORDER = new URL( "../../tools/perf/replay/record-wire.js", import.meta.url );
const ORIGIN = "http://127.0.0.1:5190";
const VIEW = { width: 1600, height: 900, dpr: 1 };

/*
================
wireWorker

record-wire.js run in a stand-in worker scope whose fetch answers every
request with an empty JSON body.
================
*/
function wireWorker() {
	const scope = {
		location: new URL( ORIGIN ),
		performance,
		btoa,
		URL,
		Request,
		Blob,
		BroadcastChannel: class {
			close() {}
		},
		WebSocket: class {},
		WebTransport: class {},
		fetch: async () => new Response( "{}", { headers: { "content-type": "application/json" } } ),
		navigator: { userAgent: "test" }
	};
	scope.self = scope;
	vm.runInNewContext( readFileSync( WIRE_RECORDER, "utf8" ), scope );
	// The recorder replaced fetch and installed __sroRec: untyped here.
	return /** @type {any} */ (scope);
}

test("the wire recorder keeps the enter-world request and never the login's password", async () => {
	const worker = wireWorker();
	const body = route => JSON.stringify( { id: "owner", password: "secret", characterName: "asd2", route } );
	await worker.fetch( `${ORIGIN}/api/title/login`, { method: "POST", body: body( "login" ) } );
	await worker.fetch( `${ORIGIN}/api/auth/enterworld-token`, { method: "POST", body: body( "enter" ) } );
	const http = worker.__sroRec.rec.http;
	assert.equal( http.length, 2 );
	assert.equal( http[0].request, null );
	assert.equal( JSON.parse( http[1].request ).characterName, "asd2" );
	assert.equal( worker.WebTransport, undefined );
});

test("a drain hands over only what is new, and holds an answer until its body is read", () => {
	const socket = { url: "ws://shard", opened: 1, in: [ [ 2, "AA==" ] ], out: [ [ 1, "AQ==" ] ], closed: null };
	const pending = { t: performance.timeOrigin + performance.now(), url: `${ORIGIN}/api/x`, body: null };
	const read = { t: 0, url: `${ORIGIN}/api/y`, body: "e30=" };
	Reflect.set( globalThis, "self", globalThis );
	Reflect.set( globalThis, "__sroRec", {
		rec: { http: [ pending, read ], sockets: [ socket ], input: [ { t: 3 } ], views: [], cameras: [ { t: 4 } ] }
	} );
	try {
		const first = drainRecorder( 10000 );
		assert.ok( first );
		assert.deepEqual( first.http, [ read ] );
		assert.deepEqual( first.sockets[0].in, [ [ 2, "AA==" ] ] );
		assert.equal( first.input.length, 1 );
		const second = drainRecorder( 0 );
		assert.ok( second );
		assert.deepEqual( second.http, [ pending ] );
		assert.deepEqual( second.sockets[0].in, [] );
		assert.deepEqual( second.input, [] );
	} finally {
		Reflect.deleteProperty( globalThis, "__sroRec" );
		Reflect.deleteProperty( globalThis, "self" );
	}
});

test("drains from two workers keep their sockets apart and append to one", () => {
	const session = createSession();
	const drain = ( index, frames ) => ({
		origin: ORIGIN,
		startedAt: "",
		userAgent: "test",
		http: [],
		sockets: [ { index, url: "ws://shard", opened: 1, closed: null, in: frames, out: [] } ],
		input: [],
		views: [],
		cameras: []
	});
	session.merge( 0, drain( 0, [ [ 1, "a" ] ] ) );
	session.merge( 0, drain( 0, [ [ 2, "b" ] ] ) );
	session.merge( 1, drain( 0, [ [ 3, "c" ] ] ) );
	const sockets = session.recording.sockets;
	assert.equal( sockets.length, 2 );
	assert.deepEqual( sockets[0].in, [ [ 1, "a" ], [ 2, "b" ] ] );
	assert.deepEqual( sockets[1].in, [ [ 3, "c" ] ] );
	assert.equal( session.recording.origin, ORIGIN );
});

test("what came before the world's hello, the login typed included, is not saved", () => {
	const recording = {
		sockets: [ { out: [ [ 100, "hello" ] ], in: [] } ],
		input: [ { t: 50, type: "keydown", key: "s" }, { t: 150, type: "keydown", key: "w" } ],
		cameras: [ { t: 60 }, { t: 160 } ]
	};
	dropBeforeWorld( recording );
	assert.deepEqual( recording.input.map( event => event.key ), [ "w" ] );
	assert.deepEqual( recording.cameras, [ { t: 160 } ] );
	const noWorld = { sockets: [], input: [ { t: 1 } ], cameras: [ { t: 1 } ] };
	dropBeforeWorld( noWorld );
	assert.deepEqual( noWorld.input, [] );
});

test("camera samples join the input timeline, marked held while a button is down", () => {
	const recording = {
		cameras: [
			{ t: 90, yaw: 0, pitch: 0, distance: 80 },
			...[ 120, 130, 300 ].map( t => ({ t, yaw: t, pitch: 0, distance: 80 }) )
		]
	};
	const cameras = camerasOf( recording, 100 );
	assert.deepEqual( cameras.map( sample => sample.at ), [ 20, 30, 200 ] );
	const input = [
		{ at: 10, type: "mousedown", x: 5, y: 6, button: 2, buttons: 2 },
		{ at: 150, type: "mouseup", x: 7, y: 8, button: 2, buttons: 0 }
	];
	const timeline = cameraTimeline( input, cameras );
	const samples = timeline.filter( event => event.type === "camera" );
	// 30 is closer than CHECK_MS to the sample at 20: dropped.
	assert.deepEqual( samples.map( sample => sample.at ), [ 20, 200 ] );
	assert.deepEqual( samples.map( sample => sample.held ), [ true, false ] );
	assert.deepEqual( samples[1].pointer, { x: 7, y: 8 } );
	assert.deepEqual( timeline.map( event => event.at ), [ 10, 20, 150, 200 ] );
});

test("the drag turns whole pixels, nothing under one, clamped to a quarter of the window", () => {
	const live = { yaw: 0, pitch: 0, distance: 80 };
	assert.equal( cameraDrag( live, { yaw: .002, pitch: -.002 }, VIEW ), null );
	assert.deepEqual( cameraDrag( live, { yaw: .05, pitch: -.025 }, VIEW ), { dx: 10, dy: -5 } );
	assert.deepEqual( cameraDrag( live, { yaw: 100, pitch: -100 }, VIEW ), { dx: 400, dy: -225 } );
});

test("the track drags a drifted camera back, measures with free, and stops when a drag does nothing", async () => {
	const run = async ( { free, turns } ) => {
		let camera = { yaw: 0, pitch: 0, distance: 80 };
		const sent = [];
		const page = { evaluate: async () => ({ ...camera }) };
		const cdp = {
			send: async ( method, params ) => {
				sent.push( params.type );
				if ( turns && params.type === "mouseReleased" ) camera = { ...camera, yaw: .05 };
			}
		};
		const track = createCameraTrack( { page, cdp, view: VIEW, free } );
		const sample = { yaw: .05, pitch: 0, distance: 80, held: false, pointer: { x: 1, y: 2 } };
		await track.check( sample );
		await track.check( { ...sample, held: true } );
		return { sent, report: track.report() };
	};
	const held = await run( { free: false, turns: true } );
	assert.deepEqual( held.sent, [ "mouseMoved", "mousePressed", "mouseMoved", "mouseReleased", "mouseMoved" ] );
	assert.equal( held.report.drags, 1 );
	assert.equal( held.report.maxDrift.yaw, .05 );
	assert.equal( held.report.off, null );
	const measured = await run( { free: true, turns: true } );
	assert.deepEqual( measured.sent, [] );
	assert.equal( measured.report.checked, 2 );
	const stuck = await run( { free: false, turns: false } );
	assert.equal( stuck.report.drags, 1 );
	assert.match( String( stuck.report.off ), /did not turn/ );
});
