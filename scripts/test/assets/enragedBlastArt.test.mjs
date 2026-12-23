/*
===========================================================================

enragedBlastArt.test.mjs - the azure debuff area of the INT Enraged uniques

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { azure, azureTexture, enragedBlastProgram } from "../../build/effects/enragedBlastArt.mjs";
import { ntxContainer } from "../../build/textures/textureContainers.mjs";

const RED = [ 254, 25, 25, 180 ];
const AZURE = [ 25, 128, 254, 180 ];
const DXT3 = Buffer.from( "DXT3" ).readUInt32LE();
const BGRA = 21; // D3DFMT_A8R8G8B8

test("red turns azure, greys and alpha stay", () => {
	assert.deepEqual( azure( RED ), AZURE );
	assert.deepEqual( azure( [ 90, 90, 90, 7 ] ), [ 90, 90, 90, 7 ] );
	assert.deepEqual( azure( [ 255, 255, 255 ] ), [ 255, 255, 255 ] );
});

test("an uncompressed texture is recoloured pixel by pixel, its source untouched", () => {
	const source = ntxContainer( 2, 1, BGRA, [ Buffer.from( [ 25, 25, 254, 9, 40, 40, 40, 200 ] ) ] );
	const before = Buffer.from( source );
	const out = azureTexture( source, "t" );
	assert.deepEqual( [ ...out.subarray( 20 ) ], [ 254, 128, 25, 9, 40, 40, 40, 200 ] );
	assert.deepEqual( out.subarray( 0, 20 ), before.subarray( 0, 20 ) );
	assert.deepEqual( source, before );
});

test("a DXT3 texture turns its endpoints and keeps alpha and indices", () => {
	const block = Buffer.from( [ 1, 2, 3, 4, 5, 6, 7, 8, 0x00, 0xf8, 0x00, 0x00, 0xaa, 0xbb, 0xcc, 0xdd ] );
	const out = azureTexture( ntxContainer( 4, 4, DXT3, [ block ] ), "t" ).subarray( 20 );
	assert.deepEqual( out.subarray( 0, 8 ), block.subarray( 0, 8 ) );
	assert.deepEqual( out.subarray( 12 ), block.subarray( 12 ) );
	// 0xf800 is pure red: no red left, 115 of green, full blue.
	assert.equal( out.readUInt16LE( 8 ), 28 << 5 | 31 );
	assert.equal( out.readUInt16LE( 10 ), 0 );
});

test("another texture layout refuses", () => {
	const dxt1 = Buffer.from( "DXT1" ).readUInt32LE();
	assert.throws( () => azureTexture( ntxContainer( 4, 4, dxt1, [ Buffer.alloc( 8 ) ] ), "odd" ), /odd is neither/ );
});

test("the program is recoloured on every emitter and names its own textures", () => {
	const emitter = ( texture, children = [] ) => ({
		controllers: [],
		globalData: { parameters: [ { kind: "BlendDiffuseGraph", value: { points: [ { time: 0, value: RED } ] } } ] },
		renderProgram: [ { parameter: { kind: "FrameDiffuse", value: [ RED ] } } ],
		resource: { meshes: [ { mesh: "m.bms", textures: [ texture ] } ] },
		children
	});
	const source = { root: emitter( "textures\\Oura_05.ddj", [ emitter( "textures\\brood001.ddj" ) ] ) };
	const before = JSON.stringify( source );
	const { effect, textures } = enragedBlastProgram( source );
	assert.equal( JSON.stringify( source ), before, "the source program is not mutated" );
	for ( const node of [ effect.root, effect.root.children[0] ] ) {
		assert.deepEqual( node.globalData.parameters[0].value.points[0].value, AZURE );
		assert.deepEqual( node.renderProgram[0].parameter.value, [ AZURE ] );
		assert.equal( node.resource.meshes[0].mesh, "m.bms" );
	}
	assert.equal( effect.root.children[0].resource.meshes[0].textures[0], "textures\\port_azure_brood001.ddj" );
	assert.deepEqual( textures, {
		"textures/port_azure_oura_05.texture": "textures/oura_05.texture",
		"textures/port_azure_brood001.texture": "textures/brood001.texture"
	} );
});
