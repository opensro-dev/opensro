/*
===========================================================================

own-walk-correction.test.mjs - the OFF path glides a stop, snaps a relocation

#5310 with the Instant own movement setting off: the drawn body comes
from the own-walk interpolation, which restarts its buffer when the
worker's relocation generation moves. A mid-walk server stop (0xB2F5)
used to bump that generation even when the corridor verdict said no
glide, restarting the buffer and snapping the whole lead in one frame.
Corrections no longer move the generation, so the stop is given back at
walking speed; a genuine relocation still restarts and snaps.
Loads the shipped modules through the shared native loader.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { createOwnWalkPresenter } = await import(
	"../../src/engine/runtime/characters/own-walk-interpolation.ts"
);

const GID = 7, REGION = 24998, SPEED = 100;
const FRAME_MS = 16, PUBLISH_MS = 32;
// The leg's start pose; the walk runs east at SPEED for three seconds.
const P0 = { regionId: REGION, x: 800, y: 60, z: 900, angle: 0 };
const LEG_MS = 3000;
// The server stops the walk this far behind the predicted pose.
const STOP_BACK = 20;
// The correction lands this far into the leg (16 ms frame grid).
const CORRECT_AT_MS = 1600;
// One frame of walking at drawn-step.ts's 1.04 drawn-speed margin, plus
// slack for the publication grid.
const STEP_BUDGET = SPEED * FRAME_MS / 1000 * 1.04 + .05;

/*
================
legPose

The worker's pose on the leg at a publication tick.
================
*/
function legPose( atMs ) {
	return { ...P0, x: P0.x + Math.min( atMs, LEG_MS ) * SPEED / 1000 };
}

/*
================
walkFrames

Frames from zero to CORRECT_AT_MS on the leg, then the stop: frames to
endMs assert no frame outruns the walk and the body ends at the stop.
================
*/
function walkFrames( relocation, snapped ) {
	const presenter = createOwnWalkPresenter( ( _from, to ) => to );
	const leg = { from: P0, to: { ...P0, x: P0.x + SPEED * LEG_MS / 1000 }, durationMs: LEG_MS };
	let previous, worst = 0, worstAt = 0, firstAfter = 0;
	for ( let atMs = 0; atMs <= CORRECT_AT_MS + 1600; atMs += FRAME_MS ) {
		// Publications are tick-quantized: the target is the worker's pose
		// at the publication tick, never a mid-tick frame pose.
		const tick = Math.floor( atMs / PUBLISH_MS ) * PUBLISH_MS;
		const corrected = atMs >= CORRECT_AT_MS;
		const target = corrected ?
			{ ...legPose( CORRECT_AT_MS ), x: legPose( CORRECT_AT_MS ).x - STOP_BACK } :
			legPose( tick );
		/** @type {import("../../src/engine/contracts/pose-presentation.ts").SampleInput} */
		const input = corrected ?
			{
				atMs: tick,
				revision: 3,
				moving: false,
				ownLeg: true,
				transition: { relocation: relocation + (snapped ? 1 : 0), reason: "correction", eligible: false }
			} :
			{
				atMs: tick,
				revision: 2,
				moving: true,
				ownLeg: true,
				transition: { relocation, reason: "input", eligible: true },
				...leg
			};
		const drawn = presenter.pose( GID, input, target, { now: atMs / 1000, originMs: 0 } );
		if ( previous && Math.abs( drawn.x - previous.x ) > worst ) {
			worst = Math.abs( drawn.x - previous.x );
			worstAt = atMs;
		}
		if ( corrected && !firstAfter && previous ) firstAfter = Math.abs( drawn.x - previous.x );
		previous = drawn;
	}
	return { worst, worstAt, firstAfter, end: defined( previous ) };
}

test("a mid-walk stop with an unchanged relocation glides at walking speed", () => {
	const { worst, worstAt, end } = walkFrames( 4, false );
	assert.ok( worst <= STEP_BUDGET, `worst frame ${worst} at ${worstAt} ms` );
	assert.ok( Math.abs( end.x - (legPose( CORRECT_AT_MS ).x - STOP_BACK) ) <= .5, "ends at the stop" );
});

test("a moved relocation still restarts the buffer in one frame", () => {
	const { firstAfter } = walkFrames( 4, true );
	assert.ok( firstAfter > STOP_BACK / 2, `restart step ${firstAfter}` );
});
