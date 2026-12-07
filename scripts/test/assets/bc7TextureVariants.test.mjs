/*
===========================================================================

bc7TextureVariants.test.mjs - the BC7 variant pass over a fixture tree

#2060. Runs the real pass (NTX decode, the pinned texconv) over a
fixture tree into a private output. Only the BC2 sources are
re-encoded, level for level at the authored dimensions; a variant
carries its source's picking mask, an opaque source carries none, and
a second run is served by the action store without encoding again.
The store test below mirrors the ASTC pass's (textureVariantActions):
a warm run lays every variant down from its record with the encoder
cache deleted; the digest cache still serves a run whose store is
cold; a source only touched still hits, a changed byte misses.

The pinned texconv is windows-x64 only (encoders.mjs), and the pass
skips elsewhere, so the test does too.

===========================================================================
*/
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { bc7TexturesEnabled, buildBc7TextureVariants } from "../../build/textures/buildBc7TextureVariants.mjs";
import { RESOURCE_BUILD_STEPS } from "../../build/resourceBuild.mjs";
import { openStore } from "../../build/graph/store.mjs";
import { textureVariantPath } from "../../../apps/client-next/src/engine/foundation/assets/texture-variants.ts";
import {
	decodeNativeTexture,
	decodeNativeTextureLevel,
	nativeTextureLevelBytes
} from "../../../apps/client-next/src/engine/foundation/assets/native-texture.ts";

const NTX_MAGIC = 0x3158544e;
const D3DFMT_A8R8G8B8 = 21;
const D3DFMT_DXT1 = 0x31545844;
const D3DFMT_DXT3 = 0x33545844;
const NTX_HEADER_BYTES = 20;
const BLOCK = 4;
const FIXTURE_JOBS = 2;
const ALPHA_PATH = "/assets/world/testville/object-textures/alpha.texture";
const OPAQUE_PATH = "/assets/world/testville/object-textures/opaque.texture";
const COLOUR_PATH = "/assets/world/testville/object-textures/colour.texture";
const PLAIN_PATH = "/assets/world/testville/object-textures/plain.texture";

/*
================
rgb565
================
*/
function rgb565( red, green, blue ) {
	return ((red >> 3) << 11) | ((green >> 2) << 5) | (blue >> 3);
}

/*
================
bcTexture

A BC NTX (DXT3 with its explicit alpha, or DXT1 colour only) with its
whole mip chain, painted by paint( x, y, w, h ) -> RGBA per level. The
colour blocks all read endpoint 0; the alpha nibbles are the painted
alpha's high half, which the client's decoder expands bit-exactly.
================
*/
function bcTexture( code, width, height, paint ) {
	const withAlpha = code === D3DFMT_DXT3, blockBytes = withAlpha ? 16 : 8;
	const levels = [];
	for ( let w = width, h = height;; w = Math.max( 1, w >> 1 ), h = Math.max( 1, h >> 1 ) ) {
		const blocksX = Math.ceil( w / BLOCK ), blocksY = Math.ceil( h / BLOCK );
		const bytes = Buffer.alloc( blocksX * blocksY * blockBytes );
		for ( let by = 0; by < blocksY; by++ ) {
			for ( let bx = 0; bx < blocksX; bx++ ) {
				const at = (by * blocksX + bx) * blockBytes;
				for ( let texel = 0; texel < 16; texel++ ) {
					const x = Math.min( bx * BLOCK + (texel % BLOCK), w - 1 ),
						y = Math.min( by * BLOCK + ((texel / BLOCK) | 0), h - 1 );
					if ( !withAlpha ) continue;
					const nibble = paint( x, y, w, h )[3] >> 4, slot = at + (texel >> 1);
					bytes[slot] = texel % 2 ? (bytes[slot] | (nibble << 4)) : nibble;
				}
				const [red, green, blue] = paint( bx * BLOCK, by * BLOCK, w, h );
				bytes.writeUInt16LE( rgb565( red, green, blue ), at + (withAlpha ? 8 : 0) );
				bytes.writeUInt16LE( rgb565( 255 - red, 255 - green, 255 - blue ), at + (withAlpha ? 10 : 2) );
			}
		}
		levels.push( bytes );
		if ( w === 1 && h === 1 ) break;
	}
	const header = Buffer.alloc( NTX_HEADER_BYTES );
	header.writeUInt32LE( NTX_MAGIC, 0 );
	header.writeUInt32LE( width, 4 );
	header.writeUInt32LE( height, 8 );
	header.writeUInt32LE( code, 12 );
	header.writeUInt32LE( levels.length, 16 );
	return Buffer.concat( [ header, ...levels ] );
}

