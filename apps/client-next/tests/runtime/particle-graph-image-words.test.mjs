/*
===========================================================================

particle-graph-image-words.test.mjs - the compiled graph image's words

The GPU kernel reads the plan image word for word, so the compiler's
layout is a contract: header fields, emitter records, float tables as
single-precision bit patterns, and the initial state's identity root.
These tests pin the words for a two-emitter graph; the writer behind
them (scratch conversion, typed storage) must not change a single one.

===========================================================================
*/

import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const {
	createParticleGraphImage,
	PLAN_EMITTERS,
	PLAN_HEADER,
	PLAN_SLOTS,
	E_PROGRAM,
	E_SCALES,
	E_EMIT_RATE,
	P_ATTRACTION,
	P_SPHERE,
	P_SCALE,
	SL_FLAGS,
	SL_MATRIX,
	SL_SCALE,
	SLOT_OCCUPIED,
	SLOT_ALIVE
} = await import( "../../src/engine/foundation/animation/particle-graph-image.ts" );
const { createParticleGraphPlan } = await import(
	"../../src/engine/foundation/animation/particle-graph-plan.ts"
);

// Single-precision bit patterns of the fixture's floats.
const BITS = {
	half: 0x3f000000,
	one: 0x3f800000,
	oneHalf: 0x3fc00000,
	quarter: 0x3e800000,
	two: 0x40000000,
	minusOneHalf: 0xbfc00000,
	tenth: 0x3dcccccd
};
// The graph's emission rate (a float the record stores as bits).
const EMIT_RATE = 0.1;

/*
================
emitter

One fixture emitter; two instances below vary the interesting fields.
================
*/
function emitter( extra ) {
	return {
		parent: -1,
		parents: [ 0 ],
		births: [ 0 ],
		frames: 20,
		keepMatrix: true,
		keepOrigin: true,
		positionDepth: 0,
		matrixDepth: 0,
		velocityDepth: 0,
		followDepth: 0,
		scales: [ [ 0.5, 1.5, 0.25 ] ],
		positions: [],
		rotations: [],
		...extra
	};
}

const GRAPH = [
	emitter( {
		program: {
			sphere: [ 0.5, -1.5, 0.25 ],
			attraction: 0.1,
			scale: [ { time: 0.5, value: [ 1.5, 0.25, 2 ] } ],
			spin: [ 0.25 ],
			rVelocity: [ 2 ],
			vectors: [ { name: "SetVelocity", value: [ 1, 0.5, -0.25 ], flags: 0, frames: [ 0 ] } ]
		}
	} ),
	emitter( { births: [], emission: { start: 0, duration: 2, period: 1, limit: 3, rate: EMIT_RATE } } )
];

/*
================
image

The compiled image of the fixture graph.
================
*/
function image() {
	return createParticleGraphImage( createParticleGraphPlan( GRAPH, [] ) );
}

test("plan header and emitter records carry the authored floats as bits", () => {
	const { plan } = image();
	assert.equal( plan[PLAN_EMITTERS], GRAPH.length );
	const first = PLAN_HEADER, second = PLAN_HEADER + 40;
	// Emitter 0's own scale table: one knot of three floats.
	const scales = plan[first + E_SCALES];
	assert.deepEqual(
		[ plan[scales], plan[scales + 1], plan[scales + 2] ],
		[ BITS.half, BITS.oneHalf, BITS.quarter ]
	);
	// Its program: sphere vector, attraction, scale knots (time, xyz).
	const program = plan[first + E_PROGRAM];
	assert.deepEqual(
		[ plan[program + P_SPHERE], plan[program + P_SPHERE + 1], plan[program + P_SPHERE + 2] ],
		[ BITS.half, BITS.minusOneHalf, BITS.quarter ]
	);
	assert.equal( plan[program + P_ATTRACTION], BITS.tenth );
	const knots = plan[program + P_SCALE];
	assert.deepEqual(
		[ plan[knots], plan[knots + 1], plan[knots + 2], plan[knots + 3] ],
		[ BITS.half, BITS.oneHalf, BITS.quarter, BITS.two ]
	);
	// Emitter 1 emits at a tenth: the record's rate word is its bits.
	assert.equal( plan[second + E_EMIT_RATE], BITS.tenth );
});

test("the initial state starts from an identity root at unit scale", () => {
	const { plan, state } = image();
	const root = plan[PLAN_SLOTS];
	assert.equal( state[root + SL_FLAGS], SLOT_OCCUPIED | SLOT_ALIVE );
	for ( const d of [ 0, 5, 10, 15 ] ) assert.equal( state[root + SL_MATRIX + d], BITS.one );
	assert.deepEqual(
		[ state[root + SL_SCALE], state[root + SL_SCALE + 1], state[root + SL_SCALE + 2] ],
		[ BITS.one, BITS.one, BITS.one ]
	);
});

test("compiling the same graph twice produces identical words", () => {
	const a = image(), b = image();
	assert.deepEqual( [ ...a.plan ], [ ...b.plan ] );
	assert.deepEqual( [ ...a.state ], [ ...b.state ] );
	assert.equal( a.horizon, b.horizon );
});
