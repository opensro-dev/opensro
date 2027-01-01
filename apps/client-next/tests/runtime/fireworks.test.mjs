/*
===========================================================================

fireworks.test.mjs - a firework show from its frame to its night

Port-only, custom (SRO_FIREWORKS). The frame the server freezes in
fireworks_test.go, the show a seed makes, which show a player is at and
the night it brings.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const ENGINE = "../../src/engine/";
const { createFireworks, OP_FIREWORK_SHOW } = await import(
	ENGINE + "runtime/simulation/worker/session/world/gameplay/fireworks/fireworks.ts"
);
const { createRuntimeFireworks } = await import( ENGINE + "runtime/runtime-fireworks.ts" );
const { fireworkKinds, kindNamed } = await import( ENGINE + "foundation/fireworks/kinds.ts" );
const { BATTERIES, buildShow, burstHeight, SHOW_SECONDS } = await import( ENGINE + "foundation/fireworks/show.ts" );
const { FIREWORK_SHOW_MS, showNearness, showNight } = await import( ENGINE + "foundation/fireworks/scene.ts" );
const { createShellFrames, createStarTable } = await import( ENGINE + "foundation/fireworks/shells.ts" );

// The Go side's frozen frame: id 1, seed 0x01020304, region 25000, 1 2 -3,
// 2500 ms old, lit by "Ann".
const FRAME = "0100000004030201a8610000803f00000040000040c0c4090000" + "03416e6e";
const REGION = 25000;
const NOW = 100_000;
const KIND_COUNT = 50;
const SEEDS = [ 1, 7, 2027, 0xFFFFFFFF ];
// Shows a player sees at noon and at the game's own midnight.

/*
================
payload
================
*/
function payload( hex = FRAME ) {
	return Uint8Array.from( Buffer.from( hex, "hex" ) );
}

/*
================
show
================
*/
function show( values = {} ) {
	return { id: 1, seed: 7, regionId: REGION, x: 900, y: 0, z: 900, startMs: NOW, starter: "Ann", ...values };
}

/*
================
player
================
*/
function player( fireworks, values = {} ) {
	return { pose: { regionId: REGION, x: 900, y: 0, z: 900, ...values }, fireworks };
}

test("the frozen frame is read field by field", () => {
	const fireworks = createFireworks();
	assert.equal( fireworks.receive( { opcode: OP_FIREWORK_SHOW, payload: payload() }, NOW ), true );
	assert.deepEqual( fireworks.all(), [ {
		id: 1,
		seed: 0x01020304,
		regionId: REGION,
		x: 1,
		y: 2,
		z: -3,
		startMs: NOW - 2500,
		starter: "Ann"
	} ] );
	assert.equal( fireworks.receive( { opcode: OP_FIREWORK_SHOW + 1, payload: payload() }, NOW ), false );
});

test("a short, a long and a placeless frame are refused", () => {
	const fireworks = createFireworks();
	const read = hex => () => fireworks.receive( { opcode: OP_FIREWORK_SHOW, payload: payload( hex ) }, NOW );
	assert.throws( read( FRAME.slice( 0, -2 ) ), /length/ );
	assert.throws( read( FRAME + "00" ), /length/ );
	assert.throws( read( FRAME.slice( 0, 40 ) ), /length/ );
	assert.throws( read( FRAME.replace( "0000803f", "0000807f" ) ), /place/ );
	assert.deepEqual( fireworks.all(), [] );
});

test("a show heard again keeps its start, and a burnt-out one is dropped", () => {
	const fireworks = createFireworks(), frame = { opcode: OP_FIREWORK_SHOW, payload: payload() };
	fireworks.receive( frame, NOW );
	fireworks.receive( frame, NOW + 700 );
	assert.equal( fireworks.all().length, 1 );
	assert.equal( fireworks.all()[0].startMs, NOW - 2500 );
	fireworks.receive( { ...frame, payload: payload( FRAME.replace( /^01/, "02" ) ) }, NOW + FIREWORK_SHOW_MS );
	assert.deepEqual( fireworks.all().map( row => row.id ), [ 2 ] );
	fireworks.clear();
	assert.deepEqual( fireworks.all(), [] );
});

test("only a player near a fresh show is told who lit it", () => {
	const fireworks = createFireworks();
	const fresh = payload( FRAME.replace( "c4090000", "00000000" ) );
	fireworks.receive( { opcode: OP_FIREWORK_SHOW, payload: fresh }, NOW );
	const near = { regionId: REGION, x: 1, y: 2, z: -3 };
	assert.match( fireworks.notice( near, NOW ).text, /^Ann has started a firework show/ );
	assert.equal( fireworks.notice( { ...near, regionId: REGION + 4 }, NOW ), null );
	assert.equal( fireworks.notice( near, NOW + 5000 ), null );
	assert.equal( fireworks.notice( null, NOW ), null );
});

