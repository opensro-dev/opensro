/*
===========================================================================

nativeTextureSource.test.mjs - a client image becomes the NTX the client reads

Each rule of nativeTextureSource.mjs is checked through the client's own
decoder (native-texture.ts): block formats keep their bytes (DXT2 ships
as BC2), packed layouts widen to BGRA by bit replication, a DDJ loses its
20-byte wrapper, a rectangle that is not a power of two is admitted, and
a format no rule reads is refused by name.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { nativeTextureFromImage, nativeTextureSurface } from "../../build/textures/nativeTextureSource.mjs";
import {
	decodeNativeTexture,
	decodeNativeTextureLevel
} from "../../../apps/client-next/src/engine/foundation/assets/native-texture.ts";

const DDS_HEADER_BYTES = 128;
const DDJ_HEADER_BYTES = 20;
const DDPF_ALPHAPIXELS = 0x1;
const DDPF_FOURCC = 0x4;
const DDPF_RGB = 0x40;
const D3DFMT_A8R8G8B8 = 21;
const D3DFMT_DXT3 = 0x33545844;
const BC2_BLOCK_BYTES = 16;
// One BC2 block: explicit alpha nibbles, then red and blue endpoints with
// every texel on the first one.
const BC2_BLOCK = [ 0x10, 0x32, 0x54, 0x76, 0x98, 0xba, 0xdc, 0xfe, 0x00, 0xf8, 0x1f, 0x00, 0, 0, 0, 0 ];

/*
================
ddsHeader

A DDS header: extent, levels, and either a FourCC or packed masks
[ bits, red, green, blue, alpha ].
================
*/
function ddsHeader( { width, height, levels = 1, fourcc = "", masks = null } ) {
	const header = Buffer.alloc( DDS_HEADER_BYTES );
	header.write( "DDS ", 0, "latin1" );
	header.writeUInt32LE( 124, 4 );
	header.writeUInt32LE( height, 12 );
	header.writeUInt32LE( width, 16 );
	header.writeUInt32LE( levels, 28 );
	header.writeUInt32LE( 32, 76 );
	if ( fourcc ) {
		header.writeUInt32LE( DDPF_FOURCC, 80 );
		header.write( fourcc, 84, "latin1" );
		return header;
	}
	const [bits, red, green, blue, alpha] = masks;
	header.writeUInt32LE( DDPF_RGB | (alpha ? DDPF_ALPHAPIXELS : 0), 80 );
	[ bits, red, green, blue, alpha ].forEach( ( value, index ) => header.writeUInt32LE( value, 88 + index * 4 ) );
	return header;
}

/*
================
pixels16 / pixels32

Packed pixel rows, little-endian.
================
*/
function pixels16( values ) {
	const out = Buffer.alloc( values.length * 2 );
	values.forEach( ( value, index ) => out.writeUInt16LE( value, index * 2 ) );
	return out;
}

function pixels32( values ) {
	const out = Buffer.alloc( values.length * 4 );
	values.forEach( ( value, index ) => out.writeUInt32LE( value, index * 4 ) );
	return out;
}

/*
================
clientPixels

What the client draws from the container: level 0 as RGBA.
================
*/
function clientPixels( image ) {
	const texture = decodeNativeTexture( nativeTextureFromImage( image, "test image" ) );
	return { texture, rgba: [ ...decodeNativeTextureLevel( texture, 0 ) ] };
}

test("a DXT2 ships its blocks untouched as BC2, inside or outside a DDJ", () => {
	const dds = Buffer.concat( [ ddsHeader( { width: 4, height: 4, fourcc: "DXT2" } ), Buffer.from( BC2_BLOCK ) ] );
	const ddj = Buffer.concat( [ Buffer.from( "JMXVDDJ 1000".padEnd( DDJ_HEADER_BYTES, "\0" ), "latin1" ), dds ] );
	for ( const image of [ dds, ddj ] ) {
		const surface = nativeTextureSurface( image );
		assert.equal( surface.code, D3DFMT_DXT3 );
		assert.deepEqual( [ ...surface.levels[0] ], BC2_BLOCK );
	}
	const { texture, rgba } = clientPixels( ddj );
	assert.equal( texture.format, "bc2-rgba-unorm" );
	assert.deepEqual( rgba.slice( 0, 8 ), [ 255, 0, 0, 0, 255, 0, 0, 17 ] );
});

test("every authored block level is kept", () => {
	const levels = [ 8, 4, 2, 1 ].map( side => Math.ceil( side / 4 ) ** 2 * BC2_BLOCK_BYTES );
	const blocks = Buffer.alloc( levels.reduce( ( sum, size ) => sum + size, 0 ), 7 );
	const image = Buffer.concat( [ ddsHeader( { width: 8, height: 8, levels: 4, fourcc: "DXT3" } ), blocks ] );
	assert.deepEqual( nativeTextureSurface( image ).levels.map( level => level.byteLength ), levels );
});

