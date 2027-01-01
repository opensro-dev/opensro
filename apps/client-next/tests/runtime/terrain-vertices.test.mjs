/*
===========================================================================

terrain-vertices.test.mjs - region terrain keeps one byte a vertex

Covers foundation/rendering/terrain-vertices.ts and its users: the vertices
a region's terrain writes to the GPU are bit for bit the packed stream of
the decoder's own attributes, after admission and after a seam patch; a
group that breaks the terrain rule keeps its packed stream; picking reads
the same uv and alpha from either form.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { geometryFake } from "../helpers/geometry-commands.mjs";

const { createWorldDecoder } = await import( "@/engine/runtime/assets/worker/world/world" );
const { prepareWorldScene } = await import( "@/engine/foundation/rendering/world-scene" );
const { packGeometryVertices } = await import( "@/engine/foundation/rendering/geometry-vertices" );
const { createTerrainLayers } = await import( "@/engine/runtime/renderer/world/terrain-layers" );
const { expandTerrain } = await import( "@/engine/foundation/rendering/terrain-vertices" );
const { pickGeometry } = await import( "@/engine/foundation/rendering/picking" );

const VERTEX_FLOATS = 14;
const AXIS = 17;
const SAMPLES = AXIS * AXIS;
const ANCHOR = 0x0101;
const IDENTITY = new Float32Array( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] );

/*
================
regionTerrain

The decoded terrain part of sector (3, 2) under the anchor: one hilly block
whose textureData picks the tile and the repeat of every sample.
================
*/
function regionTerrain( textureData ) {
	const heights = Array.from( { length: SAMPLES }, ( _, i ) => (i * 7 % 13) + i / 64 );
	const referencedTiles = Array.from( { length: 5 }, ( _, textureId ) => ({
		textureId,
		imagePublicPath: `/assets/${textureId}.png`
	}) );
	const bundle = {
		source: { sectorX: 3, sectorY: 2 },
		terrain: { blocks: [ { blockX: 4, blockZ: 1, heights, textureData } ] },
		terrainTextures: { tileCatalog: { referencedTiles } },
		objects: { placements: [], resources: { meshes: [], bsr: [], materialSets: [] } }
	};
	return createWorldDecoder().decode( new TextEncoder().encode( JSON.stringify( bundle ) ), false, {
		origin: ANCHOR,
		part: "terrain"
	} );
}

/*
================
mixed

Texture words with several tiles and every scale code side by side.
================
*/
function mixed() {
	return Array.from(
		{ length: SAMPLES },
		( _, i ) => (Math.floor( i / AXIS / 3 ) + Math.floor( i % AXIS / 4 )) % 5 | ((i % 6) << 13)
	);
}

/*
================
expanded
================
*/
function expanded( group, start, count ) {
	const out = new Float32Array( count * VERTEX_FLOATS );
	expandTerrain( group.geometry, start, count, out );
	return out;
}

test("a region's terrain expands to the packed stream of its decoded attributes", () => {
	const scene = regionTerrain( mixed() );
	const wanted = new Map( scene.groups.map( g => [ g.id, packGeometryVertices( g.geometry ) ] ) );
	const { groups } = prepareWorldScene( scene ).scene;
	assert.ok( groups.some( g => g.material.blend ) && groups.some( g => !g.material.blend ) );
	for ( const group of groups ) {
		assert.equal( group.geometry.vertices, undefined, group.id );
		assert.equal( group.geometry.uvs, undefined, group.id );
		const want = wanted.get( group.id ) ?? new Float32Array( 0 );
		assert.ok( want.length, group.id );
		assert.deepEqual( expanded( group, 0, want.length / VERTEX_FLOATS ), want, group.id );
	}
});

test("one texture over a whole block takes one vertex a grid sample at every level", () => {
	const ranges = regionTerrain( Array( SAMPLES ).fill( 1 ) ).groups[0].ranges ?? [];
	assert.deepEqual( ranges.map( range => range.vertexCount ), [ 289, 81, 25, 9 ] );
	assert.deepEqual( ranges.map( range => range.indexCount ), [ 1536, 384, 96, 24 ] );
});

test("a group that breaks the terrain rule keeps its packed stream", () => {
	for ( const stream of [ "normals", "uvs", "colors", "maskUVs" ] ) {
		const scene = regionTerrain( mixed() ), group = scene.groups[0];
		group.geometry[stream][5] = .375;
		const want = packGeometryVertices( group.geometry );
		const geometry = prepareWorldScene( scene ).scene.groups[0].geometry;
		assert.equal( geometry.corners, undefined, stream );
		assert.deepEqual( geometry.vertices, want, stream );
	}
});

test("a layer writes a member's expanded vertices, and a seam patch its moved ones", () => {
	const scene = prepareWorldScene( regionTerrain( mixed() ) ).scene, group = scene.groups[0];
	const layers = createTerrainLayers(), written = [];
	const geometry = {
		...geometryFake(),
		streamVertices( draw, base, vertices ) {
			written.push( { base, vertices: vertices.slice() } );
		}
	};
	layers.admit( geometry, scene, group, undefined );
	const count = group.geometry.positions.length / 3;
	assert.deepEqual( written, [ { base: 0, vertices: expanded( group, 0, count ) } ] );
	group.geometry.positions[2 * 3 + 1] = 77;
	layers.updatePositions( geometry, group, group.geometry.positions, [ [ 2, 3 ] ] );
	assert.equal( written[1].base, 2 );
	assert.equal( written[1].vertices[1], 77 );
	assert.deepEqual( written[1].vertices, expanded( group, 2, 3 ) );
});

test("terrain picks the same from its corner bytes as from its split streams", () => {
	const scene = regionTerrain( mixed() );
	const split = scene.groups.map( g => ({ ...g.geometry, material: g.material }) );
	const { groups } = prepareWorldScene( scene ).scene;
	// A 2x1 mask: the left texel clear, the right one opaque.
	const surface = { alpha: { width: 2, height: 1, pixels: Uint8Array.of( 0, 255 ) } };
	const answers = { hit: 0, miss: 0 };
	for ( let i = 0; i < 400; i++ ) {
		const start = [ 16 * 320 + i % 20 * 16 + 3, 500, 7 * 320 + Math.floor( i / 20 ) * 16 + 5 ];
		const ray = { start, delta: [ 0, -1000, 0 ] }, at = i % groups.length;
		const want = pickGeometry( ray, split[at], IDENTITY, undefined, surface );
		assert.equal( pickGeometry( ray, groups[at].geometry, IDENTITY, undefined, surface ), want );
		answers[want === null ? "miss" : "hit"]++;
	}
	assert.ok( answers.hit > 0 && answers.miss > 0, JSON.stringify( answers ) );
});
