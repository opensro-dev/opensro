/*
===========================================================================

movement-correction-glide.test.mjs - a server stop is a glide verdict

#5310: a mid-walk 0xB2F5 stop whose corridor chord cannot be clipped
clean (walled nav swapped in under the walk, as broken terrain does in
production) must still read as a correction with eligible: false, but it
must not bump the relocation generation: relocation is the presenters'
snap order, so bumping it turned the stop into an instant snap of the
whole predicted lead. Worker-chosen discontinuities (a spawn) keep the
bump. Loads the shipped modules through the shared native loader.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { product } from "../helpers/navigation-fixture.mjs";
const { createMovement } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/movement/movement.ts"
);

// Region 257 of the navigation fixture: a flat 192x192 test surface.
const START = { regionId: 257, x: 10, y: 10, z: 50, angle: 0 };
// Walk speed of the probe walk (fixture run speed).
const RUN_SPEED = 50;

/*
================
walkingMovement

A movement owner mid-leg: seeded at START, walking east at RUN_SPEED for
thirty 16 ms steps, so the lead is genuinely unsettled when the stop lands.
================
*/
function walkingMovement() {
	const movement = createMovement( () => {} );
	const navigation = product();
	navigation.objects = [];
	movement.seed( START );
	movement.navigation( 257, navigation );
	movement.speeds( 20, RUN_SPEED, 0 );
	movement.request( { ...START, x: 90 }, 0 );
	for ( let now = 16; now <= 480; now += 16 ) movement.step( now );
	return movement;
}

test("a stop across unclippable ground keeps the correction verdict without relocating", () => {
	const movement = walkingMovement();
	const walked = defined( movement.state().pose );
	const relocationBefore = movement.state().movementTransition?.relocation;
	// The report's failing arm: the ground under the lead no longer clips
	// the corridor chord clean (here, walled nav swapped in mid-walk).
	const walled = product( 257, true );
	walled.objects = [];
	movement.navigation( 257, walled );
	movement.correct( { ...START, x: Math.round( walked.x ) - 20, y: 10 }, 480 );
	const transition = defined( movement.state().movementTransition );
	assert.equal( transition.reason, "correction" );
	assert.equal( transition.eligible, false );
	assert.equal( transition.relocation, relocationBefore );
});

test("a stop on open ground glides and also leaves relocation alone", () => {
	const movement = walkingMovement();
	const walked = defined( movement.state().pose );
	const relocationBefore = movement.state().movementTransition?.relocation;
	movement.correct( { ...START, x: Math.round( walked.x ) - 20, y: 10 }, 480 );
	const transition = defined( movement.state().movementTransition );
	assert.equal( transition.reason, "correction" );
	assert.equal( transition.eligible, true );
	assert.equal( transition.relocation, relocationBefore );
});

test("a correction into another coordinate frame still relocates", () => {
	const movement = walkingMovement();
	const relocationBefore = defined( movement.state().movementTransition ).relocation;
	// No corridor crosses the outdoor/dungeon plane, so no glide exists.
	movement.correct( { ...START, regionId: 0x8001 }, 480 );
	const transition = defined( movement.state().movementTransition );
	assert.equal( transition.eligible, false );
	assert.ok( transition.relocation > relocationBefore );
	// The click in the old plane cannot resume on this dungeon floor.
	assert.equal( defined( movement.state().pose ).regionId, 0x8001 );
	movement.step( 512 );
	assert.equal( defined( movement.state().pose ).x, START.x );
});

test("a worker-chosen discontinuity still relocates", () => {
	const movement = walkingMovement();
	const relocationBefore = defined( movement.state().movementTransition ).relocation;
	movement.correct( { ...START, x: 30, y: 10 }, 480 );
	assert.equal( movement.state().movementTransition?.relocation, relocationBefore );
	movement.seed( START );
	assert.ok( defined( movement.state().movementTransition ).relocation > relocationBefore );
});
