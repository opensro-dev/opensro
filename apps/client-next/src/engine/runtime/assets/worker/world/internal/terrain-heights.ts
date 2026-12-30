/*
===========================================================================

terrain-heights.ts - the ground heights a region bundle carries once

A region's drawn ground (its terrain blocks) and its walked ground (its navmesh
height grid) hold the same heights, so a region file may leave them out of the
blocks (#6782). The decoder and the renderer read heights by block, so they are
filled in from the grid when a bundle is parsed. A file that still carries them
in its blocks is read as it is.

===========================================================================
*/
import { base64Bytes } from "@/engine/foundation/assets/base64";
import type { Block, Bundle } from "./resource-contract";

// A block is 16x16 tiles with a vertex on every corner; a region's grid is
// its 6x6 blocks, which share their edge vertices.
const BLOCK_TILES = 16;
const BLOCK_VERTICES = BLOCK_TILES + 1;
const REGION_BLOCKS = 6;
const GRID_VERTICES = REGION_BLOCKS * BLOCK_TILES + 1;
const FLOAT_BYTES = 4;

/*
================
PublishedBlock

A terrain block as the file holds it.
================
*/
type PublishedBlock = Omit<Block, "heights"> & { heights?: number[]; };

/*
================
blockHeights

One block's 17x17 heights, row by row, out of the region's grid.
================
*/
function blockHeights( block: PublishedBlock, grid: DataView ): number[] {
	const heights: number[] = [];
	const first = (block.blockZ * GRID_VERTICES + block.blockX) * BLOCK_TILES;
	for ( let vertex = 0; vertex < BLOCK_VERTICES * BLOCK_VERTICES; vertex++ ) {
		const row = Math.floor( vertex / BLOCK_VERTICES );
		const at = first + row * GRID_VERTICES + vertex % BLOCK_VERTICES;
		heights.push( grid.getFloat32( at * FLOAT_BYTES, true ) );
	}
	return heights;
}

/*
================
fillTerrainHeights

Gives every terrain block of a freshly parsed bundle its heights. A block
that carries its own keeps them.
================
*/
export function fillTerrainHeights( bundle: Pick<Bundle, "navmesh" | "terrain"> ): void {
	const bare = (bundle.terrain?.blocks as PublishedBlock[] | undefined)?.filter( block => !block.heights ) ?? [];
	if ( !bare.length ) return;
	const heightMap = bundle.navmesh?.regions.find( region => region.dx === 0 && region.dz === 0 )?.heightMap;
	const grid = heightMap === undefined ? undefined : base64Bytes( heightMap );
	if ( grid?.length !== GRID_VERTICES * GRID_VERTICES * FLOAT_BYTES ) {
		throw new Error( "Region terrain has no heights" );
	}
	const view = new DataView( grid.buffer, grid.byteOffset, grid.byteLength );
	for ( const block of bare ) block.heights = blockHeights( block, view );
}
