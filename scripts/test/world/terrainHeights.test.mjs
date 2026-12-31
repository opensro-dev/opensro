/*
===========================================================================

terrainHeights.test.mjs - a region's heights travel once and come back whole

The builder drops the heights of a region's terrain blocks when its navmesh
grid holds them, and the client fills them in from that grid. The two are
tested against each other: what the client ends up with is what the original
map file said, on whichever side the heights travelled.

===========================================================================
*/
import "../../../apps/client-next/tests/helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { withoutRepeatedHeights } from "../../build/world/maploader/terrainHeights.mjs";

const { fillTerrainHeights } = await import(
	"../../../apps/client-next/src/engine/runtime/assets/worker/world/internal/terrain-heights.ts"
);

const BLOCKS = 6;
const TILES = 16;
const GRID = BLOCKS * TILES + 1;
const VERTICES = TILES + 1;

/*
================
groundAt

A height no other vertex of the region has, with a fraction a 32-bit float
does not hold exactly.
================
*/
function groundAt( row, column ) {
	return Math.fround( row * GRID + column + 0.1 );
}

/*
================
region

The region's blocks as the .m file gives them and its navmesh as published.
================
*/
function region() {
	const grid = new Float32Array( GRID * GRID );
	for ( let i = 0; i < grid.length; i++ ) grid[i] = groundAt( Math.floor( i / GRID ), i % GRID );
	const blocks = Array.from( { length: BLOCKS * BLOCKS }, ( _, i ) => {
		const blockX = i % BLOCKS, blockZ = Math.floor( i / BLOCKS );
		const heights = Array.from(
			{ length: VERTICES * VERTICES },
			( _, v ) => groundAt( blockZ * TILES + Math.floor( v / VERTICES ), blockX * TILES + v % VERTICES )
		);
		return { blockX, blockZ, heights, textureData: [ i ] };
	} );
	const heightMap = Buffer.from( grid.buffer ).toString( "base64" );
	return { blocks, navmesh: { regions: [ { dx: 0, dz: 0, heightMap } ] } };
}

/*
================
published

What a client reads: the bundle after a trip through JSON.
================
*/
function published( blocks, navmesh ) {
	const terrain = { blocks: withoutRepeatedHeights( blocks, navmesh?.regions[0] ) };
	return JSON.parse( JSON.stringify( { terrain, navmesh } ) );
}

test("heights the navmesh repeats are left out, and the client restores every one", () => {
	const { blocks, navmesh } = region();
	const bundle = published( blocks, navmesh );
	assert.ok( bundle.terrain.blocks.every( block => !("heights" in block) ) );
	fillTerrainHeights( bundle );
	assert.deepEqual( bundle.terrain.blocks, blocks );
	assert.ok( blocks[0].heights, "the builder's own blocks keep their heights" );
});

test("a region whose drawn and walked ground differ keeps its own heights", () => {
	const { blocks, navmesh } = region();
	blocks[25].heights[203] += 12;
	const bundle = published( blocks, navmesh );
	assert.deepEqual( bundle.terrain.blocks, blocks );
	fillTerrainHeights( bundle );
	assert.deepEqual( bundle.terrain.blocks, blocks );
});

test("a region without a navmesh keeps its heights", () => {
	const { blocks } = region();
	assert.equal( withoutRepeatedHeights( blocks, undefined ), blocks );
});

test("a bundle with heights nowhere is refused, one without terrain is not", () => {
	const { blocks, navmesh } = region();
	const bundle = published( blocks, navmesh );
	assert.throws( () => fillTerrainHeights( { terrain: bundle.terrain } ), /no heights/ );
	const short = { regions: [ { dx: 0, dz: 0, heightMap: "AAAA" } ] };
	assert.throws( () => fillTerrainHeights( { terrain: bundle.terrain, navmesh: short } ), /no heights/ );
	fillTerrainHeights( { terrain: { blocks: [] } } );
	fillTerrainHeights( {} );
});
