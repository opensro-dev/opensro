/*
===========================================================================

native-texture.ts - admission and fallback decoding for retained native mips

The NTX container preserves the source format and the authored mip levels
selected by the build-time native loader. GPU-capable devices upload the blocks unchanged;
devices without BC support decode one mip at a time without retaining RGBA.
The format rules also serve CPU residency accounting and input validation.

===========================================================================
*/
import type { NativeTexture } from "../../contracts/texture";
import type { TextureFeature } from "./texture-variants";
// Value imports here stay relative: the asset pipeline and script tests load
// this file in Node, which does not resolve the "@/" alias (so no viewOf).

const NTX_MAGIC = 0x3158544e;
const HEADER_BYTES = 20;
const MAX_DIMENSION = 8192;
const MAX_TEXTURE_BYTES = 67108864;
const BLOCK_SIDE = 4;
const BLOCK_PIXELS = 16;
const COLOR_BLOCK_BYTES = 8;
const ALPHA_BLOCK_BYTES = 16;
const CHANNELS = 4;
const D3DFMT_BGRA = 21;
const D3DFMT_DXT1 = 0x31545844;
const D3DFMT_DXT3 = 0x33545844;
const D3DFMT_DXT5 = 0x35545844;
// Port-only variant codes (four ASCII characters, little-endian): the
// asset build's re-encodings for devices without BC (texture-variants.ts).
const NTX_ETC2_RGB8A1 = 0x31413245; // "E2A1"
const NTX_ETC2_RGBA8 = 0x38413245; // "E2A8"
const NTX_ASTC_4X4 = 0x34345341; // "AS44"
const NTX_BC7 = 0x55374342; // "BC7U", the HD variant's code (#2061)
// A variant's optional trailing picking mask: this tag, then width x height
// alpha bytes of level 0 (NativeTexture.pickAlpha).
const NTX_PICK_ALPHA = 0x38414b50; // "PKA8"

export const NATIVE_TEXTURE_MIME = "application/x-sro-texture";

/*
================
nativeTextureBlockBytes

Zero denotes uncompressed BGRA. Every compressed format uses 4x4 blocks,
including mip levels whose logical dimensions are smaller than one block.
================
*/
export function nativeTextureBlockBytes( format: NativeTexture["format"] ): number {
	if ( format === "bgra8unorm" ) return 0;
	if ( format === "bc1-rgba-unorm" || format === "etc2-rgb8a1unorm" ) return COLOR_BLOCK_BYTES;
	if (
		format === "bc2-rgba-unorm" || format === "bc3-rgba-unorm" || format === "bc7-rgba-unorm" ||
		format === "etc2-rgba8unorm" || format === "astc-4x4-unorm"
	) return ALPHA_BLOCK_BYTES;
	throw Error( "Unsupported native texture format" );
}

/*
================
nativeTextureFeature

The WebGPU feature a compressed format needs, or null for BGRA. Only BC
levels have a CPU fallback (decodeNativeSurface); a variant format is
served only to a device that has its feature.
================
*/
export function nativeTextureFeature( format: NativeTexture["format"] ): TextureFeature | null {
	if ( format === "bgra8unorm" ) return null;
	if ( format === "etc2-rgb8a1unorm" || format === "etc2-rgba8unorm" ) return "texture-compression-etc2";
	if ( format === "astc-4x4-unorm" ) return "texture-compression-astc";
	return "texture-compression-bc";
}

/*
================
nativeTextureLevelBytes

Compute the exact payload size without allocating a decoded surface.
================
*/
export function nativeTextureLevelBytes( format: NativeTexture["format"], width: number, height: number ): number {
	const blockBytes = nativeTextureBlockBytes( format );
	return blockBytes ?
		Math.ceil( width / BLOCK_SIDE ) * Math.ceil( height / BLOCK_SIDE ) * blockBytes :
		width * height * CHANNELS;
}

