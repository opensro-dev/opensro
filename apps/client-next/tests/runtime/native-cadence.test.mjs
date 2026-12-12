/*
===========================================================================

native-cadence.test.mjs - tests for native-cadence.ts

The world cursor's hover pick runs at the native 60 Hz whatever the frame
rate, and a reset (hover not allowed) makes the next frame pick at once.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createCrowdCadence, createNativeCadence, NATIVE_FRAME_MS } = await import(
	sourceFileUrl( "src/engine/foundation/rendering/native-cadence.ts" ).href
);

test("a 500 fps frame clock picks at the native 60 Hz, never twice in one interval", () => {
	const cadence = createNativeCadence();
	let picks = 0;
	for ( let frame = 0; frame < 500; frame++ ) if ( cadence.due( frame * 2 ) ) picks++;
	// One second of 2 ms frames: one pick per 16.7 ms interval.
	assert.ok( picks >= 59 && picks <= 61, `picks ${picks}` );
	assert.equal( NATIVE_FRAME_MS, 1000 / 60 );
});

test("a slower frame than the interval picks every frame", () => {
	const cadence = createNativeCadence();
	for ( let frame = 0; frame < 20; frame++ ) assert.equal( cadence.due( frame * 20 ), true );
});

test("a reset picks on the very next frame, and a clock that steps back does not stall", () => {
	const cadence = createNativeCadence();
	assert.equal( cadence.due( 100 ), true );
	assert.equal( cadence.due( 101 ), false );
	cadence.reset();
	assert.equal( cadence.due( 102 ), true );
	assert.equal( cadence.due( 50 ), true );
});

test("crowds separate UI, publication and draw preparation on a 240 Hz display", () => {
	const cadence = createCrowdCadence();
	const frame = ( now, afterUi = false ) => cadence.frame( now, true, 128, 1, 0, 257, afterUi );
	const frames = Array.from( { length: 240 }, ( _, i ) => frame( i * 1000 / 240, i % 4 === 1 ) );
	assert.equal( frames.filter( f => f === "refresh" ).length, 1 );
	assert.equal( frames.filter( f => f === "stage" ).length, 59 );
	assert.equal( frames.filter( f => f === "reuse" ).length, 180 );
	assert.deepEqual( frames.slice( 4, 8 ), [ "reuse", "stage", "reuse", "reuse" ] );
	for ( let i = 0; i < 10; i++ ) assert.equal( frame( i * 50 ), "refresh" );
});

test("a delayed HUD tick still splits preparation at high refresh rates", () => {
	const cadence = createCrowdCadence();
	const frame = now => cadence.frame( now, true, 128, 1, 0, 257 );
	assert.equal( frame( 0 ), "refresh" );
	for ( let i = 1; i < 8; i++ ) assert.equal( frame( i * 1000 / 240 ), "reuse" );
	assert.equal( frame( 8 * 1000 / 240 ), "stage" );
	assert.equal( frame( 9 * 1000 / 240 ), "reuse" );
});

test("a busy stage can defer one scheduled HUD update, never a reset", () => {
	const cadence = createNativeCadence( 16 );
	assert.equal( cadence.due( 0, true ), true );
	assert.equal( cadence.due( 16, true ), false );
	assert.equal( cadence.due( 32, true ), true );
	cadence.reset();
	assert.equal( cadence.due( 33, true ), true );
	assert.equal( cadence.due( 10, true ), true );
});

test("the HUD postponement bound starts at the last actual paint even after late frames", () => {
	const cadence = createNativeCadence( 16 );
	assert.equal( cadence.due( 0 ), true );
	assert.equal( cadence.due( 30 ), true );
	assert.equal( cadence.due( 48, true ), false );
	assert.equal( cadence.due( 52 ), true );
	assert.equal( cadence.due( 84, true ), true );
});

test("a missed UI tick cannot starve the crowd", () => {
	const cadence = createCrowdCadence();
	const frame = now => cadence.frame( now, true, 128, 1, 0, 257 );
	assert.equal( frame( 0 ), "refresh" );
	assert.equal( frame( 25 ), "reuse" );
	assert.equal( frame( 34 ), "refresh" );
	assert.equal( frame( 35 ), "reuse" );
	assert.equal( frame( 2 ), "refresh" );
});

test("exit, small scenes, a new player, a target change or a new region break crowd reuse", () => {
	const { frame } = createCrowdCadence();
	assert.equal( frame( 0, true, 200, 1, 0, 257 ), "refresh" );
	assert.equal( frame( 1, true, 200, 1, 0, 257 ), "reuse" );
	assert.equal( frame( 2, false, 200, 1, 0, 257 ), undefined );
	assert.equal( frame( 3, true, 200, 1, 0, 257 ), "refresh" );
	assert.equal( frame( 4, true, 127, 1, 0, 257 ), undefined );
	assert.equal( frame( 5, true, 200, 1, 0, 257 ), "refresh" );
	assert.equal( frame( 6, true, 200, 2, 0, 257 ), "refresh" );
	assert.equal( frame( 7, true, 200, 2, 3, 257 ), "refresh" );
	assert.equal( frame( 8, true, 200, 2, 3, 258 ), "refresh" );
	assert.equal( frame( 9, true, 200, 2, 3, 258 ), "reuse" );
});
