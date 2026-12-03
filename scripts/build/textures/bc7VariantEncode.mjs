/*
===========================================================================

bc7VariantEncode.mjs - the bytes of one BC7 texture variant

Port-only, not native (#2060). Everything that decides a BC7 variant's
bytes and its picking mask, and nothing else: the client's NTX decoder,
the TGA hand-off to the pinned texconv (encoders.mjs; the CPU codec is
forced, because the DirectCompute codec is not reproducible across
machines), the DDS block layout (textureContainers.mjs) and the NTX
container. buildBc7TextureVariants.mjs owns the pass around it (the
walk, the caches and the publication claims).

This module is the code the BC7 pass's cache names cover. Keep build
plumbing out of its imports, or every plumbing change throws the BC7
encoder cache away (the ASTC pass's rule, textureVariantEncode.mjs).

===========================================================================
*/
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import {
	ddsBc7Level,
	NTX_BC7,
	ntxContainer,
	pickAlphaSection as alphaSection,
	tgaImage,
	tgaPixels
} from "./textureContainers.mjs";
import {
	decodeNativeTexture,
	decodeNativeTextureLevel
} from "../../../apps/client-next/src/engine/foundation/assets/native-texture.ts";

const run = promisify( execFile );

// The one source format the BC7 set re-encodes (the client's name for
// the retail DXT3 container, native-texture.ts).
export const BC7_SOURCE_FORMAT = "bc2-rgba-unorm";
// The container code of a decoded round trip (native-texture.ts D3DFMT_BGRA).
const D3DFMT_A8R8G8B8 = 21;
// texconv's name for the encode target (DirectXTex DXGI_FORMAT_BC7_UNORM).
const TEXCONV_BC7_FORMAT = "BC7_UNORM";
// texconv's name for an uncompressed decode (DXGI_FORMAT_R8G8B8A8_UNORM).
const TEXCONV_RGBA_FORMAT = "R8G8B8A8_UNORM";
// A texconv run's captured-output cap (the HD pass's bound, #2061).
const TOOL_OUTPUT_BYTES = 64 * 1024 * 1024;

// The entry the BC7 pass's cache names hash (see the banner).
export const BC7_ENCODE_MODULE = fileURLToPath( import.meta.url );

/*
================
pickAlphaSection

The source's level-0 alpha as a trailing NTX section, or an empty buffer
when every texel is opaque. A BC7 variant has no CPU decoder, so picking
reads this mask exactly as it does the ASTC set's (native-texture.ts
NTX_PICK_ALPHA).
================
*/
export function pickAlphaSection( texture ) {
	return alphaSection( decodeNativeTextureLevel( texture, 0 ), texture.width, texture.height );
}

/*
================
levelSize

The dimensions of one authored level of texture.
================
*/
function levelSize( texture, level ) {
	return [ Math.max( 1, texture.width >> level ), Math.max( 1, texture.height >> level ) ];
}

/*
================
encodeBc7Texture

One BC2 native texture to its BC7 NTX and, when asked, its decoded BGRA
NTX (the texels a GPU sampling the variant reads, for side-by-side
frames). Every authored level is decoded with the client's NTX decoder
and encoded at its own size, so the variant keeps the source's level
count and dimensions exactly; texconv runs once over the texture's
levels with the CPU codec (-nogpu), never the DirectCompute one.
================
*/
export async function encodeBc7Texture( texconv, source, scratch, roundtrip ) {
	const texture = decodeNativeTexture( new Uint8Array( source ) );
	if ( texture.format !== BC7_SOURCE_FORMAT ) {
		throw new Error( `BC7 variants encode ${BC7_SOURCE_FORMAT} sources, not ${texture.format}` );
	}
	const encodeDir = path.join( scratch, "bc7" ), backDir = path.join( scratch, "back" );
	mkdirSync( encodeDir, { recursive: true } );
	const inputs = [];
	for ( let level = 0; level < texture.levels.length; level++ ) {
		const [width, height] = levelSize( texture, level );
		const input = path.join( encodeDir, `${level}.tga` );
		writeFileSync( input, tgaImage( decodeNativeTextureLevel( texture, level ), width, height ) );
		inputs.push( input );
	}
	await run( texconv, [
		"-nogpu",
		"-f",
		TEXCONV_BC7_FORMAT,
		"-m",
		"1",
		"-ft",
		"dds",
		"-o",
		encodeDir,
		...inputs,
		"-y"
	], { maxBuffer: TOOL_OUTPUT_BYTES } );
	const encoded = inputs.map( input => path.join( encodeDir, path.basename( input, ".tga" ) + ".dds" ) );
	const levels = encoded.map( ( file, level ) => {
		const [width, height] = levelSize( texture, level );
		return ddsBc7Level( readFileSync( file ), width, height );
	} );
	const variant = ntxContainer( texture.width, texture.height, NTX_BC7, levels );
	if ( !roundtrip ) return { variant, roundtrip: null };
	mkdirSync( backDir, { recursive: true } );
	await run( texconv, [
		"-nogpu",
		"-f",
		TEXCONV_RGBA_FORMAT,
		"-ft",
		"tga",
		"-o",
		backDir,
		...encoded,
		"-y"
	], { maxBuffer: TOOL_OUTPUT_BYTES } );
	const decoded = encoded.map( file =>
		tgaPixels( readFileSync( path.join( backDir, path.basename( file, ".dds" ) + ".tga" ) ) ).rgba
	);
	return { variant, roundtrip: ntxContainer( texture.width, texture.height, D3DFMT_A8R8G8B8, decoded ) };
}
