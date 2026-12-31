/*
===========================================================================

particle-retained-batches.test.mjs - a stream in several retained batches
keeps a place of its own in each

Live 12-06: the renderer failed with "RangeError: offset is out of bounds"
in encodeRetained (Firefox words the same throw "invalid or out-of-range
index"; player report 1579216848258343082, #5952). A retained stream whose
rows read several graph state pages is a member of one batch per page, and
the batch layout kept the stream's frame place on the stream itself: the
last batch laid out overwrote it, so a later dirty write into another
batch landed at that batch's offset - out of bounds when that batch's
store was smaller, silently over a neighbour's frame when it was not.

#5915 gave every batch its own place map (RetainedBatch.at) and made a
dirty write with no place lay the batch out again, but shipped no test.
This pins the failure: one stream in two batches, at a small place in the
first and past the small store's whole mirror in the second, then a dirty
frame the first batch must take at its own place.

===========================================================================
*/

import "../helpers/native-source-loader.mjs";
import { createStrictGpu, GPU_BUFFER_USAGE, GPU_SHADER_STAGE } from "../helpers/strict-gpu.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.GPUBufferUsage = GPU_BUFFER_USAGE;
globalThis.GPUShaderStage = GPU_SHADER_STAGE;
const { createParticleBatches } = await import(
	"../../src/engine/runtime/renderer/device/particle-batches.ts"
);

// Bytes in one word of a store (particle-layout.ts WORD_BYTES).
const WORD_BYTES = 4;
// Descriptor words one dispatch group takes (particle-layout.ts GROUP_WORDS).
const GROUP_WORDS = 4;
// Rows a fake stream draws: streamSize is rows * slots and 64 rows
// (particle-layout.ts WORKGROUP) make one group, so each stream is one.
const STREAM_ROWS = 64;
// Floats in the small streams' frames.
const FRAME_FLOATS = 64;
// Floats in one filler stream's frame, and the fillers ahead of the shared
// stream in the page-1 batch: their frames push its page-1 place to
// 5164 floats, past the 4096-float first mirror a resident store starts
// with (particle-resident.ts), which the page-0 store never outgrows.
const FILLER_FLOATS = 512;
const FILLERS = 10;
// The shared stream's place in each batch, from the layouts above: the
// descriptor words of its batch's groups, then the frames before it.
const SMALL_AT = 2 * GROUP_WORDS + FRAME_FLOATS;
const BIG_AT = (FILLERS + 1) * GROUP_WORDS + FILLERS * FILLER_FLOATS;
// The frame's own table word (particle-layout.ts WORD_TABLE): written
// with the frame, the stream's material table start - 0 for these
// table-less streams, so it never reads the frame's mark.
const WORD_TABLE = 9;
// The frame marks of the first frame and of the dirty second frame.
const FIRST_MARK = 1;
const DIRTY_MARK = 2;

/*
================
deviceOf

The strict fake's device as the WebGPU device it stands in for.
================
*/
const deviceOf = gpu => /** @type {GPUDevice} */ (/** @type {unknown} */ (gpu.device));

/*
================
fakeStream

One retained stream over arena reading statePages, its frame floats long
and filled with mark. initialized: the batch's one initial draw copy is
not what this tests, so it is already done.
================
*/
function fakeStream( arena, statePages, floats, mark ) {
	return {
		rows: STREAM_ROWS,
		slots: 1,
		frames: undefined,
		program: undefined,
		records: new Float32Array( 0 ),
		frame: new Float32Array( floats ).fill( mark ),
		words: new Uint32Array( 0 ),
		table: undefined,
		instances: {},
		bones: {},
		outputStart: 0,
		outputSlots: 0,
		arena,
		bind: () => {},
		bound: false,
		retained: true,
		frameDirty: false,
		shownFrame: -1,
		statePages,
		initialized: true,
		dirtyStart: 0,
		dirtyEnd: 0,
		changed: new Uint8Array( 0 ),
		gpuRows: undefined,
		graphRows: undefined,
		empty: false
	};
}

