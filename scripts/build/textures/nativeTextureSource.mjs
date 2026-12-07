/*
===========================================================================

nativeTextureSource.mjs - the one reader of the client's DDJ and DDS images

Every image a build ships from the client's archives leaves through here as
an NTX container (textureContainers.mjs), never as a PNG: the authored
blocks and levels are kept byte for byte where the client can sample them,
and only the pixel layouts WebGPU lacks are widened to BGRA.

	DXT1, DXT3, DXT5   the blocks and levels as authored
	DXT2               BC2: DXT3's blocks with premultiplied colour, which
	                   the retail D3D9 sampler returns as stored
	A8R8G8B8           BGRA as stored (its little-endian byte order)
	X8R8G8B8           BGRA with alpha set opaque
	A1R5G5B5 X1R5G5B5
	R5G6B5 A4R4G4B4    BGRA, each channel widened by repeating its high
	                   bits into its low bits, as the retail decoder does

A DDJ is a 20-byte JMXVDDJ header around a DDS file. Anything else refuses
by name: an image no rule here reads is a gap to read in the binary, not a
format to guess.

===========================================================================
*/
import { ntxContainer } from "./textureContainers.mjs";

export const DDJ_MAGIC = "JMXVDDJ ";
export const DDJ_HEADER_BYTES = 20;
export const DDS_MAGIC = "DDS ";
export const DDS_HEADER_BYTES = 128;
// DDS_HEADER fields, from the file's start (the magic included).
const DDS_FLAGS_OFFSET = 8;
export const DDS_HEIGHT_OFFSET = 12;
export const DDS_WIDTH_OFFSET = 16;
const DDS_PITCH_OFFSET = 20;
export const DDS_MIP_COUNT_OFFSET = 28;
const DDS_PIXEL_FLAGS_OFFSET = 80;
const DDS_FOURCC_OFFSET = 84;
const DDS_BIT_COUNT_OFFSET = 88;
const DDS_RED_MASK_OFFSET = 92;
const DDS_GREEN_MASK_OFFSET = 96;
const DDS_BLUE_MASK_OFFSET = 100;
const DDS_ALPHA_MASK_OFFSET = 104;
// DDSD_PITCH: the header's pitch is the stored row stride.
const DDSD_PITCH = 0x8;
const DDPF_ALPHAPIXELS = 0x1;
const DDPF_FOURCC = 0x4;
// The NTX format codes: D3DFMT values, as native-texture.ts reads them.
export const D3DFMT_A8R8G8B8 = 21;
export const D3DFMT_DXT1 = 0x31545844;
const D3DFMT_DXT2 = 0x32545844;
export const D3DFMT_DXT3 = 0x33545844;
export const D3DFMT_DXT5 = 0x35545844;
const BLOCK_SIDE = 4;
export const COLOR_BLOCK_BYTES = 8;
export const ALPHA_BLOCK_BYTES = 16;
const BGRA_BYTES = 4;
const OPAQUE = 255;
// The block formats, by FourCC: the NTX code each ships as, and its block size.
const BLOCK_FORMATS = new Map( [
	[ D3DFMT_DXT1, { code: D3DFMT_DXT1, blockBytes: COLOR_BLOCK_BYTES } ],
	[ D3DFMT_DXT2, { code: D3DFMT_DXT3, blockBytes: ALPHA_BLOCK_BYTES } ],
	[ D3DFMT_DXT3, { code: D3DFMT_DXT3, blockBytes: ALPHA_BLOCK_BYTES } ],
	[ D3DFMT_DXT5, { code: D3DFMT_DXT5, blockBytes: ALPHA_BLOCK_BYTES } ]
] );
// The packed layouts, by "bits:red:green:blue:alpha" mask key: each
// channel's mask, and whether the alpha mask is the stored alpha.
const PACKED_FORMATS = new Map( [
	[ "32:ff0000:ff00:ff:ff000000", { name: "A8R8G8B8", bits: 32, alpha: true } ],
	[ "32:ff0000:ff00:ff:0", { name: "X8R8G8B8", bits: 32, alpha: false } ],
	// Red in the low byte: none of the retail client's images, but 22
	// mall avatar images of the avatars input (census of a variant tree,
	// 2026-12-03). The channels are read by mask, so the row is the rule.
	[ "32:ff:ff00:ff0000:ff000000", { name: "A8B8G8R8", bits: 32, alpha: true } ],
	[ "32:ff:ff00:ff0000:0", { name: "X8B8G8R8", bits: 32, alpha: false } ],
	[ "16:7c00:3e0:1f:8000", { name: "A1R5G5B5", bits: 16, alpha: true } ],
	[ "16:7c00:3e0:1f:0", { name: "X1R5G5B5", bits: 16, alpha: false } ],
	[ "16:f800:7e0:1f:0", { name: "R5G6B5", bits: 16, alpha: false } ],
	[ "16:f00:f0:f:f000", { name: "A4R4G4B4", bits: 16, alpha: true } ]
] );