/*
================
bgraTexture

An uncompressed BGRA NTX with its whole mip chain (the ASTC pass's
fixture shape): a published texture the BC7 set must leave alone.
================
*/
function bgraTexture( width, height ) {
	const levels = [];
	for ( let w = width, h = height;; w = Math.max( 1, w >> 1 ), h = Math.max( 1, h >> 1 ) ) {
		levels.push( Buffer.alloc( w * h * 4, 128 ) );
		if ( w === 1 && h === 1 ) break;
	}
	const header = Buffer.alloc( NTX_HEADER_BYTES );
	header.writeUInt32LE( NTX_MAGIC, 0 );
	header.writeUInt32LE( width, 4 );
	header.writeUInt32LE( height, 8 );
	header.writeUInt32LE( D3DFMT_A8R8G8B8, 12 );
	header.writeUInt32LE( levels.length, 16 );
	return Buffer.concat( [ header, ...levels ] );
}

/*
================
fixture

A public tree with two BC2 textures (one with alpha, one opaque), a
BC1 texture and a BGRA texture, and the paths they publish at.
================
*/
function fixture( root ) {
	const publicRoot = path.join( root, "public" );
	const objects = path.join( publicRoot, "assets", "world", "testville", "object-textures" );
	mkdirSync( objects, { recursive: true } );
	const alpha = bcTexture( D3DFMT_DXT3, 8, 8, ( x, y, w ) => [ x * 32, 200, 40, x < (w >> 1) ? 0 : 255 ] );
	writeFileSync( path.join( objects, "alpha.texture" ), alpha );
	writeFileSync(
		path.join( objects, "opaque.texture" ),
		bcTexture( D3DFMT_DXT3, 8, 8, () => [ 30, 90, 160, 255 ] )
	);
	writeFileSync(
		path.join( objects, "colour.texture" ),
		bcTexture( D3DFMT_DXT1, 8, 8, () => [ 200, 120, 30, 255 ] )
	);
	writeFileSync( path.join( objects, "plain.texture" ), bgraTexture( 8, 8 ) );
	return { publicRoot, alpha };
}

/*
================
variantFile

The file a public path's BC7 variant is published at under out.
================
*/
function variantFile( out, publicPath ) {
	return path.join( out, "client-public", ...textureVariantPath( publicPath, "bc7" ).split( "/" ) );
}

test("the BC7 set is opt-in under its build setting's words", () => {
	assert.equal( bc7TexturesEnabled( { SRO_BC7_TEXTURES: "1" } ), true );
	assert.equal( bc7TexturesEnabled( { SRO_BC7_TEXTURES: "on" } ), true );
	assert.equal( bc7TexturesEnabled( { SRO_BC7_TEXTURES: "0" } ), false );
	assert.equal( bc7TexturesEnabled( { SRO_BC7_TEXTURES: "off" } ), false );
	assert.equal( bc7TexturesEnabled( {} ), false );
});

test("the build's BC7 step skips while the set is not opted into", async () => {
	// The default build (no SRO_BC7_TEXTURES) encodes and publishes nothing.
	assert.deepEqual( await RESOURCE_BUILD_STEPS.buildBc7TextureVariants(), { skipped: true } );
});

test("the BC7 pass re-encodes only the BC2 textures, level for level, with their picking masks", async ( t ) => {
	if ( process.platform !== "win32" ) {
		t.skip( "the pinned texconv is windows-x64 only" );
		return;
	}
	const root = mkdtempSync( path.join( tmpdir(), "sro-bc7-variants-" ) );
	const out = path.join( root, "out" );
	const store = await openStore( { root: path.join( root, "actions" ) } );
	try {
		const { publicRoot, alpha } = fixture( root );
		const first = await buildBc7TextureVariants( { publicRoot, out, store, jobs: FIXTURE_JOBS } );
		assert.equal( first.textures, 2, "only the BC2 sources are re-encoded" );
		assert.equal( first.encoded, 2 );
		assert.equal( first.cached, 0 );
		assert.equal( first.stored, 0 );

		const source = decodeNativeTexture( new Uint8Array( alpha ) );
		const variant = decodeNativeTexture(
			new Uint8Array( readFileSync( variantFile( out, ALPHA_PATH ) ) )
		);
		assert.equal( variant.format, "bc7-rgba-unorm" );
		assert.equal( variant.levels.length, source.levels.length, "the authored level count is preserved" );
		for ( let level = 0; level < variant.levels.length; level++ ) {
			const width = Math.max( 1, variant.width >> level ), height = Math.max( 1, variant.height >> level );
			assert.equal(
				variant.levels[level].byteLength,
				nativeTextureLevelBytes( "bc7-rgba-unorm", width, height )
			);
		}
		// The picking mask is the source's decoded level-0 alpha, byte for byte.
		const rgba = decodeNativeTextureLevel( source, 0 );
		const expected = Buffer.alloc( source.width * source.height );
		for ( let texel = 0; texel < expected.length; texel++ ) expected[texel] = rgba[texel * 4 + 3];
		assert.deepEqual( Buffer.from( variant.pickAlpha ), expected );

		const opaque = decodeNativeTexture(
			new Uint8Array( readFileSync( variantFile( out, OPAQUE_PATH ) ) )
		);
		assert.equal( opaque.format, "bc7-rgba-unorm" );
		assert.equal( opaque.pickAlpha, undefined, "an opaque source carries no mask" );

		assert.equal( existsSync( variantFile( out, COLOUR_PATH ) ), false, "a BC1 texture keeps its original" );
		assert.equal( existsSync( variantFile( out, PLAIN_PATH ) ), false, "a BGRA texture keeps its original" );

		const before = readFileSync( variantFile( out, ALPHA_PATH ) );
		const second = await buildBc7TextureVariants( { publicRoot, out, store, jobs: FIXTURE_JOBS } );
		assert.equal( second.encoded, 0, "the action store serves the second run" );
		assert.equal( second.cached, 0 );
		assert.equal( second.stored, 2 );
		assert.deepEqual( readFileSync( variantFile( out, ALPHA_PATH ) ), before );
	} finally {
		await store.shutdown();
		rmSync( root, { recursive: true, force: true } );
	}
});

