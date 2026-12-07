/*
===========================================================================

dungeonSoundTiles.test.mjs - the dungeon footstep surface grid

Synthetic blocks and nav payloads, no game data: the tile grid the
dungeon world builder rasterizes from the placed block nav cells (#5802).

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";

import { buildDungeonSoundTiles, classifyDungeonFloorTexture } from "../../build/world/assets/dungeonSoundTiles.mjs";

// One BMS offset-7 payload: a flat 40x40 quad of two nav cells.
function navPayload( y = 0 ) {
	const bytes = [];
	const u8 = ( n ) => bytes.push( n );
	const u16 = ( n ) => bytes.push( n & 255, (n >> 8) & 255 );
	const u32 = ( n ) => bytes.push( n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255 );
	const f32 = ( n ) => {
		const view = new DataView( new ArrayBuffer( 4 ) );
		view.setFloat32( 0, n, true );
		bytes.push( ...new Uint8Array( view.buffer ) );
	};
	u32( 4 );
	for ( const [x, z] of [ [ 0, 0 ], [ 40, 0 ], [ 40, 40 ], [ 0, 40 ] ] ) {
		f32( x );
		f32( y );
		f32( z );
		u8( 0 );
	}
	u32( 2 );
	for ( const cell of [ [ 0, 1, 2 ], [ 0, 2, 3 ] ] ) {
		for ( const vertex of cell ) u16( vertex );
		u16( 0 );
	}
	return Buffer.from( bytes );
}

function navWire( y ) {
	const payload = navPayload( y );
	return {
		sourcePath: "prim/mesh/test/floor.bms",
		byteLength: 200 + payload.length,
		headerOffsets: [ 0, 0, 0, 0, 0, 0, 0, 200, 0, 0, 0, 0 ],
		nativePayloads: [ {
			kind: "bms-offset7-post-payload-tail",
			byteOffset: 200,
			rawBase64: payload.toString( "base64" )
		} ]
	};
}

function fixture( { y = 0, textureName = "stone_floor01.ddj", waterSurfaces = [] } = {} ) {
	return {
		blocks: [ {
			index: 0,
			path: "res\\dun\\test\\room.bsr",
			position: [ 100, 0, -60 ],
			yaw: 0
		} ],
		navResources: {
			bsr: [ { sourcePath: "res/dun/test/room.bsr", meshPaths: [ "prim/mesh/test/floor.bms" ] } ],
			meshes: [ navWire( y ) ]
		},
		objectResources: {
			bsr: [ {
				sourcePath: "res/dun/test/room.bsr",
				materialPaths: [ "prim/mtrl/test/set.bmt" ],
				meshPaths: [ "prim/mesh/test/floor.bms" ]
			} ],
			materialSets: [ {
				sourcePath: "prim/mtrl/test/set.bmt",
				materials: [ { name: "Floor", textureName } ]
			} ],
			meshes: [ { sourcePath: "prim/mesh/test/floor.bms", metadata: { materialName: "Floor" } } ],
			textures: [ {
				sourcePath: `prim/mtrl/test/${textureName}`,
				imagePublicPath: "/assets/test/floor.texture"
			} ]
		},
		waterSurfaces
	};
}

function tileIds( region ) {
	const bytes = Buffer.from( region.tileTextureIds, "base64" );
	const ids = [];
	for ( let i = 0; i < bytes.length; i += 2 ) ids.push( bytes.readUInt16LE( i ) );
	return ids;
}

// The region's stacked layers as [height, textureId] pairs per tile.
function tileLayers( region ) {
	const offsetBytes = Buffer.from( region.tileLayerOffsets, "base64" );
	const heights = Buffer.from( region.tileLayerHeights, "base64" );
	const textures = Buffer.from( region.tileLayerTextureIds, "base64" );
	const offsets = [];
	for ( let i = 0; i < offsetBytes.length; i += 4 ) offsets.push( offsetBytes.readUInt32LE( i ) );
	const tiles = [];
	for ( let tile = 0; tile + 1 < offsets.length; tile++ ) {
		const layers = [];
		for ( let j = offsets[tile]; j < offsets[tile + 1]; j++ ) {
			layers.push( [ heights.readFloatLE( j * 4 ), textures.readUInt16LE( j * 2 ) ] );
		}
		tiles.push( layers );
	}
	return tiles;
}

// A stone room and an identical wooden deck stacked 8 units over it.
function stackedFixture( { waterSurfaces = [] } = {} ) {
	const base = fixture();
	base.blocks.push( {
		index: 1,
		path: "res\\dun\\test\\deck.bsr",
		position: [ 100, 8, -60 ],
		yaw: 0
	} );
	base.navResources.bsr.push( { sourcePath: "res/dun/test/deck.bsr", meshPaths: [ "prim/mesh/test/deck.bms" ] } );
	base.navResources.meshes.push( {
		...navWire( 0 ),
		sourcePath: "prim/mesh/test/deck.bms"
	} );
	base.objectResources.bsr.push( {
		sourcePath: "res/dun/test/deck.bsr",
		materialPaths: [ "prim/mtrl/test/deckset.bmt" ],
		meshPaths: [ "prim/mesh/test/deck.bms" ]
	} );
	base.objectResources.materialSets.push( {
		sourcePath: "prim/mtrl/test/deckset.bmt",
		materials: [ { name: "Floor", textureName: "wooden_deck01.ddj" } ]
	} );
	base.objectResources.meshes.push(
		{ sourcePath: "prim/mesh/test/deck.bms", metadata: { materialName: "Floor" } }
	);
	base.objectResources.textures.push( {
		sourcePath: "prim/mtrl/test/wooden_deck01.ddj",
		imagePublicPath: "/assets/test/deck.texture"
	} );
	base.waterSurfaces = waterSurfaces;
	return base;
}

test("classifies floor textures by their authored names, never further", () => {
	assert.equal( classifyDungeonFloorTexture( "stone_room101_bottom01.ddj" ), 3 );
	assert.equal( classifyDungeonFloorTexture( "jinsi_floor3_tile01.ddj" ), 3 );
	assert.equal( classifyDungeonFloorTexture( "jinsi_floor3_watertile01.ddj" ), 7 );
	assert.equal( classifyDungeonFloorTexture( "wooden_deck01.ddj" ), 5 );
	assert.equal( classifyDungeonFloorTexture( "togicv.ddj" ), undefined );
	assert.equal( classifyDungeonFloorTexture( "hide_bottom.ddj" ), undefined );
});

test("rasterizes the placed nav cells over the region frame", () => {
	const built = buildDungeonSoundTiles( fixture() );
	assert.ok( built );
	assert.deepEqual(
		[ built.region.tileOriginX, built.region.tileOriginZ, built.region.tilesX, built.region.tilesZ ],
		[ 100, -60, 3, 3 ]
	);
	// The quad covers the four tile centres of its 40x40 span.
	assert.deepEqual( tileIds( built.region ), [ 1, 1, 0, 1, 1, 0, 0, 0, 0 ] );
	assert.deepEqual( built.referencedTiles, [
		{ textureId: 1, flags: 3, imagePublicPath: "/assets/test/floor.texture" }
	] );
});

test("a water surface on the floor takes the water surface", () => {
	const built = buildDungeonSoundTiles( fixture( {
		waterSurfaces: [ { vertices: [ 100, 2, -60, 140, 2, -60, 140, 2, -20, 100, 2, -20 ] } ]
	} ) );
	assert.deepEqual( tileIds( built.region ), [ 2, 2, 0, 2, 2, 0, 0, 0, 0 ] );
	assert.deepEqual( built.referencedTiles[1], { textureId: 2, flags: 7 } );
	// A sheet floating far above the floor is not the floor's surface.
	const high = buildDungeonSoundTiles( fixture( {
		waterSurfaces: [ { vertices: [ 100, 40, -60, 140, 40, -60, 140, 40, -20, 100, 40, -20 ] } ]
	} ) );
	assert.deepEqual( tileIds( high.region ), [ 1, 1, 0, 1, 1, 0, 0, 0, 0 ] );
});

test("a region with no walkable floor mesh publishes no grid", () => {
	const input = fixture();
	input.navResources.meshes = [];
	assert.equal( buildDungeonSoundTiles( input ), undefined );
});

test("stacked floors each keep a layer, lowest still answers the plain grid (#5822)", () => {
	const built = buildDungeonSoundTiles( stackedFixture() );
	assert.ok( built );
	// The texture-id grid keeps its meaning: the lowest floor's texture.
	assert.deepEqual( tileIds( built.region ), [ 1, 1, 0, 1, 1, 0, 0, 0, 0 ] );
	// The layers carry both floors with their heights, ascending.
	const layers = tileLayers( built.region );
	assert.deepEqual( layers[0], [ [ 0, 1 ], [ 8, 2 ] ], "stone floor at 0, wooden deck at 8" );
	assert.deepEqual( layers[1], [ [ 0, 1 ], [ 8, 2 ] ] );
	assert.deepEqual( layers[2], [], "a tile no cell covers has no layer" );
	assert.deepEqual( built.referencedTiles, [
		{ textureId: 1, flags: 3, imagePublicPath: "/assets/test/floor.texture" },
		{ textureId: 2, flags: 5, imagePublicPath: "/assets/test/deck.texture" }
	] );
});

test("water sits on the layer it covers, not the deck above it (#5822)", () => {
	const built = buildDungeonSoundTiles( stackedFixture( {
		waterSurfaces: [ { vertices: [ 100, 10, -60, 140, 10, -60, 140, 10, -20, 100, 10, -20 ] } ]
	} ) );
	// The sheet floats 2 over the deck and 10 over the stone: the deck
	// layer wades, the stone layer stays stone, and the plain grid
	// (the lowest layer) still answers stone.
	assert.deepEqual( tileLayers( built.region )[0], [ [ 0, 1 ], [ 8, 3 ] ] );
	assert.deepEqual( tileIds( built.region ), [ 1, 1, 0, 1, 1, 0, 0, 0, 0 ] );
	assert.deepEqual( built.referencedTiles[2], { textureId: 3, flags: 7 } );
});
