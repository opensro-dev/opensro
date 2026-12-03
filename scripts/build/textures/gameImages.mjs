/*
===========================================================================

gameImages.mjs - a client image as PNG, read from the archives in place

The build used to convert every client image into a PNG tree beside the
extraction (convert_images.py, .generated/intermediate/images, 1.4 GB) and
copy from it. A publisher now asks for the one image it ships: the game
tree reads the archive entry, the image is decoded to RGBA and written as
a PNG. Nothing is kept between builds but the published file.

	.ddj/.dds   nativeTextureSource.mjs, decoded by the client's own decoder
	            (native-texture.ts), so the pixels are the ones the client
	            would sample from the native container
	.tga        uncompressed or RLE, 24 or 32 bits
	.dat/.bmp   Windows BMP, 8/24/32 bits (32-bit ignores the fourth byte,
	            as Pillow did)

The public names keep today's rule: "<Archive>_extracted/<path>.texture" names
<path>.tga, .dat or .bmp when one exists (the plain name went to the
non-DDJ image), else <path>.ddj or .dds; "<stem>.ddj.texture" names the DDJ
whose stem a TGA shares.

===========================================================================
*/
import { deflateSync } from "node:zlib";
import { buildGameTree } from "../../lib/gameTree.mjs";
import { nativeTextureFromImage, nativeTextureSurface } from "./nativeTextureSource.mjs";
import { ntxContainer } from "./textureContainers.mjs";
import { NATIVE_IMAGE_SUFFIX } from "../shared/assetPaths.mjs";
import { decodeNativeSurface } from "../../../apps/client-next/src/engine/foundation/assets/native-texture.ts";

const EXTRACTED_SUFFIX = "_extracted";
// A client image's published name; a DDJ whose stem a TGA/BMP shares
// keeps its extension ahead of the suffix.
const COLLISION_SUFFIX = `.ddj${NATIVE_IMAGE_SUFFIX}`;
// The NTX code of an uncompressed BGRA level (D3DFMT_A8R8G8B8).
const NTX_BGRA = 21;
// A plain .png name prefers the non-DDJ image that shares its stem.
const PLAIN_SOURCES = [ ".tga", ".dat", ".bmp", ".ddj", ".dds" ];
const BLOCK_SOURCES = [ ".ddj", ".dds" ];
const CHANNELS = 4;
// A DDJ wraps its DDS file in a 20-byte JMXVDDJ header; the DDS header's extent.
const DDJ_MAGIC = "JMXVDDJ ";
const DDJ_HEADER_BYTES = 20;
const DDS_HEIGHT_OFFSET = 12;
const DDS_WIDTH_OFFSET = 16;
const OPAQUE = 255;
// The NTX codes nativeTextureSource ships, as the client's format names.
/** @type {Map<number, import("../../../apps/client-next/src/engine/contracts/texture").NativeTexture["format"]>} */
const NTX_FORMATS = new Map( [
	[ 21, "bgra8unorm" ],
	[ 0x31545844, "bc1-rgba-unorm" ],
	[ 0x33545844, "bc2-rgba-unorm" ],
	[ 0x35545844, "bc3-rgba-unorm" ]
] );
// PNG: signature, IHDR (8-bit RGBA, no interlace), filter 0 per row.
const PNG_SIGNATURE = Buffer.from( [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ] );
const PNG_BIT_DEPTH = 8;
const PNG_COLOR_RGBA = 6;
const PNG_IHDR_BYTES = 13;
const CRC_POLYNOMIAL = 0xedb88320;
// TGA header fields.
const TGA_HEADER_BYTES = 18;
const TGA_TRUE_COLOR = 2;
const TGA_RLE_TRUE_COLOR = 10;
const TGA_TOP_ORIGIN = 0x20;
const TGA_RLE_RUN = 0x80;
const TGA_RLE_COUNT = 0x7f;
// BMP header fields.
const BMP_MAGIC = "BM";
const BMP_PIXELS_OFFSET = 10;
const BMP_INFO_OFFSET = 14;
const BMP_BI_RGB = 0;
const BMP_PALETTE_ENTRY = 4;
const BMP_ROW_ALIGN = 4;

