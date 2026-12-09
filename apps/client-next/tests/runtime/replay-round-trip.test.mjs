/*
===========================================================================

replay-round-trip.test.mjs - the client's replay file, read by the player

The client writes a replay in two places: the worker's tap keeps the
snapshot and the live frames (replay-tap.ts), and the page writes the
file (replay-file.ts). The player reads it with recording.mjs and
camera-track.mjs. Nothing else ties the two ends to one format, so
these run a real take through the real writer, save the gzip file, and
read it back with the player's own readers: every frame (the snapshot's
on the right side of the server's entry mark), every input, view and
camera sample, the census, the character and the references entry must
come back as they went in.

===========================================================================
*/

import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { root } from "../../tools/project.mjs";
import { entryOf, inputOf, readRecording, viewOf, worldSocket } from "../../tools/perf/replay/recording.mjs";
import { camerasOf } from "../../tools/perf/replay/camera-track.mjs";
import { defined } from "../helpers/defined.mjs";

const { createReplayTap } = await load( "src/engine/runtime/simulation/worker/session/world/replay-tap.ts" );
const { replayFile, replayFileName } = await load( "src/engine/runtime/replay/replay-file.ts" );
const { ENTER_WORLD_RESULT_OPCODE } = await load( "src/engine/contracts/opcodes.ts" );

const ORIGIN = "https://client.example";
const BASE = "https://shard.example/edge/";
const REFERENCE_PATH = `/transport/references/${"b".repeat( 64 )}.json`;
const REFERENCE_BODY = JSON.stringify( { items: [ 1, 2, 3 ] } );
const OPCODE_BYTES = 2;
const U32_BYTES = 4;
const HTTP_OK = 200;
// Bigger than the writer's base64 slice (32 KiB) and than a tap buffer
// (4 MiB): one frame crosses both seams.
const LARGE_FRAME_BYTES = 4.5 * 1024 * 1024;
const START_MS = 1700000000000;

/*
================
load
================
*/
async function load( file ) {
	return import( sourceFileUrl( path.join( root, file ) ).href );
}

/*
================
enterWorldPayload

An accepted EnterWorld answer naming a references file (entry-answer.ts):
[u8 ok][u32 error][u32 blobLen][blob].
================
*/
function enterWorldPayload() {
	const blob = new TextEncoder().encode( JSON.stringify( { v: 2, references: { path: REFERENCE_PATH } } ) );
	const payload = new Uint8Array( 9 + blob.length );
	payload[0] = 1;
	new DataView( payload.buffer ).setUint32( 5, blob.length, true );
	payload.set( blob, 9 );
	return payload;
}

/*
================
snapshotOf

[u32 count][u32 entry] then [u32 len][u16 opcode][payload] per frame, as
the server sends OpReplaySnapshot; the first entry frames answer
ENTER_WORLD (all of them unless told).
================
*/
function snapshotOf( frames, entry = frames.length ) {
	const size = frames.reduce(
		( sum, frame ) => sum + U32_BYTES + OPCODE_BYTES + frame.payload.length,
		2 * U32_BYTES
	);
	const bytes = new Uint8Array( size ), view = new DataView( bytes.buffer );
	view.setUint32( 0, frames.length, true );
	view.setUint32( U32_BYTES, entry, true );
	let at = 2 * U32_BYTES;
	for ( const frame of frames ) {
		view.setUint32( at, OPCODE_BYTES + frame.payload.length, true );
		view.setUint16( at + U32_BYTES, frame.opcode, true );
		bytes.set( frame.payload, at + U32_BYTES + OPCODE_BYTES );
		at += U32_BYTES + OPCODE_BYTES + frame.payload.length;
	}
	return bytes;
}

/*
================
message

One socket message as the player hands it over: [u16 opcode][payload]
in base64.
================
*/
function message( frame ) {
	const bytes = Buffer.alloc( OPCODE_BYTES + frame.payload.length );
	bytes.writeUInt16LE( frame.opcode, 0 );
	bytes.set( frame.payload, OPCODE_BYTES );
	return bytes.toString( "base64" );
}

/*
================
withPage

The page globals the writer reads (location, fetch for the references
file), set for one call and put back.
================
*/
async function withPage( run ) {
	const saved = { location: globalThis.location, fetch: globalThis.fetch };
	const fetched = [];
	globalThis.location = /** @type {Location} */ (/** @type {unknown} */ ({ origin: ORIGIN }));
	globalThis.fetch = async url => {
		fetched.push( url );
		return new Response( REFERENCE_BODY, { status: HTTP_OK } );
	};
	try {
		return await run( fetched );
	} finally {
		globalThis.location = saved.location;
		globalThis.fetch = saved.fetch;
	}
}

