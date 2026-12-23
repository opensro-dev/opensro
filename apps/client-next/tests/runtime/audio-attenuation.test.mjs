/*
===========================================================================

audio-attenuation.test.mjs - native distance volume of positional sounds

A89190 and A88FF0 interpolate hundredths of a decibel between full volume
at 100 units and -30 dB at 300, then squeeze that range by the effects
level. The expected values are worked from those instructions.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { distanceAmplitude } = await import( "../../src/engine/foundation/audio/attenuation.ts" );
const { characterSoundKeys } = await import( "../../src/engine/foundation/animation/sound-selectors.ts" );
/*
================
decibels
================
*/
function decibels( amplitude ) {
	return 20 * Math.log10( amplitude );
}

test("a positional sound fades by equal decibels between 100 and 300 units", () => {
	assert.equal( distanceAmplitude( 0, 100 ), 1 );
	assert.equal( distanceAmplitude( 100, 100 ), 1 );
	assert.ok( Math.abs( decibels( distanceAmplitude( 150, 100 ) ) + 7.5 ) < .01 );
	assert.ok( Math.abs( decibels( distanceAmplitude( 200, 100 ) ) + 15 ) < .01 );
	assert.ok( Math.abs( decibels( distanceAmplitude( 299, 100 ) ) + 29.85 ) < .01 );
	assert.equal( distanceAmplitude( 300, 100 ), 0 );
	assert.equal( distanceAmplitude( 5000, 100 ), 0 );
});

test("the effects level squeezes the fade as the native mixer does", () => {
	// Level 50 is -10 dB, so 20 of the 30 dB remain between it and silence.
	assert.ok( Math.abs( decibels( distanceAmplitude( 200, 50 ) ) + 10 ) < .01 );
	assert.ok( Math.abs( decibels( distanceAmplitude( 200, 1 ) ) + 15 * 10.2 / 30 ) < .01 );
	// The port's quiet levels keep the quietest native fade.
	assert.equal( distanceAmplitude( 200, .02 ), distanceAmplitude( 200, 1 ) );
});

test("a stand cue no client registers has no sound key", () => {
	const context = { player: false };
	assert.deepEqual( characterSoundKeys( "COS_PET2_ASS_BIRD_A", "SND_STAND4", context ), [
		"COS_PET2_ASS_BIRD_A:SND_STAND4:-:-:-:-"
	] );
	assert.deepEqual( characterSoundKeys( "COS_PET2_ASS_BIRD_A", "SND_STAND5", context ), [] );
	assert.deepEqual( characterSoundKeys( "COS_PET2_ENC_OSTRICH_A", "SND_STAND6", context ), [] );
});
