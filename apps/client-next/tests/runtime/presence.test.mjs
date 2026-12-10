/*
===========================================================================

presence.test.mjs - the minute presence report (port-only, custom)

The tally counts trusted inputs and pointer turns, and the wire form is
the server's 8-byte layout (action/betasilk_presence.go).

===========================================================================
*/

import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { createPresenceTally, encodePresence, PRESENCE_REPORT_SIZE } = await import(
	"../../src/engine/foundation/gameplay/presence.ts"
);

test("a wobbling hand turns, a straight scripted run does not", () => {
	const tally = createPresenceTally();
	for ( let x = 0; x <= 100; x += 10 ) tally.move( x, 0 );
	assert.equal( tally.take( true, false ).turns, 0 );
	const points = [ [ 0, 0 ], [ 10, 0 ], [ 10, 10 ], [ 20, 10 ], [ 20, 20 ] ];
	for ( const [x, y] of points ) tally.move( x, y );
	tally.input();
	const report = tally.take( true, false );
	assert.equal( report.moves, 5 );
	assert.equal( report.turns, 3 );
	assert.equal( report.inputs, 1 );
});

test("sub-pixel jitter is not a turn", () => {
	const tally = createPresenceTally();
	tally.move( 0, 0 );
	tally.move( 10, 0 );
	tally.move( 10.5, 0.5 );
	tally.move( 20, 0 );
	assert.equal( tally.take( true, false ).turns, 0 );
});

test("the report encodes the server's layout", () => {
	const payload = encodePresence( { inputs: 30, moves: 400, turns: 25, shown: true, automated: true } );
	assert.equal( payload.length, PRESENCE_REPORT_SIZE );
	assert.deepEqual( [ ...payload ], [ 1, 30, 0, 144, 1, 25, 0, 3 ] );
});
