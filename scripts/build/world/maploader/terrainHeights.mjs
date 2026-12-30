/*
===========================================================================

terrainHeights.mjs - a region bundle carries its ground heights once

A region's drawn ground (.m, 36 blocks of 17x17 vertices) and its walked
ground (.nvm, one 97x97 grid) hold the same heights in the original files:
in the v1.150 client every vertex of 2122 of the 2123 outdoor regions agrees.
Published twice, the heights were more than half of a region's bytes
(#6782). The navmesh grid is the copy that stays: it is the smaller one, and
the server's walking data is cut from it. The client fills the blocks from
it (worker/world/internal/terrain-heights.ts).

===========================================================================
*/
import { MAPM_TILES_PER_AXIS, MAPM_VERTICES_PER_AXIS } from "../constants.mjs";
import { NAVMESH_HEIGHT_AXIS_VERTICES } from "../navmesh/parseNavmesh.mjs";

const FLOAT_BYTES = 4;

/*
================
blockHeightsMatch

Whether every height of a terrain block stands in the region's grid.
================
*/
function blockHeightsMatch( block, grid ) {
	const firstRow = block.blockZ * MAPM_TILES_PER_AXIS, firstColumn = block.blockX * MAPM_TILES_PER_AXIS;
	return block.heights.every( ( height, vertex ) => {
		const row = firstRow + Math.floor( vertex / MAPM_VERTICES_PER_AXIS );
		const column = firstColumn + vertex % MAPM_VERTICES_PER_AXIS;
		return height === grid.readFloatLE( (row * NAVMESH_HEIGHT_AXIS_VERTICES + column) * FLOAT_BYTES );
	} );
}

/*
================
withoutRepeatedHeights

The region's terrain blocks as published: without their heights where the
region's navmesh (absent for a sector with no .nvm) holds every one of them,
unchanged otherwise. It is all or nothing for a region, so a reader never
mixes the two sources.
================
*/
export function withoutRepeatedHeights( blocks, navmeshRegion ) {
	if ( !navmeshRegion ) return blocks;
	const grid = Buffer.from( navmeshRegion.heightMap, "base64" );
	if ( !blocks.every( block => blockHeightsMatch( block, grid ) ) ) return blocks;
	return blocks.map( ( { heights: _heights, ...block } ) => block );
}
