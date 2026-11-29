/*
===========================================================================

meshCloth.test.mjs - native dynamic streams and signed water bump publication

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readMeshCloth } from "../../build/shared/meshCloth.mjs";
import { movableCloth } from "../../build/char/movableCloth.mjs";
import { runPython } from "../../build/shared/pythonRun.mjs";
import { rebuildRoot } from "../../build/world/paths.mjs";

test("BMS cloth preserves mobility, pin flags, ordered edges and force parameters", () => {
	const bytes = Buffer.alloc( 256 ), offsets = [ 0, 0, 0, 64, 84, 140 ];
	bytes.writeUInt32LE( 2, 64 );
	bytes.writeFloatLE( 0, 68 );
	bytes.writeUInt32LE( 1, 72 );
	bytes.writeFloatLE( .5, 76 );
	bytes.writeUInt32LE( 0, 80 );
	bytes.writeUInt32LE( 1, 84 );
	bytes.writeUInt32LE( 0, 88 );
	bytes.writeUInt32LE( 1, 92 );
	bytes.writeFloatLE( 3.5, 96 );
	bytes.writeUInt32LE( 0, 100 );
	bytes.writeUInt32LE( 1, 104 );
	for ( const [i, n] of [ 1, 2, 3, 4, 5, 6, .5 ].entries() ) bytes.writeFloatLE( n, 108 + i * 4 );
	bytes.writeUInt32LE( 7, 136 );
	const actual = readMeshCloth( bytes, offsets, 2, false );
	assert.deepEqual( actual, {
		mobility: [ 0, .5 ],
		pins: [ 1, 0 ],
		constraints: [ [ 0, 1, 3.5 ] ],
		order: [ 0 ],
		force: [ 1, 2, 3 ],
		gravity: 4,
		gravityMobility: 5,
		windMobility: 6,
		damping: .5,
		windPeriod: 7
	} );
	assert.deepEqual( readMeshCloth( bytes, offsets, 2 ).force, [ 1, 2, -3 ] );
	assert.throws( () => readMeshCloth( bytes, offsets, 3 ), /Invalid BMS cloth/ );
	assert.equal( readMeshCloth( bytes, [ 0, 0, 0, 0, 0 ], 2 ), undefined );
	assert.throws( () => readMeshCloth( bytes.subarray( 0, 130 ), offsets, 2 ), /Invalid BMS cloth/ );
});

/*
================
clothStreams

A BMS buffer holding only the two cloth streams: vertices (mobility, pin)
at offsets[3], then edges, their solving order and the force block at
offsets[4].
================
*/
function clothStreams( vertices, edges, order ) {
	const vertexAt = 16, edgeAt = vertexAt + 4 + vertices.length * 8;
	const bytes = Buffer.alloc( edgeAt + 4 + edges.length * 16 + 36 );
	bytes.writeUInt32LE( vertices.length, vertexAt );
	vertices.forEach( ( [mobility, pin], i ) => {
		bytes.writeFloatLE( mobility, vertexAt + 4 + i * 8 );
		bytes.writeUInt32LE( pin, vertexAt + 8 + i * 8 );
	} );
	bytes.writeUInt32LE( edges.length, edgeAt );
	edges.forEach( ( [a, b, rest], i ) => {
		bytes.writeUInt32LE( a, edgeAt + 4 + i * 12 );
		bytes.writeUInt32LE( b, edgeAt + 8 + i * 12 );
		bytes.writeFloatLE( rest, edgeAt + 12 + i * 12 );
	} );
	order.forEach( ( n, i ) => bytes.writeUInt32LE( n, edgeAt + 4 + edges.length * 12 + i * 4 ) );
	const params = edgeAt + 4 + edges.length * 16;
	for ( const [i, n] of [ 1, .5, 2, 0 ].entries() ) bytes.writeFloatLE( n, params + 16 + i * 4 );
	bytes.writeFloatLE( .98, params + 28 );
	bytes.writeUInt32LE( 3, params + 32 );
	return { bytes, offsets: [ 0, 0, 0, vertexAt, edgeAt ] };
}

