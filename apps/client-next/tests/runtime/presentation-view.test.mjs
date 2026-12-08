/*
===========================================================================

presentation-view.test.mjs - tests for presentation-view.ts

The off-view sleep (owner 2026-12-08): a body the last main frame's view
missed, widened by the turn margin, sleeps; anything unknown stays awake.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { createPresentationView } = await import( "../../src/engine/runtime/characters/presentation-view.ts" );
const { prepareViewFrustum, viewProjection } = await import( "../../src/engine/foundation/rendering/world-math.ts" );

// One region, so region-relative coordinates are the entity's own.
const REGION = 24744;
// A camera at the origin looking down +z.
const CAMERA = { eye: [ 0, 20, 0 ], target: [ 0, 20, 100 ], fov: 0.9, near: 1, far: 5000 };
const BODY_RADIUS = 12;

/*
================
lastFrame

A presentation view with one frustum and a radius for every gid but 99.
================
*/
function lastFrame() {
	return {
		origin: REGION,
		frusta: [ prepareViewFrustum( viewProjection( CAMERA, 16 / 9 ) ) ],
		radius: gid => gid === 99 ? undefined : BODY_RADIUS
	};
}

/*
================
monster
================
*/
function monster( gid, x, z ) {
	return { gid, kind: "monster", regionId: REGION, x, y: 0, z };
}

/*
================
begun
================
*/
function begun( view = lastFrame() ) {
	const gate = createPresentationView();
	gate.begin( view, { regionId: REGION, x: 0, y: 20, z: 0 }, 1, 2 );
	return gate;
}

test("a body behind the camera sleeps; one in front, or at the edge's margin, stays awake", () => {
	const gate = begun();
	assert.equal( gate.asleep( monster( 10, 0, -400 ) ), true );
	assert.equal( gate.asleep( monster( 11, 0, 400 ) ), false );
	// Just outside the side plane at 100 units: inside the turn margin.
	assert.equal( gate.asleep( monster( 12, 110, 100 ) ), false );
});

test("the local player, its mount, an unculled body and a non-body never sleep", () => {
	const gate = begun();
	assert.equal( gate.asleep( { ...monster( 1, 0, -400 ), kind: "player" } ), false );
	assert.equal( gate.asleep( { ...monster( 2, 0, -400 ), kind: "cos" } ), false );
	assert.equal( gate.asleep( monster( 99, 0, -400 ) ), false );
	assert.equal( gate.asleep( { ...monster( 13, 0, -400 ), kind: "item" } ), false );
});

test("without a last frame view every body stays awake", () => {
	assert.equal( begun( null ).asleep( monster( 10, 0, -400 ) ), false );
	assert.equal( begun( { ...lastFrame(), frusta: [] } ).asleep( monster( 10, 0, -400 ) ), false );
});
