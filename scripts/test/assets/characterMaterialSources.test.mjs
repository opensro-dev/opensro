/*
===========================================================================

characterMaterialSources.test.mjs - one content-addressed GLB, several sources

A character GLB is named by its bytes, so two native files that convert
alike publish one GLB (heavy_11_ha.bsr under common/ and china/
woman_item, the e5a94a7d6 release). The roster may then record both: each
distinct source set is kept, and the bindings accept them only when every
mesh resolves to the same material flags and modifiers.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { publishedCharacterAssets, sameMaterials } from "../../build/char/characterMaterialBindings.mjs";

// The GLB both items publish, and the two native files behind it.
const GLB = "/assets/char/equipment/ch_w_shared.glb";
const COMMON = "res/item/common/woman_item/heavy_11_ha.bsr";
const CHINA = "res/item/china/woman_item/heavy_11_ha.bsr";

/*
================
binding

One mesh's binding entry, as characterMaterialBindings builds it.
================
*/
function binding( bsrPath, flags ) {
	return new Map( [ [ "EQ0", {
		bsrPath,
		materials: new Map( [ [ "Heavy", { flags } ] ] ),
		environmentModifiers: []
	} ] ] );
}

test("one GLB recorded from two native files keeps both source sets, once each", () => {
	const item = bsr => ({ glb: GLB, sources: { EQ0: { bsr } } });
	const roster = { models: [], dress: { a: item( COMMON ), b: item( CHINA ), c: item( COMMON ) } };
	const sets = publishedCharacterAssets( roster ).get( GLB );
	assert.equal( sets.length, 2 );
	assert.deepEqual( sets.map( set => set["part:EQ0"].bsr ).sort(), [ CHINA, COMMON ] );
});

test("two source sets agree only when every mesh has the same material flags", () => {
	assert.ok( sameMaterials( binding( COMMON, 3 ), binding( CHINA, 3 ) ), "different paths, same materials" );
	assert.ok( !sameMaterials( binding( COMMON, 3 ), binding( CHINA, 5 ) ), "different flags conflict" );
});
