/*
===========================================================================

treasureChestTexture.mjs - the Golden Treasure Rush chest's texture

Port-only, custom (SRO_SERVER_MISSIONS, docs/features/SERVER_MISSIONS.md;
the owner's pick, 2026-12-14). The Golden chest is the Qin-Shi box's
mesh wearing drop_ch_equip's texture, as the v1.150 file
res/npc/treasurebox.bsr pairs them. That texture is an item's: its own
UVs do not match the box, and the box faces that fall on its cut-out
(alpha 0) would draw black. Those texels take the Qin-Shi box's own
texture instead, recoloured red and gold, so the box keeps that
texture's ornaments, details and nuances where the item texture has
nothing.

The inside of the box (the lid's underside and the body's top, the
faces only an open lid shows) reads one UV island of its own, which no
outside face reads. That island takes the Qin-Shi box's texture whole,
in a darker bordeaux, for depth against the outside. Its colour bleeds a
few texels past its faces, never onto a texel an outside face reads, so
filtering and mip levels do not darken the seams.

The recipe's numbers are the only source: no recoloured pixels live in
the repository. The texture is built from the two native files at bake
time and embedded in the chest's GLB as a PNG.

===========================================================================
*/
import { decodeGameImage } from "../textures/gameImages.mjs";
import { readDataAssetSync } from "../shared/jmxAssetIO.mjs";

const RGBA = 4;
// The cut-out test: drop_ch_equip is DXT1, whose punch-through texels
// decode at alpha 0 and every other texel at 255.
const OPAQUE_ALPHA = 128;
// Faces whose normal is this close to straight down or up are the lid's
// underside and the body's top.
const FLAT_NORMAL_Y = 0.8;
// The lid's underside sits on the lid's lowest band: within this many
// model units of its lowest vertex (the knobs' small down faces sit
// higher).
const LID_UNDERSIDE_BAND = 1;
// How far the inside colour reaches past its faces, in texels.
const BLEED_TEXELS = 2;
// Rec. 601 luma weights.
const LUMA = [ 0.299, 0.587, 0.114 ];
// The share of the box texture's texels clipped at each end before its
// luma range is stretched over a ramp.
const LUMA_CLIP = 0.02;
// Luma ramps (shadow, middle, highlight), sRGB bytes. Outside: the
// lacquer red and gold of drop_ch_equip. Inside: a darker bordeaux with
// muted gold.
export const OUTER_RAMP = [ [ 52, 6, 4 ], [ 168, 30, 20 ], [ 236, 188, 80 ] ];
export const INNER_RAMP = [ [ 34, 4, 10 ], [ 104, 16, 30 ], [ 184, 124, 64 ] ];

/*
================
dominantBone

A vertex's heavier bone of its two (parseSkinnedBms).
================
*/
function dominantBone( mesh, vertex ) {
	const first = mesh.boneWeights[vertex * 2] >= mesh.boneWeights[vertex * 2 + 1];
	return mesh.boneIndices[vertex * 2 + (first ? 0 : 1)];
}

/*
================
faceShape

A triangle's dominant bone (its first vertex's), unit normal y and
centroid y, from its winding.
================
*/
function faceShape( mesh, face ) {
	const [a, b, c] = [ 0, 1, 2 ].map( k => mesh.indices[face * 3 + k] );
	const at = ( v, axis ) => mesh.positions[v * 3 + axis];
	const e1 = [ 0, 1, 2 ].map( axis => at( b, axis ) - at( a, axis ) );
	const e2 = [ 0, 1, 2 ].map( axis => at( c, axis ) - at( a, axis ) );
	const normal = [ e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0] ];
	const length = Math.hypot( ...normal ) || 1;
	return {
		bone: dominantBone( mesh, a ),
		normalY: normal[1] / length,
		centroidY: (at( a, 1 ) + at( b, 1 ) + at( c, 1 )) / 3
	};
}

