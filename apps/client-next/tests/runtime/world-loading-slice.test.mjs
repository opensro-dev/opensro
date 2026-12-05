/*
===========================================================================

world-loading-slice.test.mjs - the work a frame gives an incoming scene

A scene loading behind a drawn one (a region crossing) must advance on
every frame, however full: walking leaves the frame's optional allowance
at zero, and a crossing then admitted one group in seven seconds.

===========================================================================
*/
import test from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";

const { createCrossingFloor, createLoadingSlice } = await import(
	"../../src/engine/runtime/renderer/world/world-loading-slice.ts"
);

// The fake frame's own allowance, in ms.
const SPARE_MS = 5;

/*
================
frameWork

A drawn frame's allowance that reports `spare` ms and records spending.
================
*/
function frameWork( spare ) {
	const spent = [];
	return { spent, level: () => 0, remaining: () => spare, spend: ms => spent.push( ms ) };
}

test("a full drawn frame still gives a crossing its floor, then nothing", () => {
	const floor = createCrossingFloor();
	const own = frameWork( 0 );
	const work = floor.begin( own );
	assert.ok( work.remaining() > 0 );
	work.spend( 1 );
	assert.ok( work.remaining() > 0 );
	work.spend( 5 );
	assert.equal( work.remaining(), 0 );
	assert.deepEqual( own.spent, [ 1, 5 ] );
});

test("a drawn frame with more spare time than the floor keeps its own allowance", () => {
	const work = createCrossingFloor().begin( frameWork( SPARE_MS ) );
	assert.equal( work.remaining(), SPARE_MS );
});

test("every frame's floor starts again at its begin", () => {
	const floor = createCrossingFloor();
	floor.begin( frameWork( 0 ) ).spend( 100 );
	assert.equal( floor.remaining(), 0 );
	assert.ok( floor.begin( frameWork( 0 ) ).remaining() > 0 );
});

test("a loading screen's slice ends after its own time", () => {
	let now = 0;
	const slice = createLoadingSlice( () => now ).begin();
	assert.ok( slice.remaining() > 0 );
	now += 100;
	assert.equal( slice.remaining(), 0 );
});