/*
================
scenario

The batches over a strict GPU with the ports encodeRetained touches
stubbed at their seams: the materials never move (one pack), the arenas
flush to one output, and pages.bind remembers which store buffer each
page's batch bound, so the test reads the uploads per batch. Every queue
write is recorded as the floats it carries.
================
*/
function scenario() {
	const gpu = createStrictGpu(), device = deviceOf( gpu );
	const writes = [], boundPages = new Map();
	const writeBuffer = device.queue.writeBuffer.bind( device.queue );
	device.queue.writeBuffer = ( buffer, byteOffset, data, dataOffset = 0, size ) => {
		const bytes = size ?? data.byteLength - dataOffset;
		const source = ArrayBuffer.isView( data ) ?
			new Uint8Array( data.buffer, data.byteOffset, data.byteLength ) :
			new Uint8Array( /** @type {ArrayBuffer} */ (/** @type {unknown} */ (data)) );
		writes.push( {
			buffer,
			byteOffset,
			floats: new Float32Array( source.slice( dataOffset, dataOffset + bytes ).buffer )
		} );
		writeBuffer( buffer, byteOffset, data, dataOffset, size );
	};
	const fakeBuffer = label => device.createBuffer( { label, size: 4096, usage: 0 } );
	const output = {
		records: fakeBuffer( "output" ),
		instances: fakeBuffer( "output" ),
		bones: fakeBuffer( "output" )
	};
	const tables = fakeBuffer( "tables" ), graphFrames = fakeBuffer( "graph-frames" );
	const ports = {
		device,
		// The batch uploads through the probe (noteUpload ( held.store.upload() )):
		// without one the optional call short-circuits and no store uploads.
		work: { noteUpload: () => {} },
		storageLimit: 1 << 28,
		groupLimit: 4096,
		arenas: { flush: () => output },
		pages: {
			bind: ( buffer, _target, _tables, page ) => {
				boundPages.set( page, buffer );
				return {};
			}
		},
		materials: { packs: () => 1, buffer: () => tables },
		graphs: { framesBuffer: () => graphFrames, stateBuffer: () => fakeBuffer( "graph-state" ) },
		pipeline: () => ({}),
		retire: () => {}
	};
	const batches = createParticleBatches(
		/** @type {import("../../src/engine/runtime/renderer/device/particle-batches.ts").BatchPorts} */ (
			/** @type {unknown} */ (ports)
		)
	);
	return { batches, device, writes, boundPages };
}

/*
================
present

One frame: every stream presents, then the retained batches dispatch.
================
*/
function present( batches, device, streams ) {
	batches.beginFrame();
	for ( const stream of streams ) batches.hold( stream );
	batches.encodeRetained( device.createCommandEncoder(), undefined );
}

/*
================
frameAt

Whether some recorded write to buffer covers the floats [at, at +
FRAME_FLOATS) and they read mark, the frame's table word aside.
================
*/
function frameAt( writes, buffer, at, mark ) {
	for ( const write of writes ) {
		if ( write.buffer !== buffer ) continue;
		const first = at - write.byteOffset / WORD_BYTES;
		if ( first < 0 || first + FRAME_FLOATS > write.floats.length ) continue;
		const region = write.floats.subarray( first, first + FRAME_FLOATS );
		if ( region.every( ( value, i ) => i === WORD_TABLE || value === mark ) ) return true;
	}
	return false;
}

test("a repeated character frame keeps the last output and the next real absence evicts it", () => {
	const { batches, device, writes } = scenario();
	const stream = fakeStream( { pending: [] }, [ 0 ], FRAME_FLOATS, FIRST_MARK );
	present( batches, device, [ stream ] );
	const first = writes.length;
	assert.ok( first > 0 );
	batches.beginFrame();
	batches.repeat();
	batches.encodeRetained( device.createCommandEncoder(), undefined );
	assert.equal( batches.dispatches(), 1 );
	present( batches, device, [ stream ] );
	assert.equal( writes.length, first, "returning stream needs no new layout" );
	present( batches, device, [] );
	present( batches, device, [ stream ] );
	assert.ok( writes.length > first, "an evicted stream rejoins" );
});

test("a stream in two retained batches writes its dirty frame at each batch's own place", () => {
	const { batches, device, writes, boundPages } = scenario();
	const arena = { pending: [] };
	const small = fakeStream( arena, [ 0 ], FRAME_FLOATS, 0 );
	const shared = fakeStream( arena, [ 0, 1 ], FRAME_FLOATS, FIRST_MARK );
	const fillers = Array.from( { length: FILLERS }, () => fakeStream( arena, [ 1 ], FILLER_FLOATS, 0 ) );
	// Join order lays the batches out as the header says: the page-0 batch
	// first (the small stream, then the shared one), the shared stream
	// last in the page-1 batch, behind every filler.
	const streams = [ small, ...fillers, shared ];
	present( batches, device, streams );
	const firstFrameWrites = writes.length;
	assert.ok( frameAt( writes, boundPages.get( 0 ), SMALL_AT, FIRST_MARK ) );
	assert.ok( frameAt( writes, boundPages.get( 1 ), BIG_AT, FIRST_MARK ) );

	shared.frame.fill( DIRTY_MARK );
	shared.frameDirty = true;
	present( batches, device, streams );

	assert.equal( batches.dispatches(), 4 );
	const dirty = writes.slice( firstFrameWrites );
	assert.ok( frameAt( dirty, boundPages.get( 0 ), SMALL_AT, DIRTY_MARK ) );
	assert.ok( frameAt( dirty, boundPages.get( 1 ), BIG_AT, DIRTY_MARK ) );
	for ( const write of writes ) {
		assert.ok(
			write.byteOffset + write.floats.length * WORD_BYTES <= write.buffer.size,
			"a store upload stays inside its buffer"
		);
	}
});
