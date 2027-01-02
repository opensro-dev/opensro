/*
===========================================================================

world-image-pixels.test.mjs - a phone gives up a world texture's pixels

Once its image draw exists, a texture's pixels are a second copy of GPU
memory (#4545). A phone releases them (renderer world/world-images.ts) and
asks for the texture again only when something new needs them: another
image draw, a mask nobody made, or a new device. Everywhere else the
pixels stay.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { CULL_COMMANDS } from "../helpers/cull-commands.mjs";
import { geometryFake } from "../helpers/geometry-commands.mjs";

const { createWorldRenderer } = await import( "@/engine/runtime/renderer/world/world" );
const { createWorldImages } = await import( "@/engine/runtime/renderer/world/world-images" );

const SIDE = 4;
const BC1_BLOCK_BYTES = 8;
const TEXTURE_BYTES = SIDE * SIDE * 5;
const SETTLE_ROUNDS = 4;
const LEAF = "/leaf.texture", BARK = "/bark.texture";
const IDENTITY = [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ];

/*
================
texture

A 4x4 BC1 texture of one block.
================
*/
/** @returns {import("../../src/engine/contracts/texture.ts").NativeTexture} */
function texture() {
	return {
		kind: "native-texture",
		width: SIDE,
		height: SIDE,
		format: "bc1-rgba-unorm",
		levels: [ new Uint8Array( BC1_BLOCK_BYTES ) ]
	};
}

/*
================
group

One triangle drawn with the ordered frames.
================
*/
function group( id, frames, material = {} ) {
	return {
		id,
		center: [ 0, 0, 0 ],
		radius: 10000,
		material: {
			color: [ 1, 1, 1, 1 ],
			alphaCutoff: 0,
			blend: false,
			doubleSided: true,
			texture: frames[0],
			frames,
			...material
		},
		geometry: {
			positions: new Float32Array( [ 0, 0, 0, 1, 0, 0, 0, 1, 0 ] ),
			normals: new Float32Array( 9 ),
			uvs: new Float32Array( 6 ),
			indices: new Uint32Array( [ 0, 1, 2 ] ),
			transform: new Float32Array( IDENTITY ),
			instances: new Float32Array( IDENTITY )
		}
	};
}

/*
================
textureOwner

Image commands that record every upload's frames.
================
*/
/** @returns {any} */
function textureOwner() {
	const uploads = [];
	return {
		uploads,
		upload( image, frames = [ image ] ) {
			assert.ok( frames.every( Boolean ), "an upload got a texture without pixels" );
			uploads.push( frames.length );
			return {};
		},
		release() {}
	};
}

/*
================
drawnWorld

A world renderer holding the scene of groups, each missing texture handed
in as it is asked for. asked lists every request in order.
================
*/
function drawnWorld( spendPixels, groups ) {
	const world = createWorldRenderer( undefined, undefined, undefined, undefined, spendPixels );
	const geometry = geometryFake( { ...CULL_COMMANDS, upload: data => ({ data }) } ), textures = textureOwner();
	const asked = [];
	const answer = path => {
		asked.push( path );
		world.texture( path, texture() );
	};
	const settle = () => {
		for ( let round = 0; round < SETTLE_ROUNDS; round++ ) {
			world.neededTextures().forEach( answer );
			world.prepare( geometry, textures, 1 );
		}
	};
	world.scene( { id: "scene", originRegion: 1, warnings: [], groups } );
	settle();
	return { world, geometry, textures, asked, settle };
}

test("a phone's texture keeps its draw, size and mask but not its pixels", () => {
	const images = createWorldImages( undefined, true ), textures = textureOwner();
	images.add( LEAF, texture(), TEXTURE_BYTES );
	const mask = images.pickMask( LEAF ), draw = images.framesDraw( textures, [ LEAF ] );
	assert.equal( images.holdsPixels( LEAF ), false );
	assert.ok( images.has( LEAF ) );
	assert.equal( images.pickMask( LEAF ), mask );
	assert.equal( images.draw( textures, LEAF ), draw );
	assert.equal( images.bytes(), TEXTURE_BYTES );
	assert.deepEqual( images.lacking( [ LEAF ], true ), [] );
	assert.deepEqual( images.lacking( [ LEAF, BARK ], false ), [ LEAF, BARK ], "another image draw needs the pixels" );
});

test("a desktop keeps the pixels", () => {
	const images = createWorldImages(), textures = textureOwner();
	images.add( LEAF, texture(), TEXTURE_BYTES );
	images.framesDraw( textures, [ LEAF ] );
	assert.ok( images.holdsPixels( LEAF ) );
	images.invalidate();
	assert.ok( images.has( LEAF ) );
});

test("a spent texture without a mask is asked for again only for picking", () => {
	const images = createWorldImages( undefined, true ), textures = textureOwner();
	images.add( LEAF, texture(), TEXTURE_BYTES );
	images.framesDraw( textures, [ LEAF ] );
	assert.deepEqual( images.lacking( [ LEAF ], false ), [] );
	assert.deepEqual( images.lacking( [ LEAF ], true ), [ LEAF ] );
	images.add( LEAF, texture(), TEXTURE_BYTES );
	assert.equal( images.bytes(), TEXTURE_BYTES, "a texture that came again counts once" );
	assert.ok( images.pickMask( LEAF ) );
});

test("a new device asks for spent textures again", () => {
	const phone = drawnWorld( true, [ group( "leaf", [ LEAF ] ) ] );
	assert.deepEqual( phone.asked, [ LEAF ] );
	phone.world.invalidate();
	phone.settle();
	assert.deepEqual( phone.asked, [ LEAF, LEAF ] );
	assert.equal( phone.world.stats().pendingGroups, 0 );

	const desktop = drawnWorld( false, [ group( "leaf", [ LEAF ] ) ] );
	desktop.world.invalidate();
	desktop.settle();
	assert.deepEqual( desktop.asked, [ LEAF ] );
});

test("one scene draws a texture alone and as a frame of an animation", () => {
	const { world, textures } = drawnWorld( true, [
		group( "leaf", [ LEAF ] ),
		group( "water", [ LEAF, BARK ] ),
		group( "bark", [ BARK ] )
	] );
	assert.equal( world.stats().pendingGroups, 0 );
	assert.equal( world.stats().pendingTextures, 0 );
	assert.deepEqual( [ ...textures.uploads ].sort(), [ 1, 1, 2 ] );
});

test("a texture nobody draws any more gives back its pixels, and so does a replaced one", () => {
	const images = createWorldImages(), owner = textureOwner();
	const dropped = texture(), replaced = texture(), kept = texture();
	images.add( LEAF, dropped, TEXTURE_BYTES );
	images.add( BARK, replaced, TEXTURE_BYTES );
	images.add( BARK, kept, TEXTURE_BYTES );
	images.collect( owner, new Set(), new Set( [ BARK ] ) );
	assert.deepEqual( [ dropped, replaced, kept ].map( image => image.levels[0].length ), [ 0, 0, BC1_BLOCK_BYTES ] );
});
