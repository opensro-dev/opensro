/*
===========================================================================

terrain-heights.test.mjs - a region file may carry its heights once

A region whose terrain blocks have no heights is resolved with the ones its
navmesh grid holds, wherever the client parses it: as the scene's centre or as
a neighbour. A region file with its own heights is untouched.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { fillTerrainHeights } = await import(
	"../../src/engine/runtime/assets/worker/world/internal/terrain-heights.ts"
);
const { createWorldResources } = await import(
	"../../src/engine/runtime/assets/worker/world/resources/resources.ts"
);

// A region is 6x6 blocks of 16x16 tiles; neighbouring blocks share an edge.
const TILES = 16;
const VERTICES = TILES + 1;
const BLOCKS = 6;
const GRID = BLOCKS * TILES + 1;
const INDEX = "/index.json";
const SHARED = "/shared.json";
const CATALOG = "/assets/world/world-region-catalog.json";

/*
================
heightAt

A different height at every vertex, none of them a round 32-bit float.
================
*/
function heightAt( row, column ) {
	return Math.fround( row * GRID + column + 0.1 );
}

/*
================
blockHeights
================
*/
function blockHeights( blockX, blockZ ) {
	return Array.from(
		{ length: VERTICES * VERTICES },
		( _, i ) => heightAt( blockZ * TILES + Math.floor( i / VERTICES ), blockX * TILES + i % VERTICES )
	);
}

/*
================
bareRegion

A split outdoor region file whose first and last blocks have no heights.
================
*/
/** @returns {any} a parsed file: the client does not know its shape yet either */
function bareRegion( sectorX ) {
	const grid = Float32Array.from( { length: GRID * GRID }, ( _, i ) => heightAt( Math.floor( i / GRID ), i % GRID ) );
	return {
		source: { sectorX, sectorY: 98 },
		sharedRenderResourcesPublicPath: SHARED,
		terrain: { blocks: [ { blockX: 0, blockZ: 0 }, { blockX: 5, blockZ: 4 } ] },
		terrainTextures: { tileCatalog: { referencedTiles: [] } },
		objects: { resourceIndexPublicPath: INDEX, placements: [] },
		navmesh: { regions: [ { dx: 0, dz: 0, heightMap: Buffer.from( grid.buffer ).toString( "base64" ) } ] }
	};
}

test("the centre and its neighbour both get their heights from the navmesh", async () => {
	/** @type {Record<string, unknown>} */
	const files = {
		"/a.json": bareRegion( 168 ),
		"/b.json": bareRegion( 169 ),
		[INDEX]: { bsr: [], meshFiles: [], materialSets: [] },
		[SHARED]: {},
		[CATALOG]: { regionsById: { "0x62a9": [ { area: "outdoor", bundlePublicPath: "/b.json" } ] } }
	};
	const read = async ( /** @type {string} */ path ) => new TextEncoder().encode( JSON.stringify( files[path] ) );
	const scene = await createWorldResources().resolve( await read( "/a.json" ), read, "/a.json" );
	const sectors = scene.terrain.sectors ?? [];
	assert.deepEqual( sectors.map( sector => sector.sectorX ), [ 168, 169 ] );
	for ( const sector of sectors ) {
		assert.deepEqual( sector.blocks.map( block => block.heights ), [ blockHeights( 0, 0 ), blockHeights( 5, 4 ) ] );
	}
});

test("a block that carries its heights keeps them", () => {
	const region = bareRegion( 168 ), own = Array( VERTICES * VERTICES ).fill( 7 );
	region.terrain.blocks[0].heights = own;
	fillTerrainHeights( region );
	assert.equal( region.terrain.blocks[0].heights, own );
	assert.deepEqual( region.terrain.blocks[1].heights, blockHeights( 5, 4 ) );
	// Today's files: no grid is needed when no block misses its heights.
	region.terrain.blocks[1].heights = own;
	delete region.navmesh;
	fillTerrainHeights( region );
});

test("a region with heights nowhere is refused, one without terrain is not", () => {
	const region = bareRegion( 168 ), empty = bareRegion( 168 );
	delete region.navmesh;
	assert.throws( () => fillTerrainHeights( region ), /no heights/ );
	region.navmesh = { regions: [ { dx: 0, dz: 0, heightMap: "AAAA" } ] };
	assert.throws( () => fillTerrainHeights( region ), /no heights/ );
	delete empty.terrain;
	fillTerrainHeights( empty );
});