test("a character GLB drops an edge between two immovable vertices and the solving order renumbered", async () => {
	// v2.355 avatar_w_halloween_2024.bsr holds two such edges, both between
	// pin-1 vertices: A77530 would divide its correction by a zero sum.
	const vertices = [ [ 0, 1 ], [ 0, 1 ], [ .5, 0 ], [ .5, 0 ] ];
	const edges = [ [ 2, 3, 1 ], [ 0, 1, .5 ], [ 1, 2, 1 ], [ 0, 3, 1 ] ];
	const { bytes, offsets } = clothStreams( vertices, edges, [ 3, 1, 0, 2 ] );
	// The reader keeps the native streams; the character publisher drops it.
	assert.equal( readMeshCloth( bytes, offsets, 4, false ).constraints.length, 4 );
	const cloth = movableCloth( readMeshCloth( bytes, offsets, 4, false ) );
	assert.deepEqual( cloth.constraints, [ [ 2, 3, 1 ], [ 1, 2, 1 ], [ 0, 3, 1 ] ] );
	// Solving order 3,1,0,2 without edge 1, in the kept edges' new indexes.
	assert.deepEqual( cloth.order, [ 2, 0, 1 ] );
	// The production decoder admits it and the solver keeps every vertex finite.
	const { clothData, createCloth } = await import(
		"../../../apps/client-next/src/engine/foundation/animation/cloth.ts"
	);
	const data = clothData( cloth, 4 );
	const anchors = Float32Array.of( 0, 0, 0, .5, 0, 0, .5, -1, 0, 0, -1, 0 );
	const solver = createCloth( data, anchors );
	let positions;
	for ( let frame = 0; frame < 10; frame++ ) {
		positions = solver.advance( {
			anchors,
			deltaMs: 50,
			enabled: true,
			direction: [ 1, 0, 0 ],
			speed: 1,
			random: () => 0
		} );
	}
	assert.ok( positions.every( Number.isFinite ) );
	// The pins stay on their anchors.
	assert.deepEqual( [ ...positions.subarray( 0, 6 ) ], [ ...anchors.subarray( 0, 6 ) ] );
	// A broken native traversal is refused, never filtered into shape.
	const parsed = readMeshCloth( bytes, offsets, 4, false );
	for ( const order of [ [ 3, 1, 0 ], [ 3, 1, 1, 2 ], [ 3, 1, 0, 4 ] ] ) {
		assert.throws( () => movableCloth( { ...parsed, order } ), /Invalid native cloth traversal/ );
	}
	assert.throws(
		() => movableCloth( { ...parsed, constraints: [ ...parsed.constraints.slice( 0, 3 ), [ 0, 9, 1 ] ] } ),
		/Invalid native cloth traversal/
	);
	assert.throws( () => movableCloth( { ...parsed, mobility: [ 0, 0, NaN, .5 ] } ), /Invalid native cloth traversal/ );
	// Every edge immovable: there is no cloth to simulate.
	const still = clothStreams( vertices.slice( 0, 2 ), [ [ 0, 1, .5 ] ], [ 0 ] );
	assert.equal( movableCloth( readMeshCloth( still.bytes, still.offsets, 2, false ) ), undefined );
});

test("water bump publisher uses blue, wrapped neighbors and signed truncation", async () => {
	const temp = await mkdtemp( path.join( tmpdir(), "sro-water-" ) );
	try {
		const code = `import importlib.util,sys
from PIL import Image
from pathlib import Path
spec=importlib.util.spec_from_file_location('water',sys.argv[1])
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
root=Path(sys.argv[2])
image=Image.new('RGBA',(3,3))
image.putdata([(200,150,b,255) for b in [0,20,40,3,99,9,50,60,80]])
image.save(root/'source.png')
module.convert(root/'source.png',root/'bump.png')
out=Image.open(root/'bump.png')
assert out.getpixel((0,0)) == (138,151,0,255),out.getpixel((0,0))
assert out.getpixel((1,1)) == (125,108,0,255),out.getpixel((1,1))
assert out.getpixel((2,0)) == (138,163,0,255),out.getpixel((2,0))
`;
		await runPython( [ "-c", code, path.join( rebuildRoot, "scripts/build/world/assets/water_bump.py" ), temp ], {
			task: "water bump fixture"
		} );
	} finally {
		await rm( temp, { recursive: true, force: true } );
	}
});
