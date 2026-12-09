/*
===========================================================================

replay-tap.test.mjs - the replay recorder's copy of the server stream

The world session's tap (session/world/replay-tap.ts, #6049): nothing is
held before a Record press, the recording starts at the snapshot and not
at the press, every later frame lands once and in order in the stream
layout contracts/replay.ts names, and Stop, a cap, the connection's end
or a silent server each end it the way the page expects.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";

const { createReplayTap } = await load( "src/engine/runtime/simulation/worker/session/world/replay-tap.ts" );
const { REPLAY_MAX_MS, REPLAY_RECORD_HEADER_BYTES } = await load( "src/engine/contracts/replay.ts" );
const { ENTER_WORLD_RESULT_OPCODE } = await load( "src/engine/contracts/opcodes.ts" );

const BASE = "https://shard.example/edge/";
const REFERENCE_PATH = `/transport/references/${"a".repeat( 64 )}.json`;
const SNAPSHOT_TIMEOUT_MS = 10000;
const OPCODE_BYTES = 2;
const U32_BYTES = 4;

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
manualClock

The epoch clock the tap reads, moved by the test.
================
*/
function manualClock( start = 1000 ) {
	let now = start;
	return { read: () => now, advance: ms => now += ms };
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
	const view = new DataView( payload.buffer );
	payload[0] = 1;
	view.setUint32( 5, blob.length, true );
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
records

A take's stream back as { t, opcode, payload } in order.
================
*/
function records( take ) {
	const out = [];
	take.chunks.forEach( ( chunk, index ) => {
		const view = new DataView( chunk, 0, take.lengths[index] );
		for ( let at = 0; at < view.byteLength; ) {
			const length = view.getUint32( at + 8, true );
			const opcode = view.getUint16( at + REPLAY_RECORD_HEADER_BYTES, true );
			const start = at + REPLAY_RECORD_HEADER_BYTES + OPCODE_BYTES;
			out.push( {
				t: view.getFloat64( at, true ),
				opcode,
				payload: [ ...new Uint8Array( chunk, start, length - 2 ) ]
			} );
			at += REPLAY_RECORD_HEADER_BYTES + length;
		}
	} );
	return out;
}

/*
================
drain
================
*/
function drain( tap ) {
	const events = [];
	for ( let event = tap.take(); event; event = tap.take() ) events.push( event );
	return events;
}

/*
================
started

A tap recording since a snapshot holding the EnterWorld answer.
================
*/
function started( clock ) {
	const tap = createReplayTap( clock.read );
	assert.equal( tap.request( "Hero" ), true );
	clock.advance( 40 );
	tap.begin( snapshotOf( [ { opcode: ENTER_WORLD_RESULT_OPCODE, payload: enterWorldPayload() } ] ), BASE );
	return tap;
}

test("an idle tap records nothing and reports nothing", () => {
	const clock = manualClock(), tap = createReplayTap( clock.read );
	assert.equal( tap.recording(), false );
	tap.step();
	tap.stop();
	tap.end();
	tap.begin( snapshotOf( [] ), BASE );
	assert.equal( tap.recording(), false, "a snapshot nobody asked for is dropped" );
	assert.deepEqual( drain( tap ), [] );
});

test("the recording starts at the snapshot, not at the press", () => {
	const clock = manualClock();
	const tap = createReplayTap( clock.read );
	tap.request( "Hero" );
	assert.equal( tap.recording(), false, "the press alone records nothing" );
	assert.equal( tap.request( "Hero" ), false, "a second press while waiting is refused" );
	clock.advance( 40 );
	tap.begin( snapshotOf( [] ), BASE );
	assert.equal( tap.recording(), true );
	assert.deepEqual( drain( tap ), [ { kind: "started", at: 1040 } ] );
});

test("every frame after the snapshot lands once, in order, timed from it", () => {
	const clock = manualClock(), tap = started( clock );
	drain( tap );
	clock.advance( 5 );
	tap.frame( { opcode: 0x3013, payload: Uint8Array.of( 1, 2, 3 ) } );
	clock.advance( 20 );
	tap.frame( { opcode: 0xb021, payload: new Uint8Array( 0 ) } );
	tap.stop();
	const [stopped] = drain( tap );
	assert.equal( stopped.kind, "stopped" );
	const take = stopped.take;
	assert.equal( take.character, "Hero" );
	assert.equal( take.startedAt, 1040 );
	assert.equal( take.stoppedAt, 1065 );
	assert.equal( take.frames, 2 );
	assert.equal( take.limit, undefined );
	assert.equal( take.reference, `https://shard.example/edge${REFERENCE_PATH}` );
	assert.equal( new DataView( take.snapshot.buffer ).getUint32( 0, true ), 1, "the snapshot is kept as sent" );
	assert.deepEqual( records( take ), [
		{ t: 5, opcode: 0x3013, payload: [ 1, 2, 3 ] },
		{ t: 25, opcode: 0xb021, payload: [] }
	] );
	assert.equal( tap.recording(), false, "a stopped tap holds nothing" );
});

test("a frame bigger than a buffer gets its own, never split", () => {
	const clock = manualClock(), tap = started( clock );
	const big = new Uint8Array( 5 * 1024 * 1024 ).fill( 7 );
	tap.frame( { opcode: 0x3015, payload: Uint8Array.of( 9 ) } );
	tap.frame( { opcode: 0x3016, payload: big } );
	tap.frame( { opcode: 0x3017, payload: Uint8Array.of( 8 ) } );
	tap.stop();
	const take = drain( tap ).at( -1 ).take;
	assert.equal( take.chunks.length, 3 );
	assert.deepEqual( records( take ).map( record => [ record.opcode, record.payload.length ] ), [
		[ 0x3015, 1 ],
		[ 0x3016, big.length ],
		[ 0x3017, 1 ]
	] );
});

test("the timer ticks once a second, and the time cap saves the take", () => {
	const clock = manualClock(), tap = started( clock );
	drain( tap );
	clock.advance( 400 );
	tap.step();
	clock.advance( 700 );
	tap.step();
	tap.step();
	assert.deepEqual( drain( tap ), [ { kind: "progress", seconds: 1, bytes: 0 } ] );
	clock.advance( REPLAY_MAX_MS );
	tap.step();
	const [event] = drain( tap );
	assert.equal( event.kind, "stopped" );
	assert.equal( event.take.limit, "time" );
	assert.equal( event.take.stoppedAt - event.take.startedAt, 1100 + REPLAY_MAX_MS );
});

test("the connection's end saves a recording and fails a press still waiting", () => {
	const clock = manualClock(), tap = started( clock );
	drain( tap );
	tap.end();
	assert.equal( drain( tap )[0].take.limit, "connection" );
	tap.request( "Hero" );
	tap.end();
	assert.equal( drain( tap )[0].kind, "failed" );
});

test("a press the server never answers fails, and Stop while waiting cancels it", () => {
	const clock = manualClock(), tap = createReplayTap( clock.read );
	tap.request( "Hero" );
	clock.advance( SNAPSHOT_TIMEOUT_MS - 1 );
	tap.step();
	assert.deepEqual( drain( tap ), [] );
	clock.advance( 1 );
	tap.step();
	const [silent] = drain( tap );
	assert.equal( silent.kind, "failed" );
	assert.match( silent.reason, /SRO_REPLAY_SNAPSHOT/ );
	assert.equal( tap.request( "Hero" ), true, "a failed press leaves the tap idle" );
	tap.stop();
	assert.equal( drain( tap )[0].kind, "failed" );
	tap.refuse( "no world" );
	assert.deepEqual( drain( tap ), [ { kind: "failed", reason: "no world" } ] );
});

test("an inline EnterWorld answer names no references file", () => {
	const clock = manualClock(), tap = createReplayTap( clock.read );
	tap.request( "Hero" );
	tap.begin( snapshotOf( [ { opcode: 0x3013, payload: Uint8Array.of( 1 ) } ] ), BASE );
	tap.stop();
	assert.equal( drain( tap ).at( -1 ).take.reference, undefined );
});
