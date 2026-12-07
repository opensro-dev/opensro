/*
===========================================================================

pose-work-stats.test.mjs - the renderer counts the pose work it skipped and forced

stats().poseWork reports, since the renderer began, the poses the crowd
gate held, the optional poses the frame budget deferred, the evaluations
an input forced past both (a cold evaluator, a new clip), the time those
took, and the owned poses' sample age at the last frame. A crowded actor
far enough to be throttled evaluates on every other native frame
(pose-lod.ts), whatever the display rate.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { geometryFake } from "../helpers/geometry-commands.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createCharacters } = await import( "../../src/engine/runtime/renderer/characters/characters.ts" );
const { NATIVE_FRAME_MS } = await import( "../../src/engine/foundation/rendering/native-cadence.ts" );
const { poseWorkWindow } = await import( "../../tools/perf/core/frame-budget.mjs" );

// A 240 Hz display, one second of it, and the throttled crowd's rate: one
// evaluation in every two native frames (pose-lod.ts THROTTLED_STEP).
const DISPLAY_HZ = 240;
const FRAMES = DISPLAY_HZ;
const THROTTLED_HZ = 30;
// The throttled crowd: a far fraction in a crowd.
const THROTTLED = Object.freeze( { fraction: .8, crowded: true } );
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

/*
================
walker

The throttled body at time seconds, playing clip.
================
*/
/**
 * @param {number} seconds
 * @param {string} [clip]
 * @returns {import("../../src/engine/contracts/character.ts").CharacterActor}
 */
function walker( seconds, clip = "move" ) {
	return /** @type {import("../../src/engine/contracts/character.ts").CharacterActor} */ (/** @type {unknown} */ ({
		gid: 7,
		model: "body",
		pose: POSE,
		clip,
		time: seconds % 1,
		loop: true,
		scale: 1,
		animationLod: THROTTLED
	}));
}

test("a throttled crowd's held poses, its forced evaluations and its pose age are counted", () => {
	const owner = createCharacters();
	owner.model( "body", BODY, [] );
	const gpu = geometryFake( {} );
	try {
		let seconds = 0;
		for ( let frame = 0; frame < FRAMES; frame++ ) {
			seconds = frame / DISPLAY_HZ;
			owner.actors( [ walker( seconds ) ] );
			owner.prepare( gpu, IMAGES, 257, VIEW, false, seconds );
		}
		const steady = owner.stats().poseWork;
		assert.ok( steady );
		// One evaluation per two native frames; the first, by a cold
		// evaluator, is forced.
		assert.equal( steady.mandatory, 1 );
		assert.ok( steady.mandatoryMs >= 0 );
		assert.ok( Math.abs( FRAMES - steady.held - THROTTLED_HZ ) <= 1, `held ${steady.held}` );
		assert.equal( steady.deferred, 0, "no frame budget, nothing deferred" );
		// A held pose is at most one throttled interval old.
		assert.ok( steady.ageMaxMs < 2 * NATIVE_FRAME_MS, `age ${steady.ageMaxMs}` );
		assert.equal( steady.ageMeanMs, steady.ageMaxMs, "one owned pose" );
		// A new clip forces an evaluation on the next frame, gate or not.
		seconds += 1 / DISPLAY_HZ;
		owner.actors( [ walker( seconds, "run" ) ] );
		owner.prepare( gpu, IMAGES, 257, VIEW, false, seconds );
		const changed = owner.stats().poseWork;
		assert.equal( changed.mandatory, 2 );
		assert.equal( changed.ageMaxMs, 0, "just evaluated" );
		assert.ok( changed.held >= steady.held, "the counters only grow" );
	} finally {
		owner.dispose( gpu, null );
	}
});

test("a benchmark window's pose work is the counters' growth and the age as it ended", () => {
	const before = { held: 10, cadence: 4, deferred: 2, mandatory: 3, mandatoryMs: 1.5, ageMaxMs: 9, ageMeanMs: 4 };
	const after = { held: 40, cadence: 9, deferred: 2, mandatory: 5, mandatoryMs: 2, ageMaxMs: 30, ageMeanMs: 12 };
	assert.deepEqual( poseWorkWindow( before, after ), {
		held: 30,
		cadence: 5,
		deferred: 0,
		mandatory: 2,
		mandatoryMs: .5,
		ageMaxMs: 30,
		ageMeanMs: 12
	} );
	assert.equal( poseWorkWindow( null, after ), null, "a renderer without counters reports none" );
});
