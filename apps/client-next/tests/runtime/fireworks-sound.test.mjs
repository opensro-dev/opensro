/*
===========================================================================

fireworks-sound.test.mjs - what a firework show sounds like

Port-only, custom (SRO_FIREWORKS). The synthesized sounds and their order.
A fountain burns under most of the show, so its level against a burst is
held here: it is a soft crackle, never a steady hiss over the music.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const ENGINE = "../../src/engine/";
const { makeSound, SOUND_NAMES, SOUND_RATE, soundCues } = await import( ENGINE + "foundation/fireworks/sound.ts" );
const { buildShow, SHOW_SECONDS } = await import( ENGINE + "foundation/fireworks/show.ts" );
const { heardFrom } = await import( ENGINE + "runtime/audio/fireworks/fireworks.ts" );

const LISTENER = { position: [ 0, 0, 0 ], forward: [ 0, 0, 1 ] };
// A fountain as heard is at most this share of a burst as heard.
const FOUNTAIN_SHARE = 0.05;

/*
================
level

The root mean square of a sound's left side.
================
*/
function level( [left] ) {
	return Math.sqrt( left.reduce( ( sum, value ) => sum + value * value, 0 ) / left.length );
}

const sounds = new Map( SOUND_NAMES.map( name => [ name, makeSound( name ) ] ) );
const cues = soundCues( buildShow( 7, 0 ) );

test("every sound is stereo, finite, within full scale and ends in silence", () => {
	for ( const [name, [left, right]] of sounds ) {
		assert.equal( left.length, right.length, name );
		assert.ok( left.length > SOUND_RATE * 0.3, name );
		for ( const side of [ left, right ] ) {
			assert.ok( side.every( value => Number.isFinite( value ) && Math.abs( value ) <= 1 ), name );
			assert.ok( Math.abs( side.at( -1 ) ) < 0.01, name );
		}
	}
});

test("the cues are in order, inside the show, and each names a sound", () => {
	assert.ok( cues.length > 300, String( cues.length ) );
	assert.ok( cues.every( ( cue, i ) => !i || cue.at >= cues[i - 1].at ) );
	assert.deepEqual( cues.filter( cue => !sounds.has( cue.name ) || cue.at > SHOW_SECONDS + 5 ), [] );
});

test("a fountain stays far under a burst", () => {
	const heard = name =>
		level( sounds.get( name ) ) * Math.max( ...cues.filter( c => c.name === name ).map( c => c.loud ) );
	for ( const name of [ "spray", "spin" ] ) {
		assert.ok( heard( name ) < heard( "burst-1" ) * FOUNTAIN_SHARE, `${name} ${heard( name )}` );
	}
});

test("the battery in view speaks, from its own side", () => {
	const ahead = heardFrom( { angle: 0, distance: 40 }, [ 0, 0, 0 ], LISTENER );
	assert.ok( Math.abs( ahead.side ) < 1e-9 );
	assert.equal( ahead.metres, 40 );
	assert.ok( heardFrom( { angle: 0.5, distance: 40 }, [ 0, 0, 0 ], LISTENER ).side > 0.4 );
	assert.ok( heardFrom( { angle: -0.5, distance: 40 }, [ 0, 0, 0 ], LISTENER ).side < -0.4 );
	// Behind the listener's back another battery speaks.
	assert.ok( Math.abs( heardFrom( { angle: Math.PI, distance: 40 }, [ 0, 0, 0 ], LISTENER ).side ) < 1e-9 );
	assert.equal( heardFrom( { angle: 0, distance: 40 }, [ 0, 0, 1000 ], LISTENER ).metres, 140 );
});
