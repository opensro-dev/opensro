/*
===========================================================================

particle-graph-warmup.test.mjs - a long tick range runs over frames, hidden
until it has caught up

The step shader ticks an instance's range on one thread, so a repeating
graph's warm-up ran whole in one dispatch. Party hunt 12-08: frames that
started 6,000 to 34,000 such ticks (up to 1,439 for one instance) were
followed by 100-330 ms GPU stalls. These tests drive the graphs through
their own entry points and read the step words and the graph frame table
the strict fake GPU was sent.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { createStrictGpu, GPU_BUFFER_USAGE, GPU_SHADER_STAGE } from "../helpers/strict-gpu.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.GPUBufferUsage = GPU_BUFFER_USAGE;
globalThis.GPUShaderStage = GPU_SHADER_STAGE;
const { createParticleGraphs } = await import( "../../src/engine/runtime/renderer/device/particle-graphs.ts" );
const { STEP_FROM, STEP_TARGET, STEP_WORDS, STEPS_HEADER } = await import(
	"../../src/engine/runtime/renderer/device/particle-graph-shader.ts"
);
const { GRAPH_FRAME_FLOATS, GRAPH_FRAME_GENERATION, GRAPH_FRAMES_START } = await import(
	"../../src/engine/runtime/renderer/device/particle-layout.ts"
);

// A storage budget far above what one tiny instance needs.
const STORAGE_LIMIT = 1 << 20;
// The words of the stand-in plan and state images.
const IMAGE_WORDS = 64;
// A dungeon emitter's warm-up, as measured (waterup_green_big).
const WARM_UP_TICKS = 1439;
// A range one frame runs whole.
const SHORT_TICKS = 10;
// The most ticks one frame may run: 3.2 s of graph time.
const FRAME_TICKS = 64;
// Frames are given up after this many: a range that never catches up.
const FRAME_LIMIT = 100;
// Enough instances that the step buffer made for one no longer holds them.
const GROWN_INSTANCES = 8;
// The step buffer's and the graph frame table's labels.
const STEP_LABEL = "particle-graph", FRAMES_LABEL = "particle-graph-frames";

/*
================
deviceOf

The strict fake's device as the WebGPU device it stands in for.
================
*/
const deviceOf = gpu => /** @type {GPUDevice} */ (/** @type {unknown} */ (gpu.device));

/*
================
bytesOf

A queue write's bytes, as writeBuffer reads them: offset and size count
elements of a typed array and bytes of an ArrayBuffer.
================
*/
function bytesOf( data, dataOffset = 0, size ) {
	if ( !ArrayBuffer.isView( data ) ) return new Uint8Array( data, dataOffset, size ?? data.byteLength - dataOffset );
	const unit = "BYTES_PER_ELEMENT" in data ? Number( data.BYTES_PER_ELEMENT ) : 1;
	const count = size ?? data.byteLength / unit - dataOffset;
	return new Uint8Array( data.buffer, data.byteOffset + dataOffset * unit, count * unit );
}

/*
================
graphsOnRecord

Graphs on a strict fake whose step uploads are kept as words and whose
graph frame table is mirrored as written.
================
*/
async function graphsOnRecord() {
	const gpu = createStrictGpu(), device = deviceOf( gpu ), steps = [], table = new Uint8Array( STORAGE_LIMIT );
	const writeBuffer = device.queue.writeBuffer.bind( device.queue );
	device.queue.writeBuffer = ( buffer, offset, data, dataOffset, size ) => {
		const bytes = bytesOf( data, dataOffset, size );
		if ( buffer.label === STEP_LABEL ) steps.push( new Uint32Array( bytes.slice().buffer ) );
		if ( buffer.label === FRAMES_LABEL ) table.set( bytes, offset );
		return writeBuffer( buffer, offset, data, dataOffset, size );
	};
	// The frame table goes up through the work port's upload count.
	const work = /** @type {any} */ ({ noteUpload: () => {} });
	const graphs = createParticleGraphs( { device, retire: () => {}, storageLimit: STORAGE_LIMIT, work } );
	await graphs.ready;
	const frameTable = new Float32Array( table.buffer );
	return { graphs, device, steps, frameTable };
}

/*
================
graphStep

One frame's step from the CPU's clock last to target.
================
*/
function graphStep( last, target ) {
	return {
		last,
		target,
		start: 0,
		stop: Infinity,
		keepRoots: true,
		shiftX: 0,
		shiftZ: 0,
		scale: [ 1, 1, 1 ],
		transform: new Float32Array( 16 ),
		job: -1,
		channel: null
	};
}

/*
================
drawn

Whether the frame table names instance id's generation: a row draws only
then (particle-shader.ts retainedActor).
================
*/
function drawn( graphs, frameTable, id ) {
	const at = GRAPH_FRAMES_START + graphs.slot( id ) * GRAPH_FRAME_FLOATS + GRAPH_FRAME_GENERATION;
	return frameTable[at] === graphs.generation( id );
}

