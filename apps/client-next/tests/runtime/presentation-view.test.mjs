/*
===========================================================================

presentation-view.test.mjs - tests for presentation-view.ts

The off-view tiers (owner 2026-12-08): a body the last main frame's view
missed, widened by the turn margin, listens within native's 300-unit
voice range and sleeps beyond it; anything unknown stays awake. A
sleeper's casts and auras leave the frame's gameplay unless they reach
someone awake. A rider is where its vehicle is, and a waking character's
auras do not start again (BR-261225-1930-FBE8).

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
/** @type {any} */
const CAMERA = { eye: [ 0, 20, 0 ], target: [ 0, 20, 100 ], fov: 0.9, near: 1, far: 5000 };
const BODY_RADIUS = 12;
// The gid the last frame did not cull.
const UNCULLED = 99;

/*
================
lastFrame

A presentation view with one frustum and a radius for every gid but
UNCULLED.
================
*/
function lastFrame() {
	return {
		origin: REGION,
		frusta: [ prepareViewFrustum( viewProjection( CAMERA, 16 / 9 ) ) ],
		radius: gid => gid === UNCULLED ? undefined : BODY_RADIUS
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
classified

A gate that sorted entities with view, keeping gids 1 and 2 awake.
================
*/
/** @param {any[]} entities @param {any} [view] */
function classified( entities, view = lastFrame() ) {
	const gate = createPresentationView();
	gate.classify(
		{ view, camera: { regionId: REGION, x: 0, y: 20, z: 0 }, keepAwake: [ 1, 2, undefined ] },
		entities
	);
	return gate;
}

test("behind the camera a body listens within hearing and sleeps beyond it; in front it is awake", () => {
	const gate = classified( [
		monster( 10, 0, -400 ),
		monster( 11, 0, 400 ),
		monster( 12, 110, 100 ),
		monster( 14, 0, -200 )
	] );
	assert.equal( gate.tier( 10 ), "asleep" );
	assert.equal( gate.tier( 11 ), "awake" );
	// Just outside the side plane at 100 units: inside the turn margin.
	assert.equal( gate.tier( 12 ), "awake" );
	assert.equal( gate.tier( 14 ), "listening" );
	assert.equal( gate.unseen( 14 ), true );
	assert.equal( gate.asleep( 14 ), false );
});

test("kept-awake gids, an unculled body and a non-body never leave the view", () => {
	const gate = classified( [
		{ ...monster( 1, 0, -400 ), kind: "player" },
		monster( 2, 0, -400 ),
		monster( UNCULLED, 0, -400 ),
		{ ...monster( 13, 0, -400 ), kind: "item" }
	] );
	for ( const gid of [ 1, 2, UNCULLED, 13 ] ) assert.equal( gate.tier( gid ), "awake", String( gid ) );
});

test("without a last frame view every body stays awake and every list is kept as is", () => {
	const rows = [ monster( 10, 0, -400 ) ];
	for ( const view of [ null, { ...lastFrame(), frusta: [] } ] ) {
		const gate = classified( rows, view );
		assert.equal( gate.tier( 10 ), "awake" );
		assert.equal( gate.seen( rows ), rows );
	}
});

test("a sleeper's cast and aura leave the gameplay unless the cast reaches someone awake", () => {
	const gate = classified( [ monster( 10, 0, -400 ), monster( 15, 0, -450 ), monster( 11, 0, 400 ) ] );
	const cast = ( token, caster, target, results = [] ) => ({ token, caster, target, results });
	const gameplay = {
		casts: [ cast( 1, 10, 15 ), cast( 2, 10, 11 ), cast( 3, 15, 10, [ { target: 11 } ] ) ],
		attachedEffects: [ { gid: 10, token: 7 }, { gid: 11, token: 8 } ]
	};
	const woken = /** @type {any} */ (gate.wokenGameplay( /** @type {any} */ (gameplay) ));
	assert.deepEqual( woken.casts.map( row => row.token ), [ 2, 3 ] );
	assert.deepEqual( woken.attachedEffects.map( row => row.token ), [ 8 ] );
	assert.deepEqual( gate.heard( [ monster( 10, 0, -400 ), monster( 11, 0, 400 ) ] ).map( row => row.gid ), [ 11 ] );
});

test("a frame with nobody asleep hands its gameplay on untouched", () => {
	const gate = classified( [ monster( 11, 0, 400 ) ] );
	const gameplay = { casts: [ { token: 1, caster: 11, target: 11 } ] };
	assert.equal( gate.wokenGameplay( /** @type {any} */ (gameplay) ), gameplay );
});

test("a rider is off view only where its vehicle is, not where it mounted", () => {
	const mountedBehind = { ...monster( 20, 0, -400 ), kind: "player", mountedOn: 21 };
	const ahead = classified( [ mountedBehind, { ...monster( 21, 0, 400 ), kind: "cos" } ] );
	assert.equal( ahead.tier( 20 ), "awake" );
	const mountedAhead = { ...monster( 22, 0, 400 ), kind: "player", mountedOn: 23 };
	const behind = classified( [ mountedAhead, { ...monster( 23, 0, -400 ), kind: "cos" } ] );
	assert.equal( behind.tier( 22 ), "asleep" );
	// Its vehicle has not arrived yet: its own row places it.
	assert.equal( classified( [ mountedBehind ] ).tier( 20 ), "asleep" );
});

test("an aura that was on while its owner slept comes back without its start", () => {
	const gate = createPresentationView();
	const look = z =>
		gate.classify( {
			view: lastFrame(),
			camera: { regionId: REGION, x: 0, y: 20, z: 0 },
			keepAwake: []
		}, /** @type {any} */ ([ monster( 10, 0, z ) ]) );
	const woken = ( ...rows ) =>
		/** @type {any} */ (gate.wokenGameplay( /** @type {any} */ ({ casts: [], attachedEffects: rows }) ))
			.attachedEffects;
	const aura = { gid: 10, token: 7, skill: 5, receivedAtMs: 100 }, oneShot = { gid: 10, token: 0, skill: 6 };
	look( 400 );
	assert.equal( woken( aura )[0].restored, undefined );
	look( -400 );
	assert.deepEqual( woken( aura, oneShot ), [] );
	look( 400 );
	const back = woken( aura )[0];
	assert.deepEqual( back, { ...aura, restored: true } );
	assert.equal( woken( aura )[0], back, "the same row every frame" );
	assert.equal( woken( aura ), woken( aura ), "the same list while its rows are the same" );
	assert.deepEqual( woken( { ...aura } )[0], back, "a republished copy is the same effect" );
	// One that begins in view starts as ever, and an ended one is forgotten.
	const fresh = { gid: 10, token: 8, skill: 5, receivedAtMs: 900 };
	assert.equal( woken( fresh )[0], fresh );
	const reused = { ...aura };
	assert.equal( woken( reused )[0], reused );
});
