/*
===========================================================================

montage-lines.test.mjs - a played layer keeps one line per section

createMontageLines (actor-clock.ts) plays a layer as Unreal plays a
montage: one instance per installation, advanced in place. Its line must
stay the same object while the play's section holds, so the pose keeps
its revision and the slot stays clean (#6049 S4), and its sections must
join without a jump in time or weight. The dispatch's shared cursor
follows its producer's line within the native millisecond, and a cursor
that leaves it is given a line through the cursor (lineFollows,
anchoredLine).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createMontageLines, playedLayer, lineSampleTime, lineWeight, lineFollows, anchoredLine, LINE_TOLERANCE } =
	await import( sourceFileUrl( "src/engine/foundation/animation/actor-clock.ts" ).href );

// A 1 s event played from 10 s: in over .2 s, out over .2 s at its end.
const PLAY = { started: 10, hold: 0, rate: 1, end: 1, blendIn: .2, outAt: 11, blendOut: .2 };
const EPSILON = 1e-9;

/*
================
installation

A fresh installation identity, as animationActivation gives one.
================
*/
function installation() {
	return {};
}

test("a play's line is one object while its section holds", () => {
	const line = createMontageLines(), id = installation();
	const entry = line( id, PLAY, 10.05 );
	assert.equal( line( id, PLAY, 10.15 ), entry, "blend-in keeps its line" );
	const held = line( id, PLAY, 10.5 );
	assert.notEqual( held, entry, "the hold is a new section" );
	assert.equal( line( id, PLAY, 10.9 ), held, "the hold keeps its line" );
	assert.notEqual( line( id, { ...PLAY, started: 12, outAt: 13 }, 12.5 ), held, "a replayed instance is new" );
});

test("sections join without a jump in time or weight", () => {
	const line = createMontageLines(), id = installation();
	for ( const boundary of [ PLAY.started + PLAY.blendIn, PLAY.outAt ] ) {
		const before = line( id, PLAY, boundary - 1e-7 ), after = line( id, PLAY, boundary );
		assert.ok( Math.abs( lineSampleTime( before, boundary ) - lineSampleTime( after, boundary ) ) < EPSILON );
		assert.ok( Math.abs( lineWeight( before, boundary ) - lineWeight( after, boundary ) ) < EPSILON );
	}
	const out = line( id, PLAY, 11.1 );
	assert.ok( Math.abs( lineWeight( out, 11.1 ) - .5 ) < EPSILON, "half way out" );
	assert.equal( lineSampleTime( out, 11.1 ), 1, "the time clamps at its end" );
});

test("a play stopped inside its blend-in fades from the weight it reached", () => {
	const line = createMontageLines(), id = installation();
	const stopped = { ...PLAY, outAt: 10.1 };
	const out = line( id, stopped, 10.1 );
	assert.ok( Math.abs( lineWeight( out, 10.1 ) - .5 ) < EPSILON );
	assert.ok( Math.abs( lineWeight( out, 10.2 ) - .25 ) < EPSILON, "the whole blend-out, from where it stood" );
	assert.ok( Math.abs( lineWeight( out, 10.3 ) ) < EPSILON, "gone after its blend-out" );
});

test("a hold keeps the time at zero, and a play without blend-in is held from its start", () => {
	const line = createMontageLines();
	const held = { ...PLAY, hold: .2, blendIn: 0, end: 2, outAt: 12.2 };
	const early = line( installation(), held, 9.99 );
	assert.ok( Number.isFinite( early.weightRate ), "no entry section to divide by" );
	assert.equal( lineWeight( early, 9.99 ), 1 );
	const later = line( installation(), held, 10.1 );
	assert.equal( lineSampleTime( later, 10.1 ), 0, "still inside the hold" );
	assert.ok( Math.abs( lineSampleTime( later, 10.7 ) - .5 ) < EPSILON );
	const layer = playedLayer( { clip: "c", loop: false, lane: "event", activation: {} }, later, 10.7 );
	assert.equal( layer.clock, later );
	assert.equal( layer.time, lineSampleTime( later, 10.7 ) );
});

test("a cursor on its line within a millisecond follows it; one that left gets a line through it", () => {
	const source = { at: 10, time: 0, rate: 1, weight: 1, weightRate: 0, end: 1e9 };
	assert.ok( lineFollows( source, .5 - LINE_TOLERANCE + 1e-6, 1, 10.5 ) );
	assert.ok( !lineFollows( source, .5 - .002, 1, 10.5 ) );
	const wrapped = anchoredLine( source, .01, 11.01 );
	assert.ok( lineFollows( wrapped, .01, 1, 11.01 ) );
	assert.ok( lineFollows( wrapped, .11, 1, 11.11 ), "the moved line keeps its rate" );
});