/*
================
lidUndersideFaces

The lid's bone is the highest vertex's; its underside is its flat,
downward faces on its lowest band.
================
*/
function lidUndersideFaces( mesh ) {
	let top = 0;
	for ( let v = 1; v < mesh.vertexCount; v++ ) {
		if ( mesh.positions[v * 3 + 1] > mesh.positions[top * 3 + 1] ) top = v;
	}
	const lid = dominantBone( mesh, top );
	let lowest = Infinity;
	for ( let v = 0; v < mesh.vertexCount; v++ ) {
		if ( dominantBone( mesh, v ) === lid ) lowest = Math.min( lowest, mesh.positions[v * 3 + 1] );
	}
	const faces = [];
	for ( let face = 0; face < mesh.triangleCount; face++ ) {
		const shape = faceShape( mesh, face );
		if ( shape.bone !== lid || shape.normalY > -FLAT_NORMAL_Y ) continue;
		if ( shape.centroidY - lowest <= LID_UNDERSIDE_BAND ) faces.push( face );
	}
	return faces;
}

/*
================
rasterize

Marks in mask (size x size) every texel whose centre a face's UV
triangle covers, the UVs wrapping as the sampler's repeat does.
================
*/
function rasterize( mesh, face, mask, size ) {
	const uv = [ 0, 1, 2 ].map( k => {
		const v = mesh.indices[face * 3 + k];
		return [ mesh.uvs[v * 2] * size, mesh.uvs[v * 2 + 1] * size ];
	} );
	const [a, b, c] = uv;
	const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
	if ( area === 0 ) return;
	const edge = ( p, q, x, y ) => ((q[0] - x) * (p[1] - y) - (q[1] - y) * (p[0] - x)) / area;
	const minX = Math.floor( Math.min( a[0], b[0], c[0] ) ), maxX = Math.ceil( Math.max( a[0], b[0], c[0] ) );
	const minY = Math.floor( Math.min( a[1], b[1], c[1] ) ), maxY = Math.ceil( Math.max( a[1], b[1], c[1] ) );
	for ( let y = minY; y <= maxY; y++ ) {
		for ( let x = minX; x <= maxX; x++ ) {
			const px = x + 0.5, py = y + 0.5;
			const w0 = edge( c, b, px, py ), w1 = edge( a, c, px, py );
			if ( w0 < 0 || w1 < 0 || w0 + w1 > 1 ) continue;
			mask[(((y % size) + size) % size) * size + ((x % size) + size) % size] = 1;
		}
	}
}

/*
================
coverage

The texels the faces read.
================
*/
function coverage( mesh, faces, size ) {
	const mask = new Uint8Array( size * size );
	for ( const face of faces ) rasterize( mesh, face, mask, size );
	return mask;
}

/*
================
uvCentroidOn

Whether a face's UV centroid falls on a marked texel.
================
*/
function uvCentroidOn( mesh, face, mask, size ) {
	let u = 0, v = 0;
	for ( let k = 0; k < 3; k++ ) {
		const vertex = mesh.indices[face * 3 + k];
		u += mesh.uvs[vertex * 2] / 3;
		v += mesh.uvs[vertex * 2 + 1] / 3;
	}
	const x = ((Math.floor( u * size ) % size) + size) % size, y = ((Math.floor( v * size ) % size) + size) % size;
	return mask[y * size + x] === 1;
}

/*
================
insideFaces

The faces only an open lid shows: the UV island the lid's underside
reads, grown until no face joins it, by every face that shares one of
its vertices (one UV chart: the rest of the underside) or whose UV
centroid falls on it (a chart drawn over it: the body's top). The
inside and outside face lists split the mesh.
================
*/
export function insideFaces( mesh, size ) {
	const seeds = lidUndersideFaces( mesh );
	const island = coverage( mesh, seeds, size );
	const inside = new Set( seeds );
	const vertices = new Set( seeds.flatMap( face => [ 0, 1, 2 ].map( k => mesh.indices[face * 3 + k] ) ) );
	for ( let grown = seeds.length > 0; grown; ) {
		grown = false;
		for ( let face = 0; face < mesh.triangleCount; face++ ) {
			if ( inside.has( face ) ) continue;
			const corners = [ 0, 1, 2 ].map( k => mesh.indices[face * 3 + k] );
			if ( !corners.some( v => vertices.has( v ) ) && !uvCentroidOn( mesh, face, island, size ) ) continue;
			inside.add( face );
			for ( const v of corners ) vertices.add( v );
			rasterize( mesh, face, island, size );
			grown = true;
		}
	}
	const outside = [];
	for ( let face = 0; face < mesh.triangleCount; face++ ) {
		if ( !inside.has( face ) ) outside.push( face );
	}
	return { inside: [ ...inside ], outside };
}