/*
================
admissibleExtent

The sizes a container may hold. BGRA takes any rectangle: the client's
own DDJ images are authored at sizes like 300x200, and WebGPU samples
those as they are. A block format needs whole blocks (WebGPU's rule) or
a power of two, which keeps the small 1x1 and 2x2 chains the character
lane already ships; the UI upload decodes on the CPU any that are not
whole blocks. A single level takes any rectangle as well: both uploads
(device/ui.ts, device/images.ts) decode an extent that is not whole
blocks to RGBA, and retail ships such icons (the Attuma and Seth avatar
icons are 32x30 DXT5, #5856).
================
*/
function admissibleExtent( format: NativeTexture["format"], width: number, height: number, levels: number ): boolean {
	if ( !nativeTextureBlockBytes( format ) || levels === 1 ) return true;
	const wholeBlocks = width % BLOCK_SIDE === 0 && height % BLOCK_SIDE === 0;
	return wholeBlocks || ((width & (width - 1)) === 0 && (height & (height - 1)) === 0);
}

/*
================
validateNativeTexture

Validate retained resources again at GPU admission: callers can construct
contracts directly, and corrupt dimensions must not reach createTexture.
================
*/
export function validateNativeTexture( texture: NativeTexture ): number {
	const { width, height, levels } = texture;
	// Containers carry the levels their source authored - the terrain ships
	// single-level surfaces exactly as retail sampled them (0x9f8ea0 passes
	// the file's own count), so a chain anywhere from one level to the full
	// descent is valid; only a count beyond the dimensions is not. The world
	// object lane still publishes full chains; its build validates that.
	if (
		!Number.isInteger( width ) || !Number.isInteger( height ) || width < 1 || height < 1 ||
		width > MAX_DIMENSION || height > MAX_DIMENSION ||
		!admissibleExtent( texture.format, width, height, levels.length ) ||
		levels.length < 1 || levels.length > 1 + Math.floor( Math.log2( Math.max( width, height ) ) )
	) throw Error( "Invalid native texture dimensions or mip count" );
	let bytes = 0;
	for ( let level = 0; level < levels.length; level++ ) {
		const data = levels[level]!;
		const expected = nativeTextureLevelBytes(
			texture.format,
			Math.max( 1, width >> level ),
			Math.max( 1, height >> level )
		);
		if ( !(data instanceof Uint8Array) || data.byteLength !== expected ) {
			throw Error( "Invalid native texture mip extent" );
		}
		bytes += expected;
	}
	if ( texture.pickAlpha !== undefined ) {
		if ( !(texture.pickAlpha instanceof Uint8Array) || texture.pickAlpha.byteLength !== width * height ) {
			throw Error( "Invalid native texture picking mask" );
		}
		bytes += width * height;
	}
	if ( bytes > MAX_TEXTURE_BYTES ) throw Error( "Native texture exceeds byte budget" );
	return bytes;
}

/*
================
nativeTextureDecodable

Whether the CPU can decode a format: the retail BC formats and BGRA can,
the port-only variants cannot (a device is served one only where its GPU
samples it, and picking reads the variant's own mask).
================
*/
export function nativeTextureDecodable( format: NativeTexture["format"] ): boolean {
	// Only the retail formats have a CPU decoder. BC7 shares their WebGPU
	// feature but not their block layout: calling it decodable would run
	// its blocks through the BC3 reader and invent texels.
	return format === "bgra8unorm" || format === "bc1-rgba-unorm" || format === "bc2-rgba-unorm" ||
		format === "bc3-rgba-unorm";
}

