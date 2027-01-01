/*
===========================================================================

spent-buffers.test.mjs - what a load is done with is given back at once

A load passes its bytes from owner to owner: stream chunks, the
compressed file, the decoded file, the decoder's vertex streams. Each is
freed by the owner that used it up (free-bytes.ts), and never while
somebody still reads it. A freed buffer shows as an empty view.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { readBytes } = await import( "@/engine/foundation/assets/read-bytes" );
const { createPackBlocks } = await import( "@/engine/runtime/assets/worker/packs/blocks" );
const { freeSceneStreams, prepareWorldScene, worldSceneTransfers } = await import(
	"@/engine/foundation/rendering/world-scene"
);

const MIB = 1 << 20;
// The blocks a small device keeps (packs/blocks.ts).
const KEPT_BLOCKS = 16;
const DATA_START = 12;

/*
================
streamOf

@param {Uint8Array<ArrayBuffer>[]} chunks
@returns {ReadableStream<Uint8Array>} the chunks, one a read
================
*/
function streamOf( chunks ) {
	return new ReadableStream( {
		start( controller ) {
			for ( const chunk of chunks ) controller.enqueue( chunk );
			controller.close();
		}
	} );
}

/*
================
nextTurn

@returns {Promise<void>} after the timers that are due now
================
*/
function nextTurn() {
	return new Promise( resolve => setTimeout( resolve ) );
}

test("a read frees its chunks once the whole body holds them", async () => {
	for ( const exactSize of [ undefined, 3 ] ) {
		const chunks = [ new Uint8Array( [ 1, 2 ] ), new Uint8Array( [ 3 ] ) ];
		const bytes = await readBytes( streamOf( chunks ), 8, { exactSize } );
		assert.deepEqual( [ ...bytes ], [ 1, 2, 3 ] );
		assert.deepEqual( chunks.map( chunk => chunk.length ), [ 0, 0 ] );
	}
});

test("a body of one chunk is that chunk, and stays", async () => {
	const chunk = new Uint8Array( [ 1, 2 ] );
	assert.equal( await readBytes( streamOf( [ chunk ] ), 8 ), chunk );
	assert.deepEqual( [ ...chunk ], [ 1, 2 ] );
});

test("an owner that keeps the chunks still has them after the read", async () => {
	for ( const exactSize of [ undefined, 3 ] ) {
		/** @type {Uint8Array[]} */
		const held = [];
		const chunks = [ new Uint8Array( [ 1, 2 ] ), new Uint8Array( [ 3 ] ) ];
		await readBytes( streamOf( chunks ), 8, { exactSize, kept: chunk => held.push( chunk ) } );
		assert.deepEqual( held.map( chunk => [ ...chunk ] ), [ [ 1, 2 ], [ 3 ] ] );
	}
});

test("a block past the budget is freed after the reads it answered have copied their part", async () => {
	/** @type {Uint8Array<ArrayBuffer>[]} */
	const downloaded = [];
	const entries = Array.from( { length: KEPT_BLOCKS + 2 }, ( _, i ) => ({
		publicPath: `/assets/m${i}.bin`,
		path: `m${i}.bin`,
		packPath: "large.pack",
		offset: i * MIB,
		length: MIB,
		span: MIB,
		mime: "application/octet-stream",
		sha256: `member-${i}`
	}) );
	const pack = {
		path: "/packs/large.pack",
		bytes: DATA_START + entries.length * MIB,
		sha256: "large",
		assetCount: entries.length,
		entries
	};
	const blocks = createPackBlocks( async ( url, limit, signal, range ) => {
		const bytes = new Uint8Array( limit ).fill( 7 );
		downloaded.push( bytes );
		return bytes;
	}, new AbortController().signal );
	const members = await Promise.all(
		entries.map( entry => blocks.read( "https://assets.test", /** @type {any} */ (pack), DATA_START, entry ) )
	);
	await nextTurn();
	assert.ok( members.every( bytes => bytes.length === MIB && bytes[0] === 7 ) );
	const freed = downloaded.filter( bytes => bytes.length === 0 );
	assert.equal( freed.length, entries.length - KEPT_BLOCKS );
	blocks.dispose();
});

test("a packed scene frees the decoder's streams and keeps its own", () => {
	const identity = new Float32Array( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] );
	const positions = new Float32Array( [ 0, 0, 0, 1, 0, 0, 0, 1, 0 ] ), indices = new Uint32Array( [ 0, 1, 2 ] );
	const scene = /** @type {any} */ ({
		id: "objects:1",
		originRegion: 0x0101,
		warnings: [],
		groups: [ {
			id: "object:1",
			center: [ 0, 0, 0 ],
			radius: 10000,
			material: { color: [ 1, 1, 1, 1 ], alphaCutoff: 0, blend: false, doubleSided: true },
			geometry: {
				positions,
				normals: new Float32Array( 9 ),
				uvs: new Float32Array( 6 ),
				indices,
				instances: identity.slice(),
				transform: identity.slice()
			}
		} ]
	});
	const prepared = prepareWorldScene( scene ).scene;
	freeSceneStreams( scene, prepared );
	assert.deepEqual( [ positions.length, indices.length ], [ 0, 0 ] );
	assert.ok( worldSceneTransfers( prepared ).every( buffer => buffer.byteLength > 0 ) );
	const drawn = prepared.groups[0];
	assert.ok( drawn );
	assert.deepEqual( [ ...drawn.geometry.indices ], [ 0, 1, 2 ] );
});
