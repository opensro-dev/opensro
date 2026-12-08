/*
===========================================================================

presentation-view.test.mjs - tests for presentation-view.ts

The off-view tiers (owner 2026-12-08): a body the last main frame's view
missed, widened by the turn margin, listens within native's 300-unit
voice range and sleeps beyond it; anything unknown stays awake.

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

test("a body behind the camera within hearing listens; beyond it, it sleeps", () => {
	const gate = begun();
	assert.equal( gate.tier( monster( 14, 0, -200 ) ), "listening" );
	assert.equal( gate.tier( monster( 10, 0, -400 ) ), "asleep" );
});

test("a body far behind the camera sleeps; one in front, or at the edge's margin, stays awake", () => {
	const gate = begun();
	assert.equal( gate.tier( monster( 10, 0, -400 ) ), "asleep" );
	assert.equal( gate.tier( monster( 11, 0, 400 ) ), "awake" );
	// Just outside the side plane at 100 units: inside the turn margin.
	assert.equal( gate.tier( monster( 12, 110, 100 ) ), "awake" );
});

test("the local player, its mount, an unculled body and a non-body never sleep", () => {
	const gate = begun();
	assert.equal( gate.tier( { ...monster( 1, 0, -400 ), kind: "player" } ), "awake" );
	assert.equal( gate.tier( { ...monster( 2, 0, -400 ), kind: "cos" } ), "awake" );
	assert.equal( gate.tier( monster( 99, 0, -400 ) ), "awake" );
	assert.equal( gate.tier( { ...monster( 13, 0, -400 ), kind: "item" } ), "awake" );
});

test("without a last frame view every body stays awake", () => {
	assert.equal( begun( null ).tier( monster( 10, 0, -400 ) ), "awake" );
	assert.equal( begun( { ...lastFrame(), frusta: [] } ).tier( monster( 10, 0, -400 ) ), "awake" );
});
