/*
===========================================================================

particle-graph-occupancy.test.mjs - tests for particle-graph-occupancy.ts

An emission range is sized to the slots its emitter holds at once (#6067).
These graphs are small enough to count by hand: each expected high-water
mark is worked out tick by tick in the test's comment.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { particleGraphOccupancy } = await import(
	"../../src/engine/foundation/animation/particle-graph-occupancy.ts"
);

/*
================
emitter

One graph emitter: fixed births when emission is absent.
================
*/
function emitter( def ) {
	return { parent: -1, parents: [], births: [], frames: 1, ...def };
}

test("a retired element's slot is taken again: live births, not the limit, set the range", () => {
	// Under a fixed root, one birth a tick, each living 3 ticks: from tick 3
	// each birth takes the slot of the one that retired that tick.
	const graph = [
		emitter( { births: [ 0 ], frames: 1000 } ),
		emitter( { parent: 0, frames: 3, emission: { start: 0, duration: 1000, period: 1, limit: 20, rate: 1 } } )
	];
	assert.deepEqual( particleGraphOccupancy( graph ), [ 1, 3 ] );
});

test("a root emitter's elements wrap their clock and fill its limit", () => {
	// The executor wraps a looping actor's roots (keepRoots); a one-shot
	// play holds a prefix of that run.
	const graph = [
		emitter( { frames: 3, emission: { start: 0, duration: 1000, period: 1, limit: 4, rate: 1 } } )
	];
	assert.deepEqual( particleGraphOccupancy( graph ), [ 4 ] );
});

test("an expired element keeps its slot while its children live", () => {
	// The fixed root wraps every 3 ticks, and its emitter 1 births one
	// element at the root's frame 0. That element lives 2 ticks; its two
	// children live 6, so it is held until they go: the one born at 0 is
	// still held at 3 when the next is born (2 slots), and at 6 it is
	// released before the third takes its slot. Children: 2 per element,
	// two elements' worth live at once (4).
	const graph = [
		emitter( { births: [ 0 ], frames: 3 } ),
		emitter( { parent: 0, frames: 2, emission: { start: 0, duration: 1, period: 1, limit: 1, rate: 1 } } ),
		emitter( { parent: 1, frames: 6, emission: { start: 0, duration: 1, period: 1, limit: 2, rate: 2 } } )
	];
	assert.deepEqual( particleGraphOccupancy( graph ), [ 1, 2, 4 ] );
});

test("a fixed birth waits for its parent slot and keeps its authored clock", () => {
	// Emitter 1's births (tick 3) name slot 0 of emitter 0's range, born at
	// tick 5: they take their slots then, already 2 ticks old, which is
	// when emitter 2 emits one at each of them.
	const graph = [
		emitter( { births: [ 5 ], frames: 50 } ),
		emitter( { parent: 0, births: [ 3, 3 ], parents: [ 0, 0 ], frames: 4 } ),
		emitter( { parent: 1, frames: 3, emission: { start: 2, duration: 1, period: 1, limit: 1, rate: 1 } } )
	];
	assert.deepEqual( particleGraphOccupancy( graph ), [ 1, 2, 2 ] );
	const early = graph.map( ( def, n ) => n === 0 ? { ...def, births: [ 0 ] } : def );
	assert.deepEqual( particleGraphOccupancy( early ), [ 1, 2, 2 ], "a parent there in time changes nothing" );
	const late = graph.map( ( def, n ) => n === 0 ? { ...def, births: [ 6 ] } : def );
	assert.deepEqual( particleGraphOccupancy( late ), [ 1, 2, 0 ], "born 3 ticks old, past emitter 2's window" );
});

test("a fractional rate births at whole steps of its accumulator", () => {
	// rate .5 a tick, each element living 3 ticks: a birth every second
	// tick, so two are live at once.
	const graph = [
		emitter( { births: [ 0 ], frames: 1000 } ),
		emitter( { parent: 0, frames: 3, emission: { start: 0, duration: 1000, period: 1, limit: 8, rate: .5 } } )
	];
	assert.deepEqual( particleGraphOccupancy( graph ), [ 1, 2 ] );
});
