/*
===========================================================================

replay-dispatch.test.mjs - where the replay recorder taps the world stream

The world session's dispatch (session/world/world-inbound.ts, #6049)
copies a frame into the replay tap only while it records, once per frame
it takes (a frame held behind a references load is not copied when it is
re-presented), and hands the server's replay snapshot to the tap instead
of failing on an unknown transport control.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";

const { createWorldInbound } = await load( "src/engine/runtime/simulation/worker/session/world/world-inbound.ts" );
const { createWorldState } = await load( "src/engine/runtime/simulation/worker/session/world/world-state.ts" );
const { REPLAY_SNAPSHOT_OPCODE } = await load( "src/engine/contracts/opcodes.ts" );

const NATIVE_OPCODE = 0x3013;
const TRANSPORT = "https://shard.example/";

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
inbound

A bound world session's dispatch with a fake tap and references load.
================
*/
function inbound( recording ) {
	const state = createWorldState();
	state.boundThisTransport = true;
	state.transport = TRANSPORT;
	const tapped = [], begun = [], delivered = [];
	let busy = false;
	const dispatch = createWorldInbound( {
		state,
		core: { bootstrap() {}, receive: frame => delivered.push( frame.opcode ) },
		departure: { receive: () => null },
		referenceLoad: { busy: () => busy },
		entryDeadline: { progress() {} },
		attemptEvidence: {},
		replay: {
			recording: () => recording,
			frame: frame => tapped.push( frame.opcode ),
			begin: ( payload, base ) => begun.push( { bytes: payload.length, base } )
		},
		send() {},
		request() {},
		failed( error ) {
			throw new Error( error );
		},
		departed() {}
	} );
	return { dispatch, tapped, begun, delivered, hold: value => busy = value };
}

test("off, the dispatch copies nothing", () => {
	const { dispatch, tapped, delivered } = inbound( false );
	dispatch.receive( { opcode: NATIVE_OPCODE, payload: new Uint8Array( 1 ) } );
	assert.deepEqual( tapped, [] );
	assert.deepEqual( delivered, [ NATIVE_OPCODE ] );
});

test("recording, each frame taken is copied once, held ones only when taken", () => {
	const { dispatch, tapped, hold } = inbound( true );
	hold( true );
	assert.equal( dispatch.receive( { opcode: NATIVE_OPCODE, payload: new Uint8Array( 1 ) } ), false );
	assert.equal( dispatch.receive( { opcode: NATIVE_OPCODE, payload: new Uint8Array( 1 ) } ), false );
	assert.deepEqual( tapped, [], "a frame held behind a references load is not copied yet" );
	hold( false );
	dispatch.receive( { opcode: NATIVE_OPCODE, payload: new Uint8Array( 1 ) } );
	assert.deepEqual( tapped, [ NATIVE_OPCODE ] );
});

test("the replay snapshot goes to the tap under the transport base", () => {
	const { dispatch, begun } = inbound( false );
	dispatch.receive( { opcode: REPLAY_SNAPSHOT_OPCODE, payload: new Uint8Array( 4 ) } );
	assert.deepEqual( begun, [ { bytes: 4, base: TRANSPORT } ] );
});
