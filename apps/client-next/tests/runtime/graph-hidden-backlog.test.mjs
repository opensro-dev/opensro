/*
===========================================================================

graph-hidden-backlog.test.mjs - a looping graph never replays lost time

A background tab draws no frames while the actor clock runs on. The GPU
graph step ticks every tick from its last to its target on one thread, so
a looping effect stepped straight to the actor's time after ten hidden
minutes would replay 12000 ticks in one dispatch, for every effect in a
crowded fight: the GPU hang behind "Device was lost" (#5894). These tests
drive the production character renderer (characters.ts) and require such
a graph to go on where it was instead. The same bound holds for slow
frames: on a phone the ticks one frame owed made the next slower still.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { geometryFake } from "../helpers/geometry-commands.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createCharacters } = await import(
	sourceFileUrl( "src/engine/runtime/renderer/characters/characters.ts" ).href
);
const { graphSkippedTicks } = await import(
	sourceFileUrl( "src/engine/foundation/animation/particle-graph-clock.ts" ).href
);
const { createGraphClocks } = await import( "../helpers/graph-clocks.mjs" );

const TICKS_PER_SECOND = 20;
// The most ticks a running graph runs a frame (particle-graph-clock.ts).
const FRAME_TICKS = 2;
// The effect's root lives this many ticks and loops.
const ROOT_FRAMES = 20;
// Ten hidden minutes.
const HIDDEN_SECONDS = 600;
const identity = () => Float32Array.of( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 );
const VIEW = Float32Array.of( .01, 0, 0, 0, 0, .01, 0, 0, 0, 0, .001, 0, 0, 0, .5, 1 );
const POSE = { regionId: 257, x: 0, y: 0, z: 0, yaw: 0 };

const EFFECT = {
	nodes: [ { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ],
	images: [],
	clips: [ { name: "effect", duration: 1, channels: [] } ],
	particleGraph: [ {
		parent: -1,
		parents: [ 0 ],
		births: [ 0 ],
		frames: ROOT_FRAMES,
		loop: true,
		keepMatrix: true,
		keepOrigin: true,
		positionDepth: 0,
		matrixDepth: 0,
		velocityDepth: 0,
		followDepth: 0,
		scales: [],
		positions: [],
		rotations: [],
		program: { vectors: [ { name: "SetVelocity", value: [ 1, 0, 0 ], flags: 0, frames: [ 0 ] } ] }
	} ],
	primitives: [ {
		name: "particle",
		node: 0,
		joints: [ 0 ],
		inverseBind: identity(),
		image: -1,
		particleEmitter: 0,
		emission: { births: [ 0 ], lifetime: 1, capacity: 1 },
		geometry: {
			positions: new Float32Array( 9 ),
			indices: Uint32Array.of( 0, 1, 2 ),
			transform: identity(),
			material: { color: [ 1, 1, 1, 1 ], alphaCutoff: 0, blend: true, doubleSided: true }
		}
	} ]
};

/*
================
renderer

The character renderer on a fake device whose graphs record every step.
building holds the graphs back, as while their passes still compile.
================
*/
function renderer() {
	const owner = createCharacters(), clocks = createGraphClocks(), build = { building: false, early: 0 };
	owner.model( "effect", EFFECT, [] );
	const gpu = geometryFake( {
		upload( g ) {
			return { particles: false, instances: [ ...g.instances ] };
		},
		updateInstances( d, v ) {
			d.instances = [ ...v ];
			return d;
		},
		particleGraphs: () => build.building ? undefined : clocks.graphs,
		noteEarlyGraph: () => {
			build.early++;
		},
		presentParticles( d ) {
			d.particles = true;
		}
	} );
	return {
		clocks,
		build,
		/*
		================
		frame
		================
		*/
		frame( time ) {
			owner.actors( [ { gid: 1, model: "effect", pose: POSE, clip: "effect", time, loop: true, scale: 1 } ] );
			owner.prepare( gpu, {}, 257, VIEW, false, time );
		},
		dispose() {
			owner.dispose( gpu, null );
		}
	};
}

/*
================
widestStep

The most ticks one step of the frames from index from asks the GPU for.
================
*/
function widestStep( steps, from ) {
	return Math.max( 0, ...steps.slice( from ).map( s => s.target - s.last ) );
}

test("a looping graph back from a hidden tab goes on where it was instead of replaying the gap", () => {
	const r = renderer();
	try {
		for ( const time of [ 0, .05, .1 ] ) r.frame( time );
		const before = r.clocks.steps.length;
		r.frame( .1 + HIDDEN_SECONDS );
		assert.equal( r.clocks.released(), 0 );
		assert.equal( widestStep( r.clocks.steps, before ), FRAME_TICKS );
		assert.equal( r.clocks.steps.at( -1 ).target, 2 + FRAME_TICKS );
	} finally {
		r.dispose();
	}
});

test("slow frames never owe a looping graph's later frames their ticks", () => {
	const r = renderer();
	try {
		r.frame( 0 );
		const before = r.clocks.steps.length;
		// One frame a second, as the phone of BR-261223-0138-F3F4 drew.
		for ( let second = 1; second <= 5; second++ ) r.frame( second );
		assert.equal( widestStep( r.clocks.steps, before ), FRAME_TICKS );
		// Fast frames again: one tick each, no catching up.
		const fast = r.clocks.steps.length;
		for ( const time of [ 5.05, 5.1, 5.15 ] ) r.frame( time );
		assert.equal( widestStep( r.clocks.steps, fast ), 1 );
		assert.equal( r.clocks.created(), 1 );
	} finally {
		r.dispose();
	}
});

test("ten frames a second keep a looping graph in real time", () => {
	const r = renderer();
	try {
		for ( let tenth = 0; tenth <= 10; tenth++ ) r.frame( tenth / 10 );
		assert.equal( r.clocks.steps.at( -1 ).target, TICKS_PER_SECOND );
	} finally {
		r.dispose();
	}
});

test("a graph that ends keeps its time through a slow frame", () => {
	const ending = [ { ...EFFECT.particleGraph[0], loop: false } ];
	assert.equal( graphSkippedTicks( ending, 15, false ), 0 );
	assert.equal( graphSkippedTicks( EFFECT.particleGraph, 15, false ), 15 - FRAME_TICKS );
});

test("an effect that begins while the graphs still build is noted once and adopts them later", () => {
	const r = renderer();
	try {
		r.build.building = true;
		for ( const time of [ 0, .05, .1 ] ) r.frame( time );
		assert.equal( r.build.early, 1, "one effect, however many frames it waits" );
		assert.equal( r.clocks.created(), 0 );
		r.build.building = false;
		r.frame( .15 );
		assert.equal( r.clocks.created(), 1, "it starts on the graphs the frame they arrive" );
		assert.equal( r.build.early, 1 );
	} finally {
		r.dispose();
	}
});
