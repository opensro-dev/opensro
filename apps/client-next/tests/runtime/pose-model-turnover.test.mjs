/*
===========================================================================

pose-model-turnover.test.mjs - an evaluator outlives no model it was built on

A hidden tab presents characters without a prepare pass. Its residency
relief may retire a body and its assembly while the actor's evaluator
stays, and the body decodes fresh under the same name with its clips
admitted in another order. The evaluator took the new catalogue by length,
so a stance admitted at an index it already counted never reached it: the
actor stood in the rest pose and filed animation-clip-missing for a clip
its model holds.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { geometryFake } from "../helpers/geometry-commands.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createCharacters } = await import( "../../src/engine/runtime/renderer/characters/characters.ts" );
const { CHARACTER_MODELS } = await import( "../../src/engine/foundation/animation/character-budget.ts" );
const { identity } = await import( "../../src/engine/foundation/rendering/world-math.ts" );

const BODY = "body", LOOK = "assembly:body", GID = 1, REGION = 257;
const UNARMED = "native:default:6", HARP = "native:harf:6";

/*
================
model

One skinned triangle that only stands.
================
*/
function model() {
	return {
		nodes: [ { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ],
		images: [],
		clips: [ { name: "stand", duration: 1, channels: [] } ],
		primitives: [ {
			name: "mesh",
			node: 0,
			image: -1,
			joints: [ 0 ],
			inverseBind: identity(),
			geometry: {
				positions: new Float32Array( 9 ),
				indices: new Uint32Array( [ 0, 1, 2 ] ),
				transform: identity()
			}
		} ]
	};
}

/*
================
stance

One native clip that moves the root.
================
*/
const stance = () => ({
	duration: 1,
	channels: [ {
		bone: "root",
		path: "translation",
		interpolation: "LINEAR",
		times: Float32Array.of( 0, 1 ),
		values: Float32Array.of( 5, 0, 0, 5, 0, 0 )
	} ]
});

/*
================
wear

Admits the body with one stance and draws the actor in it.
================
*/
function wear( owner, clip, time ) {
	owner.model( BODY, model(), [] );
	owner.retain( [ BODY ] );
	owner.animation( BODY, clip, stance() );
	owner.assembly( LOOK, BODY, [] );
	owner.actors( [ {
		gid: GID,
		model: LOOK,
		clip,
		time,
		loop: true,
		scale: 1,
		pose: { regionId: REGION, x: 0, y: 0, z: 100, yaw: 0 }
	} ] );
	owner.prepare( geometryFake(), { upload() {}, release() {} }, REGION, undefined, false, time, true, true, true );
	return owner.takeDegradations().map( row => row.message );
}

test("an actor whose body decoded fresh while the tab was hidden plays its new stance", () => {
	const owner = createCharacters();
	assert.deepEqual( wear( owner, UNARMED, 1 ), [] );
	// Hidden: published without a prepare pass, then relieved by admissions.
	owner.actors( [] );
	owner.retain( [] );
	for ( let index = 0; index < CHARACTER_MODELS; index++ ) {
		owner.model( `other${index}`, model(), [] );
	}
	assert.equal( owner.hasModel( BODY ), false, "relief retired the body" );
	owner.retain( [] );
	assert.deepEqual( wear( owner, HARP, 2 ), [] );
});
