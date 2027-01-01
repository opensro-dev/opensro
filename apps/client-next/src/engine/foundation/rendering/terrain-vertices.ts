/*
===========================================================================

terrain-vertices.ts - a region terrain group's vertices, one byte each

A terrain quad's packed vertex is 14 floats (packGeometryVertices), yet
only its position and one of 64 corner states are its own: the normal is
straight up, the uv is the position on the sector's tile grid times the
association's repeat, and the colour and mask uv are the corner mask's four
bits and the corner itself. A scene of nine regions held about 40 MB of
packed floats on the page for as long as it was resident, to write them to
the GPU once. A group keeps its positions and a corner byte a vertex
instead, and expandTerrain writes the packed floats whenever the GPU needs
them: admission, a layer rebuild, a seam patch, a new device.

encodeTerrain reads every vertex back against its rule and refuses a group
that breaks one; such a group keeps its packed stream.

===========================================================================
*/
import type { Geometry } from "@/engine/contracts/geometry";
import { tileUvScale } from "./terrain-associations";

// The packed vertex: floats a vertex, and where its parts start.
const PACKED_FLOATS = 14;
const PACKED_NORMAL = 3;
const PACKED_UV = 6;
const PACKED_MASK = 8;
const PACKED_CORNER = 12;
const POSITION_FLOATS = 3;
const MASK_BITS = 4;
// The corner byte: the mask's bits below, then the corner's u and v.
const U_BIT = 4;
const V_BIT = 5;
// World units a terrain sample, samples a sector and the texture's base
// repeat a sample (terrain-tiles.ts).
const SAMPLE_SIZE = 20;
const SECTOR_SAMPLES = 96;
const BASE_REPEAT = .25;
// A region id holds its sector's x in the low byte and z in the high one.
const SECTOR_MASK = 255;
const SECTOR_Z_SHIFT = 8;
// A terrain association's scale code: the low bits of its order.
const SCALE_CODE_MASK = 7;

// The sector's first sample on x and z, and the uv a sample.
export type CornerUv = readonly [x: number, z: number, repeat: number];
type CornerStream = { readonly corners: Uint8Array; readonly cornerUv: CornerUv; };
type Streams = Pick<Geometry, "positions" | "normals" | "uvs" | "colors" | "maskUVs">;

/*
================
cornerUvOf

The uv rule of a region's terrain association: origin is the scene's anchor
region, sector the group's own, order its association key.
================
*/
export function cornerUvOf( origin: number, sector: number, order: number ): CornerUv {
	return [
		((sector & SECTOR_MASK) - (origin & SECTOR_MASK)) * SECTOR_SAMPLES,
		((sector >>> SECTOR_Z_SHIFT) - (origin >>> SECTOR_Z_SHIFT)) * SECTOR_SAMPLES,
		BASE_REPEAT * tileUvScale( order & SCALE_CODE_MASK )
	];
}

/*
================
cornerU
================
*/
function cornerU( positions: Float32Array, vertex: number, uv: CornerUv ): number {
	return (positions[vertex * POSITION_FLOATS]! / SAMPLE_SIZE - uv[0]) * uv[2];
}

/*
================
cornerV
================
*/
function cornerV( positions: Float32Array, vertex: number, uv: CornerUv ): number {
	return (positions[vertex * POSITION_FLOATS + 2]! / SAMPLE_SIZE - uv[1]) * uv[2];
}

/*
================
cornerByte

A vertex's corner byte, or -1 when a part breaks the terrain rule.
================
*/
function cornerByte( streams: Streams, vertex: number, uv: CornerUv ): number {
	const normal = vertex * POSITION_FLOATS, pair = vertex * 2, mask = vertex * MASK_BITS;
	const { positions, normals, uvs, colors, maskUVs } = streams;
	const upright = normals![normal] === 0 && normals![normal + 1] === 1 && normals![normal + 2] === 0;
	const tiled = uvs![pair] === cornerU( positions, vertex, uv ) &&
		uvs![pair + 1] === cornerV( positions, vertex, uv );
	let byte = maskUVs![pair]! << U_BIT | maskUVs![pair + 1]! << V_BIT;
	let binary = (maskUVs![pair]! === (byte >>> U_BIT & 1)) && maskUVs![pair + 1]! === (byte >>> V_BIT & 1);
	for ( let bit = 0; bit < MASK_BITS; bit++ ) {
		const set = colors![mask + bit] === 1;
		binary &&= set || colors![mask + bit] === 0;
		if ( set ) byte |= 1 << bit;
	}
	return upright && tiled && binary ? byte : -1;
}

/*
================
encodeTerrain

The corner stream of a terrain group, or undefined when a vertex is not
what the rule gives back bit for bit.
================
*/
export function encodeTerrain( streams: Streams, uv: CornerUv ): CornerStream | undefined {
	if ( !streams.normals || !streams.uvs || !streams.colors || !streams.maskUVs ) return undefined;
	const corners = new Uint8Array( streams.positions.length / POSITION_FLOATS );
	for ( let vertex = 0; vertex < corners.length; vertex++ ) {
		const byte = cornerByte( streams, vertex, uv );
		if ( byte < 0 ) return undefined;
		corners[vertex] = byte;
	}
	return { corners, cornerUv: uv };
}

/*
================
expandTerrain

Writes count packed vertices from start into out, which holds them from its
beginning.
================
*/
export function expandTerrain( geometry: Geometry, start: number, count: number, out: Float32Array ) {
	const positions = geometry.positions, corners = geometry.corners!, uv = geometry.cornerUv!;
	for ( let i = 0; i < count; i++ ) {
		const vertex = start + i, from = vertex * POSITION_FLOATS, to = i * PACKED_FLOATS, byte = corners[vertex]!;
		out[to] = positions[from]!;
		out[to + 1] = positions[from + 1]!;
		out[to + 2] = positions[from + 2]!;
		out[to + PACKED_NORMAL] = 0;
		out[to + PACKED_NORMAL + 1] = 1;
		out[to + PACKED_NORMAL + 2] = 0;
		out[to + PACKED_UV] = cornerU( positions, vertex, uv );
		out[to + PACKED_UV + 1] = cornerV( positions, vertex, uv );
		out[to + PACKED_MASK] = byte & 1;
		out[to + PACKED_MASK + 1] = byte >>> 1 & 1;
		out[to + PACKED_MASK + 2] = byte >>> 2 & 1;
		out[to + PACKED_MASK + 3] = byte >>> 3 & 1;
		out[to + PACKED_CORNER] = byte >>> U_BIT & 1;
		out[to + PACKED_CORNER + 1] = byte >>> V_BIT & 1;
	}
}

/*
================
vertexAlpha

A vertex's colour alpha, from the split colours, the packed stream or the
corner byte, whichever the geometry holds.
================
*/
export function vertexAlpha( geometry: Geometry, vertex: number ): number {
	if ( geometry.colors ) return geometry.colors[vertex * MASK_BITS + 3]!;
	if ( geometry.corners ) return geometry.corners[vertex]! >>> 3 & 1;
	return geometry.vertices![vertex * PACKED_FLOATS + PACKED_MASK + 3]!;
}

/*
================
vertexUv

A vertex's u (axis 0) or v (axis 1), from the same streams.
================
*/
export function vertexUv( geometry: Geometry, vertex: number, axis: number ): number {
	if ( geometry.uvs ) return geometry.uvs[vertex * 2 + axis]!;
	if ( geometry.corners ) return (axis ? cornerV : cornerU)( geometry.positions, vertex, geometry.cornerUv! );
	return geometry.vertices![vertex * PACKED_FLOATS + PACKED_UV + axis]!;
}