/*
================
bleed

The mask grown by radius texels, never onto a blocked texel.
================
*/
function bleed( mask, blocked, size, radius ) {
	let current = mask;
	for ( let step = 0; step < radius; step++ ) {
		const next = Uint8Array.from( current );
		for ( let i = 0; i < next.length; i++ ) {
			if ( current[i] || blocked[i] ) continue;
			const x = i % size, y = (i - x) / size;
			const left = y * size + (x + size - 1) % size, right = y * size + (x + 1) % size;
			const up = ((y + size - 1) % size) * size + x, down = ((y + 1) % size) * size + x;
			if ( current[left] || current[right] || current[up] || current[down] ) next[i] = 1;
		}
		current = next;
	}
	return current;
}

/*
================
lumaRange

The luma of the box texture's texels a mask marks (all of them without
one), clipped at LUMA_CLIP at each end, as [low, high]: the span a ramp
stretches over, so each region keeps its own nuances.
================
*/
function lumaRange( image, mask ) {
	const values = [];
	for ( let i = 0; i < image.width * image.height; i++ ) {
		if ( mask && !mask[i] ) continue;
		values.push(
			LUMA[0] * image.rgba[i * RGBA] + LUMA[1] * image.rgba[i * RGBA + 1] + LUMA[2] * image.rgba[i * RGBA + 2]
		);
	}
	const lumas = Float32Array.from( values ).sort();
	const low = lumas[Math.floor( lumas.length * LUMA_CLIP )];
	const high = lumas[Math.ceil( lumas.length * (1 - LUMA_CLIP) ) - 1];
	return [ low, Math.max( high, low + 1 ) ];
}

/*
================
ramped

A texel of the box texture recoloured along a ramp by its luma.
================
*/
export function ramped( rgba, offset, range, ramp ) {
	const luma = LUMA[0] * rgba[offset] + LUMA[1] * rgba[offset + 1] + LUMA[2] * rgba[offset + 2];
	const t = Math.min( 1, Math.max( 0, (luma - range[0]) / (range[1] - range[0]) ) );
	const [from, to, s] = t < 0.5 ? [ ramp[0], ramp[1], t * 2 ] : [ ramp[1], ramp[2], (t - 0.5) * 2 ];
	return from.map( ( channel, i ) => Math.round( channel + (to[i] - channel) * s ) );
}

/*
================
composeGoldenTexture

The Golden chest's texture at the box texture's size: the item texture
(scaled by nearest texel) where it is opaque, the box texture recoloured
along OUTER_RAMP where it is cut out, and along INNER_RAMP over the
inside island. mesh is the chest's body (its UVs and skin).
================
*/
export function composeGoldenTexture( { mesh, itemTexturePath, boxTexturePath } ) {
	const item = decodeGameImage( readDataAssetSync( itemTexturePath ), itemTexturePath );
	const box = decodeGameImage( readDataAssetSync( boxTexturePath ), boxTexturePath );
	if ( box.width !== box.height ) {
		throw Error( `${boxTexturePath}: a ${box.width}x${box.height} box texture, want square` );
	}
	const size = box.width;
	const { inside, outside } = insideFaces( mesh, size );
	const outer = coverage( mesh, outside, size );
	const inner = bleed( coverage( mesh, inside, size ), outer, size, BLEED_TEXELS );
	const outerRange = lumaRange( box ), innerRange = lumaRange( box, inner );
	const rgba = Buffer.alloc( size * size * RGBA );
	for ( let i = 0; i < size * size; i++ ) {
		const x = i % size, y = (i - x) / size;
		const itemAt = (Math.floor( y * item.height / size ) * item.width + Math.floor( x * item.width / size )) * RGBA;
		let colour;
		if ( inner[i] ) colour = ramped( box.rgba, i * RGBA, innerRange, INNER_RAMP );
		else if ( item.rgba[itemAt + 3] < OPAQUE_ALPHA ) colour = ramped( box.rgba, i * RGBA, outerRange, OUTER_RAMP );
		else colour = [ item.rgba[itemAt], item.rgba[itemAt + 1], item.rgba[itemAt + 2] ];
		rgba.set( [ ...colour, 255 ], i * RGBA );
	}
	return { width: size, height: size, rgba, insideFaces: inside.length };
}
