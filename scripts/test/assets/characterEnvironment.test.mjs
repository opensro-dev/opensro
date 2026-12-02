/*
===========================================================================

characterEnvironment.test.mjs - which environment records stage a material

AEE6D0 runs its coverage half for every record its pass calls, then
stages the sphere only when base word 3 equals the id the pass passed:
-1 in the general pass (AB0800), the subset index in the material pass
(AB08C0). These tests pin that rule through characterMaterialState, the
one entry point the exporters call.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { characterMaterialState } from "../../build/shared/characterMaterialState.mjs";
import { characterEnvironment, ENVIRONMENT_ADD, ENVIRONMENT_METAL } from "../../build/shared/characterEnvironment.mjs";

const ALL = 0xffffffff;
const METAL_WORD5 = 1;

/*
================
record

One ambient CRTModEnvMap record: pass in word 1, material id in word 3.
================
*/
function record(
	pass,
	materialId,
	{ word5 = METAL_WORD5, kind = 2, stateId = -1, words24 = [ 1, 65536, 1, 7 ] } = {}
) {
	return { kind, stateId, baseWords: [ 0x3f000000, pass, 256, materialId, 0, word5 ], words24 };
}

test("a general record for every material stages each subset", () => {
	for ( const index of [ 0, 3 ] ) {
		assert.deepEqual( characterEnvironment( 0, [ record( 1, ALL ) ], index ), {
			textureId: 1,
			mode: ENVIRONMENT_METAL
		} );
	}
});

test("a material record stages only the subset it names", () => {
	assert.deepEqual( characterEnvironment( 0, [ record( 2, 2 ) ], 2 ), { textureId: 1, mode: ENVIRONMENT_METAL } );
	assert.equal( characterEnvironment( 0, [ record( 2, 2 ) ], 1 ), undefined );
});

test("a general record naming a subset never stages, but keeps its coverage", () => {
	const modifiers = [ record( 1, 2 ) ];
	for ( const index of [ 0, 2 ] ) {
		assert.equal( characterEnvironment( 0, modifiers, index ), undefined );
		assert.equal( characterMaterialState( 0x200, modifiers, index ).fadeAlphaOnly, true );
	}
});

test("a material record naming -1 never stages, but keeps its coverage", () => {
	const modifiers = [ record( 2, ALL, { word5: METAL_WORD5 | 2 } ) ];
	assert.equal( characterEnvironment( 0, modifiers, 0 ), undefined );
	assert.equal( characterMaterialState( 0, modifiers, 0 ).alphaCutoff, 1 / 255 );
});

test("the ADD table entry stages from a material record", () => {
	assert.deepEqual( characterEnvironment( 0, [ record( 2, 0, { word5: 0 } ) ], 0 ), {
		textureId: 1,
		mode: ENVIRONMENT_ADD
	} );
});

test("animated records and mixed passes stay refused", () => {
	assert.throws( () => characterEnvironment( 0, [ record( 1, ALL, { stateId: 3 } ) ], 0 ), /runtime ownership/ );
	assert.throws( () => characterEnvironment( 0, [ record( 1, ALL ), record( 2, 0 ) ], 0 ), /pass order/ );
});