test("16-bit layouts widen by repeating their high bits, as retail does", () => {
	const a1r5g5b5 = ddsHeader( { width: 2, height: 1, masks: [ 16, 0x7c00, 0x3e0, 0x1f, 0x8000 ] } );
	const { rgba } = clientPixels( Buffer.concat( [ a1r5g5b5, pixels16( [ 0x8000 | 7 << 10 | 24 << 5 | 28, 31 ] ) ] ) );
	assert.deepEqual( rgba, [ 57, 198, 231, 255, 0, 0, 255, 0 ] );
	const r5g6b5 = ddsHeader( { width: 1, height: 1, masks: [ 16, 0xf800, 0x7e0, 0x1f, 0 ] } );
	assert.deepEqual( clientPixels( Buffer.concat( [ r5g6b5, pixels16( [ 31 << 11 | 33 << 5 ] ) ] ) ).rgba, [
		255,
		134,
		0,
		255
	] );
	const a4r4g4b4 = ddsHeader( { width: 1, height: 1, masks: [ 16, 0xf00, 0xf0, 0xf, 0xf000 ] } );
	assert.deepEqual( clientPixels( Buffer.concat( [ a4r4g4b4, pixels16( [ 0x8c41 ] ) ] ) ).rgba, [
		204,
		68,
		17,
		136
	] );
});

test("32-bit layouts ship as BGRA, X8R8G8B8 made opaque, at any size", () => {
	const argb = ddsHeader( { width: 3, height: 1, masks: [ 32, 0xff0000, 0xff00, 0xff, 0xff000000 ] } );
	const image = Buffer.concat( [ argb, pixels32( [ 0x80102030, 0x00405060, 0xff708090 ] ) ] );
	const { texture, rgba } = clientPixels( image );
	assert.equal( nativeTextureSurface( image ).code, D3DFMT_A8R8G8B8 );
	assert.equal( texture.width, 3 );
	assert.deepEqual( rgba, [ 16, 32, 48, 128, 64, 80, 96, 0, 112, 128, 144, 255 ] );
	const xrgb = ddsHeader( { width: 1, height: 1, masks: [ 32, 0xff0000, 0xff00, 0xff, 0 ] } );
	assert.deepEqual( clientPixels( Buffer.concat( [ xrgb, pixels32( [ 0x00102030 ] ) ] ) ).rgba, [ 16, 32, 48, 255 ] );
});

test("red-low 32-bit layouts (the avatars input's) ship as the same BGRA", () => {
	const abgr = ddsHeader( { width: 2, height: 1, masks: [ 32, 0xff, 0xff00, 0xff0000, 0xff000000 ] } );
	const image = Buffer.concat( [ abgr, pixels32( [ 0x80302010, 0x00605040 ] ) ] );
	assert.equal( nativeTextureSurface( image ).code, D3DFMT_A8R8G8B8 );
	assert.deepEqual( clientPixels( image ).rgba, [ 16, 32, 48, 128, 64, 80, 96, 0 ] );
	const xbgr = ddsHeader( { width: 1, height: 1, masks: [ 32, 0xff, 0xff00, 0xff0000, 0 ] } );
	assert.deepEqual( clientPixels( Buffer.concat( [ xbgr, pixels32( [ 0x00302010 ] ) ] ) ).rgba, [ 16, 32, 48, 255 ] );
});

test("a format no rule reads is refused by name", () => {
	const dxt4 = Buffer.concat( [ ddsHeader( { width: 4, height: 4, fourcc: "DXT4" } ), Buffer.from( BC2_BLOCK ) ] );
	assert.throws( () => nativeTextureSurface( dxt4, "a.ddj" ), /a\.ddj has block format DXT4/ );
	const rgb24 = ddsHeader( { width: 1, height: 1, masks: [ 24, 0xff0000, 0xff00, 0xff, 0 ] } );
	assert.throws(
		() => nativeTextureSurface( Buffer.concat( [ rgb24, Buffer.alloc( 3 ) ] ), "b.ddj" ),
		/b\.ddj has pixel layout 24:/
	);
	assert.throws( () => nativeTextureSurface( Buffer.from( "not an image" ), "c.ddj" ), /c\.ddj is not a DDS/ );
	const short = ddsHeader( { width: 8, height: 8, fourcc: "DXT1" } );
	assert.throws( () => nativeTextureSurface( short, "d.ddj" ), /d\.ddj level 0 runs past/ );
});