test("a second build lays every BC7 variant down from the action store", async ( t ) => {
	if ( process.platform !== "win32" ) {
		t.skip( "the pinned texconv is windows-x64 only" );
		return;
	}
	const root = mkdtempSync( path.join( tmpdir(), "sro-bc7-actions-" ) );
	const out = path.join( root, "out" );
	const store = await openStore( { root: path.join( root, "actions" ) } );
	try {
		const { publicRoot } = fixture( root );
		const run = () => buildBc7TextureVariants( { publicRoot, out, store, jobs: FIXTURE_JOBS } );
		const first = await run();
		assert.equal( first.textures, 2 );
		assert.equal( first.stored, 0 );
		assert.equal( first.encoded, 2 );
		const before = [ ALPHA_PATH, OPAQUE_PATH ].map( publicPath => readFileSync( variantFile( out, publicPath ) ) );

		// A cold store over the same output falls back on the digest
		// cache: nothing encodes, the recorded levels are re-laid.
		const coldStore = await openStore( { root: path.join( root, "actions-cold" ) } );
		try {
			const second = await buildBc7TextureVariants( { publicRoot, out, store: coldStore, jobs: FIXTURE_JOBS } );
			assert.equal( second.stored, 0 );
			assert.equal( second.encoded, 0 );
			assert.equal( second.cached, 2, "the digest cache serves a cold store" );
		} finally {
			await coldStore.shutdown();
		}

		// The encoder's cache is gone and the variants are deleted: only
		// the store can supply them, and it must supply the same bytes.
		rmSync( path.join( out, "intermediate" ), { recursive: true, force: true } );
		rmSync( path.join( out, "client-public" ), { recursive: true, force: true } );
		const third = await run();
		assert.equal( third.stored, 2 );
		assert.equal( third.placed, 2 );
		assert.equal( third.encoded + third.cached, 0 );
		// A run served by the store reports the same totals as the one
		// that encoded: its sources are counted though never read.
		assert.equal( third.sourceBytes, first.sourceBytes );
		assert.equal( third.variantBytes, first.variantBytes );
		assert.deepEqual(
			[ ALPHA_PATH, OPAQUE_PATH ].map( publicPath => readFileSync( variantFile( out, publicPath ) ) ),
			before
		);

		// A touched source keeps its key; a changed byte misses.
		const objects = path.join( publicRoot, "assets", "world", "testville", "object-textures" );
		const later = new Date( Date.now() + 60000 );
		utimesSync( path.join( objects, "opaque.texture" ), later, later );
		const alphaFile = path.join( objects, "alpha.texture" ), bytes = readFileSync( alphaFile );
		bytes[bytes.length - 1] ^= 0xff;
		writeFileSync( alphaFile, bytes );
		const fourth = await run();
		assert.equal( fourth.stored, 1 );
		assert.equal( fourth.encoded + fourth.cached, 1 );
	} finally {
		await store.shutdown();
		rmSync( root, { recursive: true, force: true } );
	}
});

test("a round trip writes the BC7 result decoded back to BGRA at the source's path", async ( t ) => {
	if ( process.platform !== "win32" ) {
		t.skip( "the pinned texconv is windows-x64 only" );
		return;
	}
	const root = mkdtempSync( path.join( tmpdir(), "sro-bc7-roundtrip-" ) );
	const out = path.join( root, "out" ), roundtrip = path.join( root, "roundtrip" );
	try {
		const { publicRoot } = fixture( root );
		await buildBc7TextureVariants( { publicRoot, out, roundtrip, jobs: FIXTURE_JOBS } );
		const back = decodeNativeTexture(
			new Uint8Array( readFileSync( path.join( roundtrip, ...ALPHA_PATH.split( "/" ) ) ) )
		);
		assert.equal( back.format, "bgra8unorm" );
		assert.equal( back.width, 8 );
		assert.equal( back.levels.length, 4 );
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
});
