/*
===========================================================================

geometry-folds.test.mjs - which draws take a folded shader

A fold removes shading paths, so a draw may take one only when its packed
material holds every value the fold assumes. geometry-folds.test.mjs in
tests/browser compares the pixels.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const DEVICE = "../../src/engine/runtime/renderer/device/";
const { FOLDED_STATES, foldOf, foldedWords, foldShader } = await import( DEVICE + "geometry-folds.ts" );
const { geometryPipelineState, packMaterial } = await import( DEVICE + "geometry-material.ts" );
const { variantOf } = await import( DEVICE + "geometry-bindings.ts" );

const GROUND = { color: [ 1, 1, 1, 1 ], alphaCutoff: 0, blend: false, doubleSided: true, unlit: true };
// The three folds' materials as the world worker and world-material.ts write them.
const MATERIALS = {
	"ground": { ...GROUND, terrain: true },
	"ground-light": { ...GROUND, blend: true, lightmap: true },
	"scenery": { color: [ 1, 1, 1, 1 ], alphaCutoff: 0.5, blend: false, unlit: false, objectFade: true }
};
/*
================
fold

The fold a world draw of material takes, with any other geometry fields.
================
*/
function fold( material, fields = {} ) {
	const data = { world: true, material, ...fields };
	return foldOf( data, packMaterial( data, 1, undefined ) );
}

test("terrain, its lightmap and plain scenery each take their fold", () => {
	for ( const [name, material] of Object.entries( MATERIALS ) ) assert.equal( fold( material ), name );
	assert.equal( fold( { ...MATERIALS.ground, blend: true } ), "ground" );
});

test("a draw that differs in any folded word keeps the whole shader", () => {
	for ( const [name, material] of Object.entries( MATERIALS ) ) {
		const data = { world: true, material }, packed = packMaterial( data, 1, undefined );
		for ( const { input, word } of foldedWords( name ) ) {
			const changed = packed.slice();
			changed[word] += 1;
			assert.equal( foldOf( data, changed ), undefined, `${name} ${input}` );
		}
	}
});

test("a material with a path of its own keeps the whole shader", () => {
	const { scenery, ground } = MATERIALS;
	const fog = { color: 0x102030, nearPlane: 10, farPlane: 100, intensity: 1, linear: true };
	assert.equal( fold( { ...scenery, fog } ), undefined );
	assert.equal( fold( { ...scenery, environmentReflection: 1 } ), undefined );
	assert.equal( fold( { ...scenery, objectLightmap: true } ), undefined );
	assert.equal( fold( { ...ground, water: true } ), undefined );
	assert.equal( fold( { ...ground, alphaCutoff: 0.5 } ), undefined );
	assert.equal( fold( { ...GROUND } ), undefined );
});

test("draws whose material changes after upload never fold", () => {
	const { scenery } = MATERIALS;
	assert.equal( fold( scenery, { dynamicMaterial: true } ), undefined );
	assert.equal( fold( scenery, { bones: new Float32Array( 16 ) } ), undefined );
	assert.equal( fold( scenery, { world: false } ), undefined );
});

test("the water reflection's capture draws with the whole shader", () => {
	assert.equal( variantOf( { fold: "ground" } ), "ground" );
	assert.equal( variantOf( { fold: "ground" }, true ), undefined );
	assert.equal( variantOf( { rowStates: {} }, true ), "rows" );
});

test("the states compiled at startup are the ones the folds draw with", () => {
	const states = name => FOLDED_STATES.filter( row => row.fold === name ).map( row => row.state );
	const { scenery, ground } = MATERIALS;
	assert.deepEqual( states( "ground" ), [ ground, { ...ground, blend: true } ].map( geometryPipelineState ) );
	assert.deepEqual( states( "ground-light" ), [ geometryPipelineState( MATERIALS["ground-light"] ) ] );
	assert.deepEqual(
		states( "scenery" ),
		[ { ...scenery, doubleSided: true }, scenery ].map( geometryPipelineState )
	);
});

test("scenery is checked for its terrain mask input but still reads it", () => {
	const source = "fn shadeGeometry(x)->y {\n let a=material.options.z;\n}\n";
	assert.equal( foldShader( source, "scenery" ), source );
	assert.notEqual( foldShader( source, "ground" ), source );
});

test("folding changes only the fragment function", () => {
	const source =
		"a material.skin.z\nfn shadeGeometry(x)->y {\n let a=material.skin.z+material.stage.x;\n}\nb material.skin.z\n";
	assert.equal(
		foldShader( source, "scenery" ),
		"a material.skin.z\nfn shadeGeometry(x)->y {\n let a=0.0+0.0;\n}\nb material.skin.z\n"
	);
	assert.throws( () => foldShader( "fn other() {\n}\n", "scenery" ), /shadeGeometry/ );
});