/*
================
decodeNativeTexture

Copy each level into its own transferable buffer. A view into the complete
asset would retain unrelated bytes or detach siblings when crossing workers.
================
*/
export function decodeNativeTexture( bytes: Uint8Array ): NativeTexture {
	if ( bytes.byteLength < HEADER_BYTES || bytes.byteLength > MAX_TEXTURE_BYTES + HEADER_BYTES ) {
		throw Error( "Invalid native texture extent" );
	}
	const view = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	if ( view.getUint32( 0, true ) !== NTX_MAGIC ) throw Error( "Invalid native texture header" );
	const width = view.getUint32( 4, true ), height = view.getUint32( 8, true );
	const code = view.getUint32( 12, true ), count = view.getUint32( 16, true );
	const format: NativeTexture["format"] = code === D3DFMT_BGRA ?
		"bgra8unorm" :
		code === D3DFMT_DXT1 ?
		"bc1-rgba-unorm" :
		code === D3DFMT_DXT3 ?
		"bc2-rgba-unorm" :
		code === D3DFMT_DXT5 ?
		"bc3-rgba-unorm" :
		code === NTX_ETC2_RGB8A1 ?
		"etc2-rgb8a1unorm" :
		code === NTX_ETC2_RGBA8 ?
		"etc2-rgba8unorm" :
		code === NTX_ASTC_4X4 ?
		"astc-4x4-unorm" :
		code === NTX_BC7 ?
		"bc7-rgba-unorm" :
		(() => {
			throw Error( "Unsupported native texture format" );
		})();
	const full = 1 + Math.floor( Math.log2( Math.max( width, height ) ) );
	if (
		width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION ||
		!admissibleExtent( format, width, height, count ) || count < 1 || count > full
	) {
		throw Error( "Invalid native texture dimensions or mip count" );
	}
	const levels: Uint8Array[] = [];
	let offset = HEADER_BYTES;
	for ( let level = 0; level < count; level++ ) {
		const size = nativeTextureLevelBytes( format, Math.max( 1, width >> level ), Math.max( 1, height >> level ) );
		if ( offset + size > bytes.byteLength ) throw Error( "Truncated native texture" );
		levels.push( bytes.slice( offset, offset + size ) );
		offset += size;
	}
	if ( offset === bytes.byteLength ) return { kind: "native-texture", width, height, format, levels };
	// Only a variant, which has no CPU decoder, carries its picking mask.
	if (
		nativeTextureDecodable( format ) || bytes.byteLength - offset !== 4 + width * height ||
		view.getUint32( offset, true ) !== NTX_PICK_ALPHA
	) {
		throw Error( "Invalid native texture extent" );
	}
	const pickAlpha = bytes.slice( offset + 4 );
	return { kind: "native-texture", width, height, format, levels, pickAlpha };
}

/*
================
colorPalette

BC1's endpoint order selects transparent black. BC2 and BC3 always use four
opaque RGB colors; their independent alpha block supplies transparency.
Writes into the caller's palette: this runs once per 4x4 block.
================
*/
function colorPalette( data: DataView, offset: number, transparent: boolean, palette: Uint8Array ): Uint8Array {
	const first = data.getUint16( offset, true ), second = data.getUint16( offset + 2, true );
	for ( let index = 0; index < 2; index++ ) {
		const value = index === 0 ? first : second, at = index * CHANNELS;
		const red = value >> 11, green = (value >> 5) & 63, blue = value & 31;
		palette[at] = (red << 3) | (red >> 2);
		palette[at + 1] = (green << 2) | (green >> 4);
		palette[at + 2] = (blue << 3) | (blue >> 2);
		palette[at + 3] = 255;
	}
	const threeColors = transparent && first <= second;
	for ( let channel = 0; channel < 3; channel++ ) {
		const a = palette[channel]!, b = palette[CHANNELS + channel]!;
		palette[2 * CHANNELS + channel] = Math.floor( threeColors ? (a + b) / 2 : (2 * a + b) / 3 );
		palette[3 * CHANNELS + channel] = threeColors ? 0 : Math.floor( (a + 2 * b) / 3 );
	}
	palette[2 * CHANNELS + 3] = 255;
	palette[3 * CHANNELS + 3] = threeColors ? 0 : 255;
	return palette;
}

