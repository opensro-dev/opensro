/*
===========================================================================

gpu-clip-plan.test.mjs - an appended clip extends the GPU clip plan

The renderer admits native clips lazily (characters.ts animation): each
admission makes a new clip array of the old clips plus the new one. Its
GPU clip plan extends the previous plan (gpu-animation-plan.ts
extendClipPlan) instead of packing every clip again. These tests hold the
extended bytes to a full build's, and the cases that must fall back to a
full build or refuse.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

/*
================
load
================
*/
async function load( path ) {
	return import( sourceFileUrl( path ).href );
}
const { createGpuClipPlan } = await load( "src/engine/foundation/animation/gpu-animation-plan.ts" );

// The nodes the fixture clips animate, and their keys per channel.
const NODES = 3, KEYS = 4;
// A quaternion with no direction: the GPU must not run a clip holding it.
const ZERO_ROTATION = [ 0, 0, 0, 0 ];
// A value no fixture clip holds: proves which bytes were copied.
const MARKER = 12345.5;

/*
================
clip

A clip animating nodes [0, nodes): translation and rotation on each, the
keys offset by seed so every clip's bytes differ. A step channel on node 0
covers the interpolation word.
================
*/
function clip( seed, nodes = NODES ) {
	const channels = [];
	for ( let node = 0; node < nodes; node++ ) {
		const times = Float32Array.from( { length: KEYS }, ( _, i ) => i / KEYS );
		channels.push( {
			node,
			path: "translation",
			interpolation: node === 0 ? "STEP" : "LINEAR",
			times,
			values: Float32Array.from( { length: KEYS * 3 }, ( _, i ) => seed + node + i / 10 )
		} );
		channels.push( {
			node,
			path: "rotation",
			interpolation: "LINEAR",
			times,
			values: Float32Array.from( { length: KEYS * 4 }, ( _, i ) => i % 4 === 3 ? 1 : (seed + i) / 100 )
		} );
	}
	return { name: "clip" + seed, duration: 1 + seed / 10, channels };
}

/*
================
extended

The plan of base plus added, built by extending base's plan.
================
*/
function extended( base, added ) {
	const plan = createGpuClipPlan( base ), clips = [ ...base, ...added ];
	return { clips, plan: createGpuClipPlan( clips, { clips: base, plan } ) };
}

test("an appended clip array extends the plan to a full build's bytes", () => {
	const base = [ clip( 1 ), clip( 2 ), clip( 3 ) ];
	for ( const added of [ [ clip( 4 ) ], [ clip( 5 ), clip( 6 ) ] ] ) {
		const { clips, plan } = extended( base, added ), full = createGpuClipPlan( clips );
		assert.deepEqual( plan.data, full.data );
		assert.equal( plan.nodes, full.nodes );
		assert.deepEqual( [ ...plan.index ], [ ...full.index ] );
		assert.deepEqual( [ ...plan.eligible ], [ ...full.eligible ] );
	}
});

test("an extension of an extension still equals a full build", () => {
	const first = [ clip( 1 ), clip( 2 ) ], second = [ ...first, clip( 3 ) ], third = [ ...second, clip( 4 ) ];
	const firstPlan = createGpuClipPlan( first ),
		secondPlan = createGpuClipPlan( second, { clips: first, plan: firstPlan } ),
		thirdPlan = createGpuClipPlan( third, { clips: second, plan: secondPlan } );
	assert.deepEqual( thirdPlan.data, createGpuClipPlan( third ).data );
});

test("a clip array that does not extend the previous one is built in full", () => {
	const base = [ clip( 1 ), clip( 2 ) ], plan = createGpuClipPlan( base );
	// Reordered, shorter, and a wider table (a new clip animates one node
	// more): each falls back to a full build, never a wrong extension.
	for ( const clips of [ [ clip( 2 ), clip( 1 ) ], [ base[0] ], [ ...base, clip( 3, NODES + 1 ) ] ] ) {
		assert.deepEqual( createGpuClipPlan( clips, { clips: base, plan } ).data, createGpuClipPlan( clips ).data );
	}
});

test("an appended clip the GPU must not run refuses the extended set", () => {
	const unsafe = clip( 9 );
	unsafe.channels[1].values.set( ZERO_ROTATION );
	assert.equal( extended( [ clip( 1 ) ], [ unsafe ] ).plan, null );
	assert.equal( createGpuClipPlan( [ clip( 1 ), unsafe ] ), null );
	const infinite = clip( 8 );
	infinite.channels[0].values[0] = Infinity;
	assert.equal( extended( [ clip( 1 ) ], [ infinite ] ).plan, null );
});

test("an extension copies the previous plan's packed clips instead of packing them again", () => {
	const base = [ clip( 1 ), clip( 2 ) ], plan = createGpuClipPlan( base );
	// A marker in the previous plan's first key: only a copy carries it.
	const marked = { ...plan, data: plan.data.slice() }, first = marked.data.length - 1;
	marked.data[first] = MARKER;
	const clips = [ ...base, clip( 3 ) ], grown = createGpuClipPlan( clips, { clips: base, plan: marked } );
	assert.ok( grown.data.includes( MARKER ), "the earlier clips' bytes came from the previous plan" );
	assert.ok( !createGpuClipPlan( clips ).data.includes( MARKER ) );
});
