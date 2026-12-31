/*
===========================================================================
treasureChests.test.mjs - the Treasure Rush chests' composed looks

Port-only, custom (SRO_SERVER_MISSIONS). Every chest is the Pandora
box's rig wearing a body (reshaped) and a material (wearing)
of the two boxes; a build without the Pandora box publishes none.
===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { publishTreasureChests, reshaped, wearing } from "../../build/char/treasureChests.mjs";
import {
	PANDORA_CODENAME,
	TREASURE_CHESTS,
	treasureChestCharacterRows
} from "../../build/char/treasureChestModels.mjs";
import { resolveCharacterInfoRows } from "../../build/shared/characterInfo.mjs";

/*
================
rigOf

A one-mesh rig of three vertices, its lowest at y 6 (the Pandora box's
bind frame), the third on the lid bone.
================
*/
function rigOf() {
	return {
		aggregateBox: [ -10, 6, -10, 10, 29, 10 ],
		skeleton: { boneCount: 4 },
		parts: [ {
			slot: 0,
			mesh: {
				materialName: "event_pandora",
				vertexCount: 3,
				triangleCount: 1,
				positions: Float32Array.from( [ 0, 6, 0, 1, 10, 0, 0, 28, 1 ] ),
				normals: Float32Array.from( [ 0, 1, 0, 0, 1, 0, 0, 1, 0 ] ),
				uvs: Float32Array.from( [ 0, 0, 1, 0, 0, 1 ] ),
				indices: Uint16Array.from( [ 0, 1, 2 ] ),
				boneIndices: Uint16Array.from( [ 0, 0, 0, 0, 2, 0 ] ),
				boneWeights: Float32Array.from( [ 1, 0, 1, 0, 1, 0 ] )
			}
		} ]
	};
}

/*
================
bodyOf

The same three vertices centred on the origin, as the Qin-Shi box's mesh
is (y -11.68..11.68).
================
*/
function bodyOf( vertexCount = 3 ) {
	return {
		materialName: "treasurebox",
		vertexCount,
		triangleCount: 1,
		positions: Float32Array.from( [ 0, -11.5, 0, 1, -7, 0, 0, 11.5, 1 ] ),
		normals: Float32Array.from( [ 1, 0, 0, 1, 0, 0, 1, 0, 0 ] ),
		uvs: Float32Array.from( [ .5, .5, .5, .5, .5, .5 ] ),
		indices: Uint16Array.from( [ 2, 1, 0 ] )
	};
}

test("a chest body takes the rig's skin and bind frame vertex by vertex", () => {
	const rig = rigOf(), body = bodyOf();
	const chest = reshaped( rig, body );
	const mesh = chest.parts[0].mesh;
	// Lifted so its lowest vertex stands where the rig's does (y 6).
	assert.deepEqual( Array.from( mesh.positions ), [ 0, 6, 0, 1, 10.5, 0, 0, 29, 1 ] );
	assert.equal( mesh.normals, body.normals );
	assert.equal( mesh.uvs, body.uvs );
	assert.equal( mesh.indices, body.indices );
	// The skin, the material name and the skeleton stay the rig's.
	assert.equal( mesh.boneIndices, rig.parts[0].mesh.boneIndices );
	assert.equal( mesh.boneWeights, rig.parts[0].mesh.boneWeights );
	assert.equal( mesh.materialName, "event_pandora" );
	assert.equal( chest.skeleton, rig.skeleton );
	// Neither input is moved in place.
	assert.equal( body.positions[1], -11.5 );
	assert.equal( rig.parts[0].mesh.positions[1], 6 );
});

test("a body of another vertex count is not the rig's model", () => {
	assert.throws( () => reshaped( rigOf(), bodyOf( 4 ) ), /4 vertices, its rig 3/ );
});

test("a chest wears one material on every mesh", () => {
	const golden = { textureName: "drop_ch_equip.ddj", flags: 0x140 };
	assert.deepEqual( [ ...wearing( rigOf(), golden ).entries() ], [ [ "event_pandora", golden ] ] );
});

test("a build without the Pandora box publishes no chest", async () => {
	assert.deepEqual( await publishTreasureChests( "unused", undefined ), [] );
	assert.deepEqual(
		await publishTreasureChests( "unused", { codename: "MOB_EVENT_PANDORA", error: "unresolved" } ),
		[]
	);
});

test("the chests resolve the Pandora box's characterInfo row", () => {
	const pandora = { codename: PANDORA_CODENAME, heightFactor: 1.9, soundProfileName: PANDORA_CODENAME };
	const fallback = { codename: "MOB_DEFAULT", heightFactor: 1, soundProfileName: "MOB_DEFAULT" };
	const characterRows = new Map( [
		[ "MOB_DEFAULT", [ "1", "1", "MOB_DEFAULT", "MOB_DEFAULT", "xxx" ] ],
		[ PANDORA_CODENAME, [ "1", "1933", PANDORA_CODENAME, PANDORA_CODENAME, "xxx" ] ],
		...treasureChestCharacterRows()
	] );
	const rows = resolveCharacterInfoRows( [ fallback, pandora ], characterRows );
	for ( const chest of TREASURE_CHESTS ) {
		const row = rows.find( row => row.codename === chest.codename );
		assert.deepEqual( row, { ...pandora, codename: chest.codename, contextCodename: PANDORA_CODENAME } );
	}
});