const CRC_TABLE = Array.from( { length: 256 }, ( _, value ) => {
	let crc = value;
	for ( let bit = 0; bit < 8; bit++ ) crc = crc & 1 ? CRC_POLYNOMIAL ^ (crc >>> 1) : crc >>> 1;
	return crc >>> 0;
} );

/*
================
crc32
================
*/
function crc32( bytes ) {
	let crc = 0xffffffff;
	for ( const byte of bytes ) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

/*
================
pngChunk
================
*/
function pngChunk( type, data ) {
	const head = Buffer.alloc( 8 );
	head.writeUInt32BE( data.length, 0 );
	head.write( type, 4, "latin1" );
	const crc = Buffer.alloc( 4 );
	crc.writeUInt32BE( crc32( Buffer.concat( [ head.subarray( 4 ), data ] ) ), 0 );
	return Buffer.concat( [ head, data, crc ] );
}

/*
================
pngFromRgba

RGBA rows as an 8-bit RGBA PNG.
================
*/
export function pngFromRgba( width, height, rgba ) {
	const header = Buffer.alloc( PNG_IHDR_BYTES );
	header.writeUInt32BE( width, 0 );
	header.writeUInt32BE( height, 4 );
	header[8] = PNG_BIT_DEPTH;
	header[9] = PNG_COLOR_RGBA;
	const stride = width * CHANNELS;
	const raw = Buffer.alloc( (stride + 1) * height );
	for ( let y = 0; y < height; y++ ) raw.set( rgba.subarray( y * stride, (y + 1) * stride ), y * (stride + 1) + 1 );
	return Buffer.concat( [
		PNG_SIGNATURE,
		pngChunk( "IHDR", header ),
		pngChunk( "IDAT", deflateSync( raw ) ),
		pngChunk( "IEND", Buffer.alloc( 0 ) )
	] );
}

/*
================
blockImage

A DDJ/DDS image's first level as RGBA, through the client's decoder.
================
*/
function blockImage( bytes, name ) {
	const surface = nativeTextureSurface( bytes, name );
	const format = NTX_FORMATS.get( surface.code );
	if ( !format ) throw new Error( `${name}: no client format for NTX code ${surface.code}` );
	const rgba = decodeNativeSurface( {
		width: surface.width,
		height: surface.height,
		format,
		bytes: surface.levels[0]
	} );
	return {
		width: surface.width,
		height: surface.height,
		rgba: Buffer.from( rgba.buffer, rgba.byteOffset, rgba.byteLength )
	};
}

/*
================
tgaPixels

The pixel bytes of a TGA (BGR or BGRA), RLE runs expanded.
================
*/
function tgaPixels( bytes, start, count, pixelBytes, rle ) {
	if ( !rle ) return bytes.subarray( start, start + count * pixelBytes );
	const out = Buffer.alloc( count * pixelBytes );
	let at = start, written = 0;
	while ( written < out.length ) {
		const packet = bytes[at++], length = (packet & TGA_RLE_COUNT) + 1;
		const span = packet & TGA_RLE_RUN ? pixelBytes : length * pixelBytes;
		const source = bytes.subarray( at, at + span );
		at += span;
		if ( !(packet & TGA_RLE_RUN) ) {
			out.set( source, written );
			written += span;
			continue;
		}
		for ( let repeat = 0; repeat < length; repeat++, written += pixelBytes ) out.set( source, written );
	}
	return out;
}

/*
================
tgaImage

A 24- or 32-bit TGA (raw or RLE) as RGBA, top row first.
================
*/
function tgaImage( bytes, name ) {
	const type = bytes[2], bits = bytes[16], descriptor = bytes[17];
	if ( (type !== TGA_TRUE_COLOR && type !== TGA_RLE_TRUE_COLOR) || (bits !== 24 && bits !== 32) ) {
		throw Error( `${name} is a TGA of type ${type} at ${bits} bits, which no rule reads` );
	}
	const width = bytes.readUInt16LE( 12 ), height = bytes.readUInt16LE( 14 ), pixelBytes = bits / 8;
	const start = TGA_HEADER_BYTES + bytes[0] + bytes.readUInt16LE( 5 ) * Math.ceil( bytes[7] / 8 );
	const pixels = tgaPixels( bytes, start, width * height, pixelBytes, type === TGA_RLE_TRUE_COLOR );
	const rgba = Buffer.alloc( width * height * CHANNELS );
	for ( let y = 0; y < height; y++ ) {
		const row = descriptor & TGA_TOP_ORIGIN ? y : height - 1 - y;
		for ( let x = 0; x < width; x++ ) {
			const from = (row * width + x) * pixelBytes, to = (y * width + x) * CHANNELS;
			rgba[to] = pixels[from + 2];
			rgba[to + 1] = pixels[from + 1];
			rgba[to + 2] = pixels[from];
			rgba[to + 3] = pixelBytes === 4 ? pixels[from + 3] : OPAQUE;
		}
	}
	return { width, height, rgba };
}

/*
================
bmpImage

An uncompressed 8-, 24- or 32-bit BMP as opaque RGBA, top row first.
================
*/
function bmpImage( bytes, name ) {
	const headerBytes = bytes.readUInt32LE( BMP_INFO_OFFSET );
	const width = bytes.readInt32LE( BMP_INFO_OFFSET + 4 ), stored = bytes.readInt32LE( BMP_INFO_OFFSET + 8 );
	const bits = bytes.readUInt16LE( BMP_INFO_OFFSET + 14 ), compression = bytes.readUInt32LE( BMP_INFO_OFFSET + 16 );
	if ( compression !== BMP_BI_RGB || ![ 8, 24, 32 ].includes( bits ) ) {
		throw Error( `${name} is a BMP at ${bits} bits, compression ${compression}, which no rule reads` );
	}
	const height = Math.abs( stored ), topDown = stored < 0;
	const paletteStart = BMP_INFO_OFFSET + headerBytes, pixels = bytes.readUInt32LE( BMP_PIXELS_OFFSET );
	const stride = Math.ceil( width * bits / 8 / BMP_ROW_ALIGN ) * BMP_ROW_ALIGN;
	const rgba = Buffer.alloc( width * height * CHANNELS );
	for ( let y = 0; y < height; y++ ) {
		const row = pixels + (topDown ? y : height - 1 - y) * stride;
		for ( let x = 0; x < width; x++ ) {
			const from = bits === 8 ? paletteStart + bytes[row + x] * BMP_PALETTE_ENTRY : row + x * (bits / 8);
			const to = (y * width + x) * CHANNELS;
			rgba[to] = bytes[from + 2];
			rgba[to + 1] = bytes[from + 1];
			rgba[to + 2] = bytes[from];
			rgba[to + 3] = OPAQUE;
		}
	}
	return { width, height, rgba };
}

/*
================
decodeGameImage

Any client image as { width, height, rgba }, by its extension.
================
*/
export function decodeGameImage( bytes, name ) {
	const buffer = Buffer.from( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	const extension = name.slice( name.lastIndexOf( "." ) ).toLowerCase();
	if ( BLOCK_SOURCES.includes( extension ) ) return blockImage( buffer, name );
	if ( extension === ".tga" ) return tgaImage( buffer, name );
	if ( buffer.toString( "latin1", 0, 2 ) === BMP_MAGIC ) return bmpImage( buffer, name );
	throw Error( `${name} is not an image any rule reads` );
}

/*
================
gameImageSource

The game path behind a published image name ("<Archive>_extracted/<path>.texture"
or ".ddj.texture"), or null when the archives hold none.
================
*/
export async function gameImageSource( relativePng, tree = buildGameTree() ) {
	const normalized = relativePng.replaceAll( "\\", "/" ).replace( /^\/+/, "" );
	const slash = normalized.indexOf( "/" );
	const folder = normalized.slice( 0, slash );
	if ( !folder.endsWith( EXTRACTED_SUFFIX ) ) throw Error( `${relativePng} is not under an archive's image folder` );
	const archive = folder.slice( 0, -EXTRACTED_SUFFIX.length );
	const inner = normalized.slice( slash + 1 );
	const lower = inner.toLowerCase();
	const collision = lower.endsWith( COLLISION_SUFFIX );
	if ( !collision && !lower.endsWith( NATIVE_IMAGE_SUFFIX ) ) {
		throw Error( `${relativePng} is not a ${NATIVE_IMAGE_SUFFIX} name` );
	}
	const stem = inner.slice( 0, -(collision ? COLLISION_SUFFIX : NATIVE_IMAGE_SUFFIX).length );
	for ( const extension of collision ? [ ".ddj" ] : PLAIN_SOURCES ) {
		const gamePath = `${archive}/${stem}${extension}`;
		if ( await tree.exists( gamePath ) ) return gamePath;
	}
	return null;
}

/*
================
gameImageTexture

A client image as the NTX container the client loads, by game path: a
DDJ or DDS keeps its own blocks or packed levels (nativeTextureSource),
a TGA/BMP/DAT becomes one BGRA level. No PNG on the way.
================
*/
export function gameImageTexture( gamePath, tree = buildGameTree() ) {
	const bytes = tree.read( gamePath );
	const extension = gamePath.slice( gamePath.lastIndexOf( "." ) ).toLowerCase();
	if ( BLOCK_SOURCES.includes( extension ) ) return nativeTextureFromImage( bytes, gamePath );
	const { width, height, rgba } = decodeGameImage( bytes, gamePath );
	return ntxContainer( width, height, NTX_BGRA, [ bgraOf( rgba ) ] );
}

/*
================
bgraOf

RGBA pixels as the BGRA bytes an NTX level holds.
================
*/
function bgraOf( rgba ) {
	const bgra = Buffer.from( rgba );
	for ( let i = 0; i < bgra.length; i += CHANNELS ) {
		bgra[i] = rgba[i + 2];
		bgra[i + 2] = rgba[i];
	}
	return bgra;
}

/*
================
gameImagePng

A client image's PNG bytes, by game path: for the images the build draws
from archive data (the water bump, model textures inside a GLB).
================
*/
export async function gameImagePng( gamePath, tree = buildGameTree() ) {
	return gameImagePngSync( gamePath, tree );
}

/*
================
gameImagePngSync

The same for synchronous builders (the game tree reads synchronously).
================
*/
export function gameImagePngSync( gamePath, tree = buildGameTree() ) {
	const { width, height, rgba } = decodeGameImage( tree.read( gamePath ), gamePath );
	return pngFromRgba( width, height, rgba );
}

/*
================
publishedImageTexture

The container behind a published image name, or null when no archive
holds it.
================
*/
export async function publishedImageTexture( relative, tree = buildGameTree() ) {
	const gamePath = await gameImageSource( relative, tree );
	return gamePath ? gameImageTexture( gamePath, tree ) : null;
}

/*
================
gameImageExtent

A client image's { width, height } from its header alone, by game path.
================
*/
export function gameImageExtent( gamePath, tree = buildGameTree() ) {
	const bytes = Buffer.from( tree.read( gamePath ) );
	const extension = gamePath.slice( gamePath.lastIndexOf( "." ) ).toLowerCase();
	if ( BLOCK_SOURCES.includes( extension ) ) {
		const dds = bytes.toString( "latin1", 0, DDJ_MAGIC.length ) === DDJ_MAGIC ?
			bytes.subarray( DDJ_HEADER_BYTES ) :
			bytes;
		return { width: dds.readUInt32LE( DDS_WIDTH_OFFSET ), height: dds.readUInt32LE( DDS_HEIGHT_OFFSET ) };
	}
	if ( extension === ".tga" ) return { width: bytes.readUInt16LE( 12 ), height: bytes.readUInt16LE( 14 ) };
	return {
		width: bytes.readInt32LE( BMP_INFO_OFFSET + 4 ),
		height: Math.abs( bytes.readInt32LE( BMP_INFO_OFFSET + 8 ) )
	};
}
