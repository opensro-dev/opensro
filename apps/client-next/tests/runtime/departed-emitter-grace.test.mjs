/*
===========================================================================

departed-emitter-grace.test.mjs - a graph emitter kept out of the frame
keeps its history for a while

A dungeon's scenery emitters leave the frame and come back within a few
seconds, and equipment glows at the render budget's edge are refused and
admitted again (party hunt 12-08, #6056). Each restart replayed the graph's
warm-up on the GPU. These tests drive the production character renderer
(characters.ts) through frames without the emitter's actor, or with a
nearer emitter the budget prefers, and require its graph instance to be
resumed when it is back within batch-plan.ts DEPARTED_GRACE_SECONDS, and
released after that. A scenery emitter goes before the other emitters in
the budget: a party fight's effects no longer push a room's crystals out
past the grace (#6063).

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
const { createGraphClocks } = await import( "../helpers/graph-clocks.mjs" );

const identity = () => Float32Array.of( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 );
const VIEW = Float32Array.of( .01, 0, 0, 0, 0, .01, 0, 0, 0, 0, .001, 0, 0, 0, .5, 1 );
const POSE = { regionId: 257, x: 0, y: 0, z: 0, yaw: 0 };
// The first frame's clock: late enough that the graph starts inside its
// warm window (character-emitters.ts graphStartTick), as a scenery
// emitter met after login does.
const START_SECONDS = 30;
// Frames 0.1 s apart.
const FRAME_SECONDS = .1;
// A big effect: BIG_EMITTERS graph emitters of the most particles one may
// hold (character-budget.ts CHARACTER_PARTICLE_BIRTHS), so two of them do
// not fit the render budget together (CHARACTER_RENDER_BYTES, 64 MiB;
// character-render-plan.ts particleBytes, 640 bytes a graph particle).
const BIG_CAPACITY = 8192, BIG_EMITTERS = 7;

// One particle a tick, moving one unit along x each tick.
const EFFECT = {
	nodes: [ { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ],
	images: [],
	clips: [ { name: "effect", duration: 20, channels: [] } ],
	particleGraph: [ {
		parent: -1,
		parents: [ 0 ],
		births: [ 0 ],
		frames: 400,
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
		emission: { births: [ 0 ], lifetime: 20, capacity: 1 },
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
big

EFFECT with BIG_EMITTERS root graph emitters of BIG_CAPACITY particles.
================
*/
function big() {
	return {
		...EFFECT,
		particleGraph: Array.from(
			{ length: BIG_EMITTERS },
			() => ({ ...EFFECT.particleGraph[0], capacity: BIG_CAPACITY })
		)
	};
}

/*
================
renderer

A character renderer with the effect, on a fake device whose particle
graphs count the instances made and released.
================
*/
function renderer() {
	const owner = createCharacters(), clocks = createGraphClocks();
	owner.model( "effect", EFFECT, [] );
	owner.model( "big", big(), [] );
	const gpu = geometryFake( {
		upload( g ) {
			return { particles: false, instances: [ ...g.instances ] };
		},
		updateInstances( d, v ) {
			d.instances = [ ...v ];
			return d;
		},
		particleGraphs: () => clocks.graphs,
		presentParticles( d, particles ) {
			d.particles = true;
			d.ticks = clocks.ticks( particles );
		}
	} );
	let time = START_SECONDS;
	return {
		clocks,
		/*
		================
		frames

		Draws count frames, the emitter present or not; returns the last
		frame's drawn graph clocks.
		================
		*/
		/** @param {number} count @param {boolean} present @param {(time: number) => any[]} [others] */
		frames( count, present, others = () => [] ) {
			let ticks = [];
			for ( let i = 0; i < count; i++ ) {
				time += FRAME_SECONDS;
				const actors = present ?
					[ { gid: 1, model: "effect", pose: POSE, clip: "effect", time, loop: true, scale: 1 } ] :
					[];
				owner.actors( [ ...others( time ), ...actors ] );
				const draws = owner.prepare( gpu, {}, 257, VIEW, false, time );
				ticks = draws.filter( d => d.particles ).flatMap( d => d.ticks );
			}
			return ticks;
		},
		dispose() {
			owner.dispose( gpu, null );
		}
	};
}

test("a repeating graph emitter back within the grace keeps its graph instance", () => {
	const r = renderer();
	try {
		assert.ok( r.frames( 3, true ).length, "the emitter draws" );
		assert.equal( r.clocks.created(), 1 );
		assert.deepEqual( r.frames( 15, false ), [], "nothing draws while its actor is away" );
		assert.ok( r.frames( 1, true ).length, "the emitter draws again" );
		assert.equal( r.clocks.created(), 1, "no restart" );
		assert.equal( r.clocks.released(), 0 );
	} finally {
		r.dispose();
	}
});

test("a repeating graph emitter away longer than the grace is released, and restarts", () => {
	const r = renderer();
	try {
		r.frames( 3, true );
		r.frames( 40, false );
		assert.equal( r.clocks.released(), 1, "its instance is released once the grace ran out" );
		assert.ok( r.frames( 1, true ).length );
		assert.equal( r.clocks.created(), 2 );
	} finally {
		r.dispose();
	}
});

test("a graph emitter the budget refuses for a moment keeps its graph instance", () => {
	const r = renderer();
	// The kept emitter is big too, behind a big one nearer the camera.
	const near = time => [ { gid: 2, model: "big", pose: POSE, clip: "effect", time, loop: true, scale: 1 } ];
	const keptBig = time => [ {
		gid: 3,
		model: "big",
		pose: { ...POSE, x: 40 },
		clip: "effect",
		time,
		loop: true,
		scale: 1
	} ];
	try {
		assert.ok( r.frames( 3, false, keptBig ).length, "the far effect draws alone" );
		assert.equal( r.clocks.created(), 1 );
		const both = time => [ ...near( time ), ...keptBig( time ) ];
		assert.equal( r.frames( 5, false, both ).length, 1, "the budget draws one of the two" );
		assert.equal( r.clocks.created(), 2 );
		assert.ok( r.frames( 1, false, keptBig ).length, "the far effect draws again" );
		assert.equal( r.clocks.created(), 2, "no restart" );
	} finally {
		r.dispose();
	}
});

test("a scenery emitter keeps its budget ahead of an effect published before it", () => {
	const r = renderer();
	// Two big effects never fit the budget together. The hit effect comes
	// first in the frame; the scenery one carries its placement's view test.
	const hit = time => [ { gid: 2, model: "big", pose: POSE, clip: "effect", time, loop: true, scale: 1 } ];
	const crystal = time => [ {
		gid: 3,
		model: "big",
		pose: { ...POSE, x: 40 },
		clip: "effect",
		time,
		loop: true,
		scale: 1,
		holderVisible: true
	} ];
	try {
		assert.ok( r.frames( 3, false, crystal ).length, "the scenery draws alone" );
		assert.equal( r.clocks.created(), 1 );
		// Longer than DEPARTED_GRACE_SECONDS: a refused scenery emitter
		// would have been released and restarted.
		const both = time => [ ...hit( time ), ...crystal( time ) ];
		assert.equal( r.frames( 40, false, both ).length, 1, "the budget draws one of the two" );
		assert.ok( r.frames( 1, false, crystal ).length, "the scenery draws on" );
		assert.equal( r.clocks.created(), 1, "the scenery never restarted, and the hit effect was refused" );
		assert.equal( r.clocks.released(), 0 );
	} finally {
		r.dispose();
	}
});
