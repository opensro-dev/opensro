/*
===========================================================================

gpu-socket-readback-lag.test.mjs - socket readbacks that land many frames late

A socket readback names the frame (ticket) whose bones it carries, and the
sockets owner keeps each ticket's job keys until its bones land. A fast
frame rate makes the GPU's map take many frames: a readback that landed
after its keys were overwritten was dropped, and when every readback was
that late none landed again, so socket queries and attached actors kept
the last landed pose while the GPU-drawn mesh moved on (#6282: an idle
character's weapon particles left the blade).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createGpuSockets } = await import( "../../src/engine/runtime/renderer/characters/gpu-sockets.ts" );

// The holder's gid, model and the GPU node its socket reads.
/** @type {any} Only the fields the sockets owner reads. */
const HOLDER = { gid: 7, model: "glaive-holder" };
const NODE = 3;
// The CPU chain's answer: never the GPU bone.
const CPU_SOCKET = new Float32Array( 16 ).fill( -1 );
const FRAMES = 40;

/*
================
laggedChannel

A socket channel whose readback is the bones of the frame lag tickets back,
each bone's first float its ticket.
================
*/
function laggedChannel( lag ) {
	let ticket = 0;
	return {
		available: () => true,
		queue: () => ++ticket,
		readback() {
			const landed = ticket - lag;
			if ( landed < 1 ) return null;
			const bones = new Float32Array( 32 );
			bones[0] = landed;
			return { ticket: landed, bones, count: 1 };
		},
		dispose() {}
	};
}

/*
================
runFrames

Each frame asks for the holder's socket, then queues the frame. Returns
the last answer.
================
*/
function runFrames( lag ) {
	/** @type {any} */
	const pose = {
		gpuOwned: () => true,
		socketNode: () => NODE,
		socket: () => CPU_SOCKET,
		compoundRight: () => new Float32Array( 16 )
	};
	/** @type {any} */
	const poses = { resident: () => pose };
	const sockets = createGpuSockets( poses );
	const channel = laggedChannel( lag );
	/** @type {any} */
	const geometry = { socketChannel: () => channel };
	const streams = { gpuSlot: () => 0 };
	/** @type {any} */
	const groups = [ { batch: { streams, draws: [], particles: [] }, rows: [ HOLDER ], model: { primitives: [] } } ];
	/** @type {Float32Array | null} */
	let answer = null;
	for ( let f = 0; f < FRAMES; f++ ) {
		sockets.begin( geometry, new Map() );
		answer = sockets.socket( HOLDER, pose, "weapon", false );
		sockets.queue( groups );
	}
	return answer;
}

test("a socket read back a few frames late is the GPU bone", () => {
	const lag = 2;
	const answer = runFrames( lag );
	assert.ok( answer );
	assert.notEqual( answer, CPU_SOCKET );
	assert.equal( answer[0], FRAMES - 1 - lag );
});

test("a socket read back many frames late still lands, and keeps moving", () => {
	const lag = 20;
	const answer = runFrames( lag );
	assert.ok( answer );
	assert.notEqual( answer, CPU_SOCKET, "no readback landed" );
	assert.equal( answer[0], FRAMES - 1 - lag );
});