/*
================
runFrames

Steps instance id toward target every frame, as character-emitters.ts
does (its clock already at target after the first step), until the step
the GPU was sent reaches it: each frame's [from, target] and whether the
instance drew.
================
*/
function runFrames( record, id, target ) {
	const { graphs, device, steps, frameTable } = record, frames = [];
	let last = -1;
	for ( let frame = 0; frame < FRAME_LIMIT; frame++ ) {
		graphs.beginFrame();
		graphs.step( id, graphStep( last, target ) );
		last = target;
		graphs.encode( device.createCommandEncoder() );
		const words = steps.at( -1 );
		const sent = [ words[STEPS_HEADER + STEP_FROM] | 0, words[STEPS_HEADER + STEP_TARGET] | 0 ];
		frames.push( { sent, drawn: drawn( graphs, frameTable, id ) } );
		if ( sent[1] >= target ) break;
	}
	return frames;
}

test("a warm-up runs over frames, its ticks in order, and draws once caught up", async () => {
	const record = await graphsOnRecord();
	const image = {
		plan: new Uint32Array( IMAGE_WORDS ),
		state: new Uint32Array( IMAGE_WORDS ),
		horizon: WARM_UP_TICKS
	};
	const id = record.graphs.create( image, 0 );
	const frames = runFrames( record, id, WARM_UP_TICKS );
	let from = -1;
	for ( const [i, frame] of frames.entries() ) {
		assert.equal( frame.sent[0], from, `frame ${i} starts where the last stopped` );
		assert.ok(
			frame.sent[1] - frame.sent[0] <= FRAME_TICKS,
			`frame ${i} ran ${frame.sent[1] - frame.sent[0]} ticks`
		);
		from = frame.sent[1];
	}
	assert.equal( from, WARM_UP_TICKS, "the instance caught up" );
	assert.ok( frames.length > 1, "the warm-up took more than one frame" );
	assert.deepEqual( frames.map( frame => frame.drawn ), frames.map( ( _, i ) => i === frames.length - 1 ) );
	record.graphs.dispose();
});

test("steady frames keep one step bind group; a grown step buffer makes one more", async () => {
	const { graphs, device } = await graphsOnRecord();
	let made = 0;
	const createBindGroup = device.createBindGroup.bind( device );
	device.createBindGroup = descriptor => {
		made++;
		return createBindGroup( descriptor );
	};
	const image = () => ({
		plan: new Uint32Array( IMAGE_WORDS ),
		state: new Uint32Array( IMAGE_WORDS ),
		horizon: SHORT_TICKS
	});
	const ids = [ graphs.create( image(), 0 ) ];
	const run = tick => {
		graphs.beginFrame();
		for ( const id of ids ) graphs.step( id, graphStep( tick - 1, tick ) );
		graphs.encode( device.createCommandEncoder() );
	};
	for ( let tick = 0; tick < SHORT_TICKS; tick++ ) run( tick );
	assert.equal( made, 1, "ten frames over the same buffers bind one group" );
	while ( ids.length < GROWN_INSTANCES ) ids.push( graphs.create( image(), 0 ) );
	run( SHORT_TICKS );
	assert.equal( made, 2, "the new step buffer is bound, never the retired one" );
	graphs.dispose();
});

test("a range within a frame's ticks runs whole and draws the same frame", async () => {
	const record = await graphsOnRecord();
	const image = { plan: new Uint32Array( IMAGE_WORDS ), state: new Uint32Array( IMAGE_WORDS ), horizon: SHORT_TICKS };
	const id = record.graphs.create( image, 0 );
	const frames = runFrames( record, id, SHORT_TICKS );
	assert.deepEqual( frames, [ { sent: [ -1, SHORT_TICKS ], drawn: true } ] );
	record.graphs.dispose();
});

test("a report counts the graphs, the ones catching up and the last frame's ticks", async () => {
	const { graphs, device } = await graphsOnRecord();
	const image = () => ({
		plan: new Uint32Array( IMAGE_WORDS ),
		state: new Uint32Array( IMAGE_WORDS ),
		horizon: WARM_UP_TICKS
	});
	const work = () => {
		const facts = graphs.facts();
		return [ facts.graphsAlive, facts.graphsHeld, facts.graphsTicks ];
	};
	const encode = () => graphs.encode( device.createCommandEncoder() );
	assert.deepEqual( work(), [ 0, 0, 0 ] );
	const near = graphs.create( image(), 0 ), far = graphs.create( image(), 0 );
	graphs.step( near, graphStep( -1, SHORT_TICKS - 1 ) );
	graphs.step( far, graphStep( -1, WARM_UP_TICKS ) );
	encode();
	assert.deepEqual( work(), [ 2, 1, SHORT_TICKS + FRAME_TICKS ] );
	encode();
	assert.deepEqual( work(), [ 2, 1, 0 ], "a frame without steps runs none" );
	graphs.release( far );
	assert.deepEqual( work(), [ 1, 0, 0 ] );
	graphs.dispose();
});