/*
================
bc3Alpha

Decode the three-bit alpha selector without a 48-bit bitwise operation.
JavaScript bitwise operators truncate to 32 bits, so read its two-byte window.
================
*/
function bc3Alpha( bytes: Uint8Array, offset: number, pixel: number ): number {
	const first = bytes[offset]!, second = bytes[offset + 1]!;
	const bit = pixel * 3, byte = offset + 2 + Math.floor( bit / 8 );
	const selector = ((bytes[byte]! | ((bytes[byte + 1] ?? 0) << 8)) >>> (bit % 8)) & 7;
	if ( selector === 0 ) return first;
	if ( selector === 1 ) return second;
	if ( first > second ) return Math.floor( ((8 - selector) * first + (selector - 1) * second) / 7 );
	if ( selector === 6 ) return 0;
	if ( selector === 7 ) return 255;
	return Math.floor( ((6 - selector) * first + (selector - 1) * second) / 5 );
}

/*
================
blockAlpha

One pixel's alpha in the block at offset. BC1 has none of its own: only its
three-color blocks cut a texel out, with the last selector.
================
*/
function blockAlpha(
	data: DataView,
	bytes: Uint8Array,
	format: NativeTexture["format"],
	offset: number,
	pixel: number
) {
	if ( format === "bc2-rgba-unorm" ) {
		return ((bytes[offset + (pixel >> 1)]! >>> ((pixel & 1) * 4)) & 15) * 17;
	}
	if ( format === "bc3-rgba-unorm" ) return bc3Alpha( bytes, offset, pixel );
	const selector = (data.getUint32( offset + CHANNELS, true ) >>> (pixel * 2)) & 3;
	return selector === 3 ? 0 : 255;
}

/*
================
decodeNativeAlpha

The alpha of a retail texture's first level, a byte a pixel, or null when
every pixel is opaque. Picking needs nothing else: decoding the colors too
made 260 MB of garbage in one world entry on a phone (#4545).
================
*/
export function decodeNativeAlpha( texture: NativeTexture ): Uint8Array | null {
	validateNativeTexture( texture );
	const { width, height, format } = texture, bytes = texture.levels[0]!;
	if ( !nativeTextureDecodable( format ) ) throw Error( `No CPU decoder for ${format}` );
	let pixels: Uint8Array | null = null;
	// A block's pixels past the image's edge are padding.
	const put = ( x: number, y: number, alpha: number ) => {
		if ( alpha === 255 || x >= width || y >= height ) return;
		pixels ??= new Uint8Array( width * height ).fill( 255 );
		pixels[y * width + x] = alpha;
	};
	if ( format === "bgra8unorm" ) {
		for ( let at = 0; at < width * height; at++ ) {
			put( at % width, Math.floor( at / width ), bytes[at * CHANNELS + 3]! );
		}
		return pixels;
	}
	const blockBytes = nativeTextureBlockBytes( format ), columns = Math.ceil( width / BLOCK_SIDE );
	const data = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	const readBlock = ( block: number ) => {
		const offset = block * blockBytes;
		const solid = format === "bc1-rgba-unorm" &&
			data.getUint16( offset, true ) > data.getUint16( offset + 2, true );
		if ( solid ) return;
		const left = (block % columns) * BLOCK_SIDE, top = Math.floor( block / columns ) * BLOCK_SIDE;
		for ( let pixel = 0; pixel < BLOCK_PIXELS; pixel++ ) {
			put( left + pixel % BLOCK_SIDE, top + (pixel >> 2), blockAlpha( data, bytes, format, offset, pixel ) );
		}
	};
	for ( let block = 0; block * blockBytes < bytes.byteLength; block++ ) readBlock( block );
	return pixels;
}

