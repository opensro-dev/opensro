/*
===========================================================================

terrain-tiles.ts - terrain association geometry for one block and detail level

Within a solid pass of a fixed stage the mask is one everywhere. Adjacent
quads can use the same corner. Blend passes need their own mask coordinates.
Distance terrain keeps independent corners for its existing seam updates.

===========================================================================
*/
import { passes, tileUvScale } from "@/engine/foundation/rendering/terrain-associations";
import type { Block } from "./resource-contract";

export const TERRAIN_LEVELS = 4;
const CELLS = 16;
const AXIS = CELLS + 1;
const SAMPLES = AXIS * AXIS;
const CELL_SIZE = 20;
const BLOCK_SIZE = CELLS * CELL_SIZE;
const SOLID = 15;
const QUAD_RESERVE = 4 * 224 + 6 * 16;
const PASS_RESERVE = SAMPLES * 8 + 256;

type Batch = {
	positions: number[];
	normals: number[];
	uvs: number[];
	colors: number[];
	indices: number[];
	maskUVs: number[];
	grid?: Uint16Array;
};
type Pass = ReturnType<typeof passes>[number];

/*
================
addCorner

Cache one-based indices within a single block and material. Zero is free.
================
*/
function addCorner(
	g: Batch,
	block: Block,
	cx: number,
	cz: number,
	p: Pass,
	uv: number,
	step: number,
	corner: number
) {
	const u = corner & 1, v = corner >>> 1;
	const x = p.x + u * step, z = p.z + v * step;
	const sample = z * AXIS + x;
	const held = g.grid?.[sample];
	if ( held ) return held - 1;
	const index = g.positions.length / 3;
	g.positions.push( cx * BLOCK_SIZE + x * CELL_SIZE, block.heights[sample]!, cz * BLOCK_SIZE + z * CELL_SIZE );
	g.normals.push( 0, 1, 0 );
	g.uvs.push( (block.blockX * CELLS + x) * uv, (block.blockZ * CELLS + z) * uv );
	g.colors.push( p.mask & 1, (p.mask >>> 1) & 1, (p.mask >>> 2) & 1, (p.mask >>> 3) & 1 );
	g.maskUVs.push( u, v );
	if ( g.grid ) g.grid[sample] = index + 1;
	return index;
}

/*
================
terrainTiles

Keep the conservative scratch charge per input quad even if corners are shared.
================
*/
export function terrainTiles(
	block: Block,
	cx: number,
	cz: number,
	step: number,
	fixed: boolean,
	reserve: ( bytes: number ) => void
) {
	const builders = new Map<number, Batch>();
	for ( const p of passes( block.textureData, step ) ) {
		reserve( QUAD_RESERVE );
		const solid = p.mask === SOLID;
		const id = p.key * 2 + (solid ? 0 : 1);
		let g = builders.get( id );
		if ( !g ) {
			const share = fixed && solid;
			reserve( PASS_RESERVE + (share ? SAMPLES * Uint16Array.BYTES_PER_ELEMENT : 0) );
			g = {
				positions: [],
				normals: [],
				uvs: [],
				colors: [],
				indices: [],
				maskUVs: [],
				grid: share ? new Uint16Array( SAMPLES ) : undefined
			};
			builders.set( id, g );
		}
		const uv = .25 * tileUvScale( p.key & 7 );
		const a = addCorner( g, block, cx, cz, p, uv, step, 0 );
		const b = addCorner( g, block, cx, cz, p, uv, step, 1 );
		const c = addCorner( g, block, cx, cz, p, uv, step, 2 );
		const d = addCorner( g, block, cx, cz, p, uv, step, 3 );
		if ( ((p.x / step) & 1) === ((p.z / step) & 1) ) g.indices.push( a, c, d, a, d, b );
		else g.indices.push( b, a, c, b, c, d );
	}
	return builders;
}
