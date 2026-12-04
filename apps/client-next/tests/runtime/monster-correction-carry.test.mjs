/*
===========================================================================

monster-correction-carry.test.mjs - a corrected, killed monster never snaps

#5310: a monster drawn on its predicted path while the selection ring
follows the server pose; when the server's stop correction lands (and on
the death that follows) the model used to seat on the server pose in one
frame - a 25-unit jump in this harness - because the corrected monster
left the sample map and its sampled track, drawn pose included, was
dropped. The drawn pose now carries into the settled row and drains at
the sampled correction's own bound (walk speed times the 1.5 recovery
factor). The pinned stationary-death seat is settled-pose.test.mjs's
contract and is not repeated here.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { createEntityMotion } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/entities/motion/motion.ts"
);
const { createPosePresentation } = await import(
	"../../src/engine/runtime/characters/pose-presentation.ts"
);
const { createPresentationSamples } = await import(
	"../../src/engine/runtime/characters/presentation-samples.ts"
);

const START = { regionId: 0x0101, x: 100, y: 0, z: 100, angle: 0 };
// The monster's authored speeds (fixture entity below).
const RUN_SPEED = 50;
// pose-presentation's own correction envelope for a walking recovery.
const RECOVERY_FACTOR = 1.5;
// One 60 Hz frame: the largest step a bounded presenter may take.
const FRAME_SECONDS = .016, STEP_EPSILON = .01;

const ENTITY = {
	...START,
	gid: 9,
	refObjId: 1909,
	kind: "monster",
	name: "Tiger",
	heading: 0,
	movementMode: 3,
	walkSpeed: 20,
	runSpeed: RUN_SPEED,
	spawnDestination: { ...START, x: 190 }
};

test("a stop correction and the death after it move the model no faster than a bounded recovery", () => {
	const motion = createEntityMotion( undefined, ( _from, to ) => to );
	const presentation = createPosePresentation();
	motion.spawn( ENTITY, 0 );
	presentation.origin( 0 );
	const gaitStep = RUN_SPEED * FRAME_SECONDS + STEP_EPSILON;
	const recoveryStep = RUN_SPEED * RECOVERY_FACTOR * FRAME_SECONDS + STEP_EPSILON;
	const draw = ( state, at, dead = false ) => {
		const entity = { ...ENTITY, ...state, kind: "monster" };
		const { samples, logicalPose } = createPresentationSamples( [ entity ], null );
		presentation.samples( samples );
		return presentation.pose( ENTITY.gid, logicalPose( entity ), at / 1000, dead );
	};

	// Walk the leg: no frame may outrun the gait.
	let state = defined( motion.step( 0 )[0] ), previous = draw( state, 0 );
	for ( let now = 16; now <= 992; now += 16 ) {
		state = defined( motion.step( now )[0] );
		const shown = draw( state, now );
		assert.ok( Math.abs( shown.x - previous.x ) <= gaitStep, `walk frame ${now}` );
		previous = shown;
	}
	assert.ok( previous.x > START.x + 40, "the walk left the spawn before the stop" );

	// The server stops the monster 25 units behind where motion walked it:
	// the correction frame itself must not move the drawn model at all.
	state = motion.correct( { ...ENTITY, ...state, kind: "monster" }, { ...START, x: state.x - 25 } );
	let shown = draw( state, 1008 );
	assert.ok( Math.abs( shown.x - previous.x ) <= gaitStep, "correction frame" );
	previous = shown;

	// Death on the next frame: the corpse starts where the body was drawn
	// and settles at the recovery bound, never in one frame.
	state = motion.stopForDeath( { ...ENTITY, ...state, kind: "monster" }, 1024 );
	shown = draw( state, 1024, true );
	assert.ok( Math.abs( shown.x - previous.x ) <= recoveryStep, "death frame" );
	previous = shown;
	for ( let now = 1040; now <= 1520; now += 16 ) {
		shown = draw( state, now, true );
		assert.ok( Math.abs( shown.x - previous.x ) <= recoveryStep, `settle frame ${now}` );
		previous = shown;
	}
	// Settled: model and ring (the server pose) agree.
	assert.ok( Math.abs( shown.x - state.x ) <= STEP_EPSILON, "settled on the server pose" );
});