/*
================
decodeNativeTextureLevel

Produce a transient RGBA surface for an adapter without BC support. The
caller releases this array after upload and retains the compressed source
for device restoration. Cropping only removes padding outside the mip.
================
*/
export function decodeNativeTextureLevel( texture: NativeTexture, level: number ): Uint8Array {
	if ( !Number.isInteger( level ) || level < 0 || level >= texture.levels.length ) {
		throw Error( "Invalid native mip level" );
	}
	validateNativeTexture( texture );
	const width = Math.max( 1, texture.width >> level ), height = Math.max( 1, texture.height >> level );
	return decodeNativeSurface( { width, height, format: texture.format, bytes: texture.levels[level]! } );
}

/*
================
decodeNativeSurface

Share block decoding with the terrain DDS reader. A surface may be a
non-power-of-two DDS rectangle or one mip of a validated native resource.
Reject its allocation size before decoding any blocks.
================
*/
export function decodeNativeSurface( surface: {
	readonly width: number;
	readonly height: number;
	readonly format: NativeTexture["format"];
	readonly bytes: Uint8Array;
} ): Uint8Array {
	const { width, height, format, bytes } = surface;
	if (
		!Number.isInteger( width ) || !Number.isInteger( height ) ||
		width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION ||
		width * height * CHANNELS > MAX_TEXTURE_BYTES ||
		bytes.byteLength !== nativeTextureLevelBytes( format, width, height )
	) {
		throw Error( "Invalid native surface dimensions or payload" );
	}
	// Variants are served only to a device that samples them (texture-variants.ts).
	if ( !nativeTextureDecodable( format ) ) {
		throw Error( `No CPU decoder for ${format}` );
	}
	const result = new Uint8Array( width * height * CHANNELS );
	if ( format === "bgra8unorm" ) {
		for ( let pixel = 0; pixel < result.length; pixel += CHANNELS ) {
			const blue = bytes[pixel]!;
			result[pixel] = bytes[pixel + 2]!;
			result[pixel + 1] = bytes[pixel + 1]!;
			result[pixel + 2] = blue;
			result[pixel + 3] = bytes[pixel + 3]!;
		}
		return result;
	}
	const blockBytes = nativeTextureBlockBytes( format ), columns = Math.ceil( width / BLOCK_SIDE );
	const data = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	// One palette for the surface: a per-block array and a per-pixel subarray
	// view were the asset worker's largest garbage while decoding regions.
	const scratch = new Uint8Array( BLOCK_SIDE * CHANNELS );
	for ( let y = 0; y < height; y += BLOCK_SIDE ) {
		for ( let x = 0; x < width; x += BLOCK_SIDE ) {
			const offset = ((y / BLOCK_SIDE) * columns + x / BLOCK_SIDE) * blockBytes;
			const colors = offset + (format === "bc1-rgba-unorm" ? 0 : COLOR_BLOCK_BYTES);
			const palette = colorPalette( data, colors, format === "bc1-rgba-unorm", scratch );
			const selectors = data.getUint32( colors + CHANNELS, true );
			for ( let py = 0; py < BLOCK_SIDE && y + py < height; py++ ) {
				for ( let px = 0; px < BLOCK_SIDE && x + px < width; px++ ) {
					const pixel = py * BLOCK_SIDE + px, selector = (selectors >>> (pixel * 2)) & 3;
					const target = ((y + py) * width + x + px) * CHANNELS;
					const from = selector * CHANNELS;
					result[target] = palette[from]!;
					result[target + 1] = palette[from + 1]!;
					result[target + 2] = palette[from + 2]!;
					result[target + 3] = palette[from + 3]!;
					if ( format === "bc2-rgba-unorm" ) {
						result[target + 3] = ((bytes[offset + Math.floor( pixel / 2 )]! >>> ((pixel % 2) * 4)) & 15) *
							17;
					} else if ( format === "bc3-rgba-unorm" ) {
						result[target + 3] = bc3Alpha( bytes, offset, pixel );
					}
				}
			}
		}
	}
	return result;
}
