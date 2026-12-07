/*
===========================================================================

pose-evaluator-reuse.test.mjs - an actor whose model id changes over
the same skeleton and primitive list keeps its pose evaluator. Staged
effects and part-less assemblies change the model id while sharing the
body's topology arrays; recreating the evaluator threw away its clips,
samples and LOD for an identical skeleton (createCharacterPose was a
717k-allocation subtree in the 2026-12-07 heap window). A model whose
primitive list differs still recreates: the palette is built from it.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { geometryFake } from "../helpers/geometry-commands.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createCharacters } = await import( "../../src/engine/runtime/renderer/characters/characters.ts" );

// The renderer's image owner; the body has no image to upload.
const IMAGES = {
	upload() {
		throw Error( "The body has no image" );
	},
	release() {}
};
const VIEW = Float32Array.of( .01, 0, 0, 0, 0, .01, 0, 0, 0, 0, .001, 0, 0, 0, .5, 1 );
const POSE = { regionId: 257, x: 0, y: 0, z: 0, yaw: 0 };

const identity = () => Float32Array.of( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 );

/*
================
channelClip

A clip that moves the root along x, so every evaluation is real work.
================
*/
function channelClip( name ) {
	return {
		name,
		duration: 1,
		channels: [ {
			node: 0,
			path: "translation",
			interpolation: "LINEAR",
			times: Float32Array.of( 0, 1 ),
			values: Float32Array.of( 0, 0, 0, 10, 0, 0 )
		} ]
	};
}

/** @type {import("../../src/engine/contracts/character.ts").CharacterModel} */
const BODY = /** @type {any} */ ({
	nodes: [ { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ],
	images: [],
	clips: [ channelClip( "move" ), channelClip( "run" ) ],
	primitives: [ {
		name: "body",
		node: 0,
		joints: [ 0 ],
		inverseBind: identity(),
		image: -1,
		geometry: {
			positions: new Float32Array( 9 ),
			indices: Uint32Array.of( 0, 1, 2 ),
			transform: identity(),
			material: { color: [ 1, 1, 1, 1 ], alphaCutoff: 0, blend: false, doubleSided: true }
		}
	} ]
});
// Another body object whose primitive list is its own: a new palette.
// (The assembly case is admitted through owner.assembly below: a
// part-less assembly over the body, production's shape.)
const OTHER = { ...BODY, primitives: [ { ...BODY.primitives[0] } ] };

/*
================
actor

The one actor under its current model id at time seconds.
================
*/
/**
 * @param {string} model
 * @param {number} seconds
 * @returns {import("../../src/engine/contracts/character.ts").CharacterActor}
 */
function actor( model, seconds ) {
	return /** @type {import("../../src/engine/contracts/character.ts").CharacterActor} */ (/** @type {unknown} */ ({
		gid: 7,
		model,
		pose: POSE,
		clip: "move",
		time: seconds % 1,
		loop: true,
		scale: 1
	}));
}

test("a model change over the same topology reuses the actor's evaluator", () => {
	const owner = createCharacters();
	owner.model( "body", BODY, [] );
	owner.assembly( "assembly", "body", [] );
	owner.model( "other", OTHER, [] );
	const gpu = geometryFake( {} );
	try {
		owner.actors( [ actor( "body", 0 ) ] );
		owner.prepare( gpu, IMAGES, 257, VIEW, false, 0 );
		assert.equal( owner.stats().poseCreations, 1, "the first frame creates the evaluator" );
		assert.equal( owner.stats().poseReuses, 0, "nothing to reuse yet" );
		owner.actors( [ actor( "assembly", .5 ) ] );
		owner.prepare( gpu, IMAGES, 257, VIEW, false, .5 );
		assert.equal( owner.stats().poseCreations, 0, "the assembly over the same topology creates none" );
		assert.equal( owner.stats().poseReuses, 1, "the evaluator is reused" );
		owner.actors( [ actor( "other", .6 ) ] );
		owner.prepare( gpu, IMAGES, 257, VIEW, false, .6 );
		assert.equal( owner.stats().poseCreations, 1, "a different primitive list recreates" );
		assert.equal( owner.stats().poseReuses, 0, "no reuse across primitive lists" );
	} finally {
		owner.dispose( gpu, null );
	}
});
