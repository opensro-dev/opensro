/*
===========================================================================

native-pick-alpha.test.mjs - a texture's picking mask read from its alpha

The mask reads only the alpha of a texture's first level
(foundation/assets/native-texture.ts decodeNativeAlpha). It must say the
same as the full decode for every retail format, and a texture with no
see-through pixel keeps one texel instead of a mask of its own size.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { decodeNativeAlpha, decodeNativeTextureLevel, nativeTextureLevelBytes } = await import(
	"@/engine/foundation/assets/native-texture"
);
const { nativePickAlpha } = await import( "@/engine/foundation/rendering/pick-alpha" );

const SIDE = 32;
const SMALL_SIDE = 2;
const CHANNELS = 4;
const OPAQUE = 255;
const FORMATS = [ "bgra8unorm", "bc1-rgba-unorm", "bc2-rgba-unorm", "bc3-rgba-unorm" ];
// A plain multiplicative generator: the same bytes on every run.
const SEED = 48271, MODULUS = 2147483647;

/*
================
noiseTexture

A one-level texture of repeatable noise: every selector and both endpoint
orders of each block format occur in it.
================
*/
/** @returns {import("../../src/engine/contracts/texture.ts").NativeTexture} */
function noiseTexture( format, side ) {
	const bytes = new Uint8Array( nativeTextureLevelBytes( format, side, side ) );
	let value = SEED;
	for ( let at = 0; at < bytes.length; at++ ) {
		value = value * SEED % MODULUS;
		bytes[at] = value >> 8;
	}
	return { kind: "native-texture", width: side, height: side, format, levels: [ bytes ] };
}

/*
================
decodedAlpha
================
*/
function decodedAlpha( texture ) {
	return decodeNativeTextureLevel( texture, 0 ).filter( ( _, at ) => at % CHANNELS === CHANNELS - 1 );
}

for ( const format of FORMATS ) {
	for ( const side of [ SIDE, SMALL_SIDE ] ) {
		test(`${format} at ${side} pixels: the alpha alone equals the full decode's`, () => {
			const texture = noiseTexture( format, side ), expected = decodedAlpha( texture );
			const alpha = decodeNativeAlpha( texture ) ?? new Uint8Array( side * side ).fill( OPAQUE );
			assert.deepEqual( alpha, expected );
			if ( side === SIDE ) {
				assert.ok( expected.some( value => value !== OPAQUE ), "the noise has see-through pixels" );
			}
		});
	}
}

test("an opaque texture picks as one opaque texel", () => {
	const texture = noiseTexture( "bgra8unorm", SIDE );
	for ( let at = CHANNELS - 1; at < texture.levels[0].length; at += CHANNELS ) texture.levels[0][at] = OPAQUE;
	assert.equal( decodeNativeAlpha( texture ), null );
	assert.deepEqual( nativePickAlpha( texture ), { width: 1, height: 1, pixels: new Uint8Array( [ OPAQUE ] ) } );
});

test("a see-through texture keeps a mask of its own size", () => {
	const mask = nativePickAlpha( noiseTexture( "bc1-rgba-unorm", SIDE ) );
	assert.equal( mask.pixels.length, SIDE * SIDE );
	assert.equal( mask.width, SIDE );
});