/*
================
take

A real tap's take: a snapshot of the given frames, the first entry of
them answering ENTER_WORLD, then the live frames.
================
*/
function take( snapshot, entry, live ) {
	let now = START_MS;
	const tap = createReplayTap( () => now );
	tap.request( "Hero Two" );
	tap.begin( snapshotOf( snapshot, entry ), BASE );
	for ( const frame of live ) {
		now += frame.after;
		tap.frame( frame );
	}
	tap.stop();
	let stopped = null;
	for ( let event = tap.take(); event; event = tap.take() ) stopped = event;
	assert.equal( stopped?.kind, "stopped" );
	return stopped.take;
}

test("a replay written by the client reads back whole through the player's readers", async () => {
	// The EnterWorld answer answers ENTER_WORLD; a spawn answers GAME_READY.
	const snapshot = [
		{ opcode: ENTER_WORLD_RESULT_OPCODE, payload: enterWorldPayload() },
		{ opcode: 0x3015, payload: Uint8Array.of( 4, 5, 6 ) }
	];
	const live = [
		{ after: 30, opcode: 0x3013, payload: Uint8Array.of( 1, 2, 3 ) },
		{ after: 70, opcode: 0x3016, payload: new Uint8Array( LARGE_FRAME_BYTES ).map( ( _, i ) => i & 0xff ) },
		{ after: 5, opcode: 0xb021, payload: new Uint8Array( 0 ) }
	];
	const recorded = take( snapshot, 1, live );
	const capture = {
		input: [ { t: 12, type: "mousedown", x: 10, y: 20, button: 2, buttons: 2, mods: 0 } ],
		views: [ { t: 0, width: 1280, height: 720, dpr: 1.5 } ],
		cameras: [ { t: 0, yaw: .25, pitch: -.5, distance: 80 }, { t: 100, yaw: .75, pitch: -.5, distance: 74 } ],
		census: [ [ 7, "monster" ], [ 9, "player" ] ]
	};
	const dir = await mkdtemp( path.join( tmpdir(), "sro-replay-round-trip-" ) );
	try {
		const file = path.join( dir, replayFileName( recorded ) );
		await withPage( async fetched => {
			const blob = await replayFile( recorded, capture );
			await writeFile( file, Buffer.from( await blob.arrayBuffer() ) );
			assert.deepEqual( fetched, [ `https://shard.example/edge${REFERENCE_PATH}` ] );
		} );
		assert.match( path.basename( file ), /^2023-11-14T22-13-20-000Z-Hero_Two\.sroreplay\.json\.gz$/ );
		const recording = readRecording( file );
		assert.equal( recording.version, 3 );
		assert.equal( recording.origin, ORIGIN );
		assert.equal( recording.frames, live.length );
		assert.deepEqual( entryOf( recording ), { character: "Hero Two", division: "replay" } );

		const socket = worldSocket( recording );
		assert.equal( socket.hello, 0 );
		const opening = defined( socket.opening );
		assert.deepEqual( opening.entry, [ message( snapshot[0] ) ] );
		assert.deepEqual( opening.ready, [ message( snapshot[1] ) ] );
		let at = 0;
		const expected = live.map( frame => [ at += frame.after, message( frame ) ] );
		assert.deepEqual( socket.frames, expected );

		assert.deepEqual( inputOf( recording, 0 ), [ { ...capture.input[0], at: 12 } ] );
		assert.deepEqual( viewOf( recording, 0 ), capture.views[0] );
		assert.deepEqual( camerasOf( recording, 0 ).map( sample => [ sample.at, sample.yaw, sample.distance ] ), [
			[ 0, .25, 80 ],
			[ 100, .75, 74 ]
		] );
		assert.deepEqual( recording.census, capture.census );
		const [reference] = recording.http;
		assert.equal( reference.url, `https://shard.example/edge${REFERENCE_PATH}` );
		assert.equal( Buffer.from( reference.body, "base64" ).toString( "utf8" ), REFERENCE_BODY );
	} finally {
		await rm( dir, { recursive: true, force: true } );
	}
});

test("a take without a references file still writes a file the player reads", async () => {
	const recorded = take( [ { opcode: 0x3015, payload: Uint8Array.of( 1 ) } ], 1, [] );
	const capture = { input: [], views: [], cameras: [], census: [] };
	const dir = await mkdtemp( path.join( tmpdir(), "sro-replay-round-trip-" ) );
	try {
		const file = path.join( dir, "bare.sroreplay.json.gz" );
		await withPage( async fetched => {
			const blob = await replayFile( recorded, capture );
			await writeFile( file, Buffer.from( await blob.arrayBuffer() ) );
			assert.deepEqual( fetched, [] );
		} );
		const recording = readRecording( file );
		assert.deepEqual( recording.http, [] );
		assert.deepEqual( worldSocket( recording ).frames, [] );
		const opening = defined( worldSocket( recording ).opening );
		assert.equal( opening.entry.length, 1 );
		assert.deepEqual( opening.ready, [] );
	} finally {
		await rm( dir, { recursive: true, force: true } );
	}
});
