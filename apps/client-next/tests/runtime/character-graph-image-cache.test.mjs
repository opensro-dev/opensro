/*
===========================================================================

character-graph-image-cache.test.mjs - one compiled graph image per
(graph, primitive list), shared by every plan that names both

Compiling a particle graph image lays out every emitter table as GPU
words; two models built from the same authored graph over the same
primitive list (a body and every effect assembly that borrows its
topology) must compile it once and share the image, while a different
primitive list - a different topology - never inherits one. Without
plan caches, each plan still compiles its own.

===========================================================================
*/

import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createCharacterRenderPlan } = await import(
	"../../src/engine/foundation/animation/character-render-plan.ts"
);
const { createCharacterPlanCaches } = await import(
	"../../src/engine/foundation/animation/character-budget.ts"
);

// One authored graph; every fixture model names this same array.
const GRAPH = [ {
	parent: -1,
	parents: [ 0 ],
	births: [ 0 ],
	frames: 20,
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
	program: { spin: [ 0.25 ] }
} ];

/*
================
primitive

A plain skinned plate; the topology the fixtures vary by reference.
================
*/
function primitive() {
	return {
		joints: [ 0 ],
		inverseBind: new Float32Array( 16 ),
		geometry: {
			positions: new Float32Array( 9 ),
			indices: new Uint32Array( 3 ),
			joints: new Uint32Array( 12 ),
			weights: new Float32Array( 12 )
		}
	};
}

/*
================
model

A model over the given topology and the shared graph.
================
*/
function model( primitives ) {
	return {
		nodes: [ {
			name: "root",
			parent: -1,
			translation: [ 0, 0, 0 ],
			rotation: [ 0, 0, 0, 1 ],
			scale: [ 1, 1, 1 ]
		} ],
		images: [],
		clips: [],
		primitives,
		particleGraph: GRAPH
	};
}

test("two models over one graph and topology share the compiled image", () => {
	const caches = createCharacterPlanCaches(), topology = [ primitive() ];
	const first = createCharacterRenderPlan( model( topology ), caches );
	const second = createCharacterRenderPlan( model( topology ), caches );
	assert.ok( first.particleGraph, "the graph compiles an image" );
	assert.equal( second.particleGraph, first.particleGraph, "the second plan reuses it" );
});

test("a different primitive list never inherits the image", () => {
	const caches = createCharacterPlanCaches(), topology = [ primitive() ];
	const first = createCharacterRenderPlan( model( topology ), caches );
	const other = createCharacterRenderPlan( model( [ primitive() ] ), caches );
	assert.ok( first.particleGraph && other.particleGraph, "both plans compile an image" );
	assert.notEqual( other.particleGraph, first.particleGraph );
	assert.deepEqual(
		[ ...other.particleGraph.plan ],
		[ ...first.particleGraph.plan ],
		"but the words are the same compilation"
	);
	assert.deepEqual( [ ...other.particleGraph.state ], [ ...first.particleGraph.state ] );
});

test("without plan caches every plan compiles its own image", () => {
	const topology = [ primitive() ];
	const first = createCharacterRenderPlan( model( topology ) );
	const second = createCharacterRenderPlan( model( topology ) );
	assert.notEqual( second.particleGraph, first.particleGraph );
});