/*
================
ddsPayload

The DDS file inside a DDJ, or the bytes themselves when they are one; the
one place a DDJ is unwrapped.
================
*/
export function ddsPayload( bytes, name = "image" ) {
	const buffer = Buffer.from( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	const dds = buffer.toString( "latin1", 0, DDJ_MAGIC.length ) === DDJ_MAGIC ?
		buffer.subarray( DDJ_HEADER_BYTES ) :
		buffer;
	if ( dds.byteLength < DDS_HEADER_BYTES || dds.toString( "latin1", 0, DDS_MAGIC.length ) !== DDS_MAGIC ) {
		throw Error( `${name} is not a DDS or JMXVDDJ image` );
	}
	return dds;
}

/*
================
pixelFormatKey

The packed layout's lookup key; masks in lower-case hex, as PACKED_FORMATS.
================
*/
function pixelFormatKey( dds ) {
	const alphaFlag = dds.readUInt32LE( DDS_PIXEL_FLAGS_OFFSET ) & DDPF_ALPHAPIXELS;
	const masks = [ DDS_RED_MASK_OFFSET, DDS_GREEN_MASK_OFFSET, DDS_BLUE_MASK_OFFSET ]
		.map( offset => dds.readUInt32LE( offset ).toString( 16 ) );
	const alpha = alphaFlag ? dds.readUInt32LE( DDS_ALPHA_MASK_OFFSET ).toString( 16 ) : "0";
	return [ dds.readUInt32LE( DDS_BIT_COUNT_OFFSET ), ...masks, alpha ].join( ":" );
}

/*
================
levelExtent

One level's size: max(1, side >> level) on each side.
================
*/
function levelExtent( width, height, level ) {
	return { width: Math.max( 1, width >> level ), height: Math.max( 1, height >> level ) };
}

/*
================
blockLevels

The authored block levels, each the slice its extent names. A level
smaller than a block still holds one whole block.
================
*/
function blockLevels( dds, header, blockBytes, name ) {
	const levels = [];
	let offset = DDS_HEADER_BYTES;
	for ( let level = 0; level < header.levels; level++ ) {
		const { width, height } = levelExtent( header.width, header.height, level );
		const size = Math.ceil( width / BLOCK_SIDE ) * Math.ceil( height / BLOCK_SIDE ) * blockBytes;
		if ( offset + size > dds.byteLength ) {
			throw Error( `${name} level ${level} runs past its ${dds.byteLength} bytes` );
		}
		levels.push( dds.subarray( offset, offset + size ) );
		offset += size;
	}
	return levels;
}

/*
================
widenChannel

A channel of bits width widened to 8 by repeating its high bits into the
low ones (the retail rule; 4-bit values repeat whole, x * 17).
================
*/
function widenChannel( value, bits ) {
	let wide = value << (8 - bits);
	for ( let filled = bits; filled < 8; filled += bits ) wide |= wide >> bits;
	return wide & OPAQUE;
}

/*
================
packedChannel

One channel of a packed pixel through its mask, widened to 8 bits.
================
*/
function packedChannel( pixel, mask ) {
	if ( !mask ) return OPAQUE;
	const shift = 31 - Math.clz32( mask & -mask );
	const bits = 32 - Math.clz32( mask >>> shift );
	return widenChannel( (pixel & mask) >>> shift, bits );
}

/*
================
packedLevel

One level of a packed layout as BGRA rows: the first level by the header's
pitch when it states one, later levels tightly packed.
================
*/
function packedLevel( dds, offset, extent, layout, stride ) {
	const out = Buffer.alloc( extent.width * extent.height * BGRA_BYTES );
	const masks = layout.masks;
	for ( let y = 0; y < extent.height; y++ ) {
		const row = offset + y * stride;
		for ( let x = 0; x < extent.width; x++ ) {
			const pixel = layout.bits === 32 ? dds.readUInt32LE( row + x * 4 ) : dds.readUInt16LE( row + x * 2 );
			const at = (y * extent.width + x) * BGRA_BYTES;
			out[at] = packedChannel( pixel, masks.blue );
			out[at + 1] = packedChannel( pixel, masks.green );
			out[at + 2] = packedChannel( pixel, masks.red );
			out[at + 3] = layout.alpha ? packedChannel( pixel, masks.alpha ) : OPAQUE;
		}
	}
	return out;
}

/*
================
packedLevels

Every level of a packed layout, widened to BGRA.
================
*/
function packedLevels( dds, header, layout, name ) {
	const pixelBytes = layout.bits / 8;
	const levels = [];
	let offset = DDS_HEADER_BYTES;
	for ( let level = 0; level < header.levels; level++ ) {
		const extent = levelExtent( header.width, header.height, level );
		const stride = level === 0 && header.pitch ? header.pitch : extent.width * pixelBytes;
		const size = stride * (extent.height - 1) + extent.width * pixelBytes;
		if ( stride < extent.width * pixelBytes || offset + size > dds.byteLength ) {
			throw Error( `${name} level ${level} runs past its ${dds.byteLength} bytes` );
		}
		levels.push( packedLevel( dds, offset, extent, layout, stride ) );
		offset += stride * extent.height;
	}
	return levels;
}

/*
================
readDdsHeader

The header fields the readers need.
================
*/
function readDdsHeader( dds ) {
	const flags = dds.readUInt32LE( DDS_FLAGS_OFFSET );
	return {
		width: dds.readUInt32LE( DDS_WIDTH_OFFSET ),
		height: dds.readUInt32LE( DDS_HEIGHT_OFFSET ),
		levels: Math.max( 1, dds.readUInt32LE( DDS_MIP_COUNT_OFFSET ) ),
		pitch: flags & DDSD_PITCH ? dds.readUInt32LE( DDS_PITCH_OFFSET ) : 0,
		pixelFlags: dds.readUInt32LE( DDS_PIXEL_FLAGS_OFFSET )
	};
}

/*
================
nativeTextureSurface

A client DDJ or DDS image as NTX parts: { width, height, code, levels }.
name labels a refusal.
================
*/
export function nativeTextureSurface( bytes, name = "image" ) {
	const dds = ddsPayload( bytes, name );
	const header = readDdsHeader( dds );
	if ( !header.width || !header.height ) throw Error( `${name} has no extent` );
	if ( header.pixelFlags & DDPF_FOURCC ) {
		const fourcc = dds.readUInt32LE( DDS_FOURCC_OFFSET );
		const block = BLOCK_FORMATS.get( fourcc );
		if ( !block ) {
			throw Error(
				`${name} has block format ${
					dds.toString( "latin1", DDS_FOURCC_OFFSET, DDS_FOURCC_OFFSET + 4 )
				}, which no rule reads`
			);
		}
		return {
			width: header.width,
			height: header.height,
			code: block.code,
			levels: blockLevels( dds, header, block.blockBytes, name )
		};
	}
	const key = pixelFormatKey( dds );
	const packed = PACKED_FORMATS.get( key );
	if ( !packed ) throw Error( `${name} has pixel layout ${key}, which no rule reads` );
	const masks = {
		red: dds.readUInt32LE( DDS_RED_MASK_OFFSET ),
		green: dds.readUInt32LE( DDS_GREEN_MASK_OFFSET ),
		blue: dds.readUInt32LE( DDS_BLUE_MASK_OFFSET ),
		alpha: packed.alpha ? dds.readUInt32LE( DDS_ALPHA_MASK_OFFSET ) : 0
	};
	const levels = packedLevels( dds, header, { ...packed, masks }, name );
	return { width: header.width, height: header.height, code: D3DFMT_A8R8G8B8, levels };
}

/*
================
nativeTextureFromImage

A client DDJ or DDS image as the NTX container the client loads.
================
*/
export function nativeTextureFromImage( bytes, name ) {
	const { width, height, code, levels } = nativeTextureSurface( bytes, name );
	return ntxContainer( width, height, code, levels );
}