test("there are fifty kinds, each named once, and a show fires every one", () => {
	const kinds = fireworkKinds(), names = kinds.map( row => row.name );
	assert.equal( kinds.length, KIND_COUNT );
	assert.equal( new Set( names ).size, KIND_COUNT );
	const fired = new Set( buildShow( 7, 0 ).map( shot => shot.kind ) );
	assert.deepEqual( names.filter( name => !fired.has( kindNamed( kinds, name ) ) ), [] );
	assert.throws( () => kindNamed( kinds, "Squib" ), /Squib/ );
});

test("a seed always makes the same show, inside its five minutes and its view", () => {
	const kinds = fireworkKinds();
	for ( const seed of SEEDS ) {
		const shots = buildShow( seed, 0 );
		assert.deepEqual( buildShow( seed, 0 ), shots );
		assert.equal( shots.length % BATTERIES, 0 );
		const wrong = shots.filter( shot =>
			shot.at < 0 || shot.at > SHOW_SECONDS || !Number.isFinite( shot.angle ) ||
			shot.height > (kinds[shot.kind].ground ? 0 : burstHeight( shot.distance, kinds[shot.kind].size )) + 1e-9
		);
		assert.deepEqual( wrong, [], "seed " + seed );
		assert.ok( shots.every( ( shot, i ) => !i || shot.at >= shots[i - 1].at ) );
	}
	assert.notDeepEqual( buildShow( 1, 0 ), buildShow( 2, 0 ) );
});

test("every frame of a show is finite and every star of the table is", () => {
	const table = createStarTable().step( Infinity ), frames = createShellFrames( table, buildShow( 7, 0 ) );
	assert.ok( table.stars.every( Number.isFinite ) );
	const scene = { middle: [ 0, 0, 0 ], density: 1, visible: () => true };
	let lit = 0;
	for ( let second = 0; second <= SHOW_SECONDS; second += 1.5 ) {
		const frame = frames.frame( second, scene );
		assert.ok( frame.shells.every( Number.isFinite ) && frame.lights.every( Number.isFinite ), "at " + second );
		lit += Number( frame.rows.some( row => row.stars > 0 ) );
	}
	// Two seconds in three at the least have something in the sky.
	assert.ok( lit > SHOW_SECONDS / 1.5 * 0.66, String( lit ) );
	assert.equal( frames.frame( SHOW_SECONDS + 60, scene ).rows.length, 0 );
});

test("night falls near a show, holds while it burns and ends with it", () => {
	const seconds = FIREWORK_SHOW_MS / 1000, near = showNearness( 0 );
	assert.equal( near, 1 );
	assert.equal( showNearness( 1e6 ), 0 );
	assert.equal( showNight( 0, near ), 0 );
	for ( const at of [ 5, 60, 150, 299 ] ) assert.equal( showNight( at, near ), 1, "at " + at );
	assert.ok( showNight( seconds, near ) < 1e-6 );
	assert.equal( showNight( 60, 0 ), 0 );
});

test("the year stands before the player, whichever way they looked when the show began", () => {
	const year = kindNamed( fireworkKinds(), "2027" ), shows = createRuntimeFireworks();
	for ( const [id, yaw] of [ -3, 0, 0.8, 9.4 ].entries() ) {
		const lit = player( [ show( { id } ) ] ), first = shows.shown( lit, NOW + 10, yaw );
		assert.equal(
			shows.shown( lit, NOW + 9000, yaw + 1 ).facing,
			first.facing,
			"a turning head moves nothing"
		);
		// The camera stands along its yaw and looks back at the player.
		const forward = Math.atan2( -Math.sin( yaw ), -Math.cos( yaw ) );
		const years = buildShow( 7, first.facing ).filter( shot => shot.kind === year );
		assert.ok( Math.max( ...years.map( shot => Math.cos( shot.angle - forward ) ) ) > 0.99, "yaw " + yaw );
	}
});

test("a player is at the nearest burning show, and at none when it is off, over or below ground", () => {
	const shows = createRuntimeFireworks(), far = show( { id: 2, x: 1500 } ), close = show( { id: 1 } );
	assert.equal( shows.shown( player( [ far, close ] ), NOW + 10_000 ).show.id, 1 );
	assert.equal( shows.shown( player( [ far, close ] ), NOW + 10_000 ).seconds, 7 );
	assert.equal( shows.shown( player( [ close ] ), NOW + FIREWORK_SHOW_MS ), null );
	assert.equal( shows.shown( player( [ close ] ), NOW - 1 ), null );
	assert.equal( shows.shown( player( [ close ], { regionId: 0x8001 } ), NOW + 10_000 ), null );
	assert.equal( shows.shown( player( [] ), NOW ), null );
	assert.equal( shows.shown( null, NOW ), null );
	shows.enable( false );
	assert.equal( shows.shown( player( [ close ] ), NOW + 10_000 ), null );
});
