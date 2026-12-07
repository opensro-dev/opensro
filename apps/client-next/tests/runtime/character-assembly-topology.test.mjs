/*
===========================================================================

character-assembly-topology.test.mjs - an assembly without parts draws
the body exactly, so it shares the body's topology arrays instead of
copying them. Plan caches (palette bindings, compiled particle graph
images) key on those arrays: a copy per assembly would recompile the
graph image for every effect instance over the same body, which the
2026-12-07 heap window measured as the largest allocation source in the
engine (presentStages -> assembly -> createParticleGraphImage).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { createCharacterPlanCaches } = await import(
	"../../src/engine/foundation/animation/character-budget.ts"
);
const { createCharacterRenderPlan } = await import(
	"../../src/engine/foundation/animation/character-render-plan.ts"
);
const { assembleCharacter } = await import(
	"../../src/engine/runtime/renderer/characters/character-assembly.ts"
);

// One authored graph; every fixture model names this same array. The
// graph content itself is pinned by particle-graph-image-words.test.mjs.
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

function primitive( name ) {
	return {
		name,
		joints: [ 0 ],
		inverseBind: [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ],
		image: -1,
		geometry: {
			positions: new Float32Array( [ 0, 1, 0 ] ),
			indices: new Uint32Array( [ 0, 0, 0 ] ),
			joints: [ 0, 0, 0, 0 ],
			weights: [ 1, 0, 0, 0 ]
		}
	};
}

function sourceModel( primitives ) {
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

test("an assembly without parts shares the body's topology arrays", () => {
	const body = { model: sourceModel( [ primitive( "B0" ) ] ), images: [] };
	const assembled = assembleCharacter( body, [], new Map() );
	assert.notEqual( assembled.model, body.model, "the assembly keeps its own model object" );
	assert.equal( assembled.model.nodes, body.model.nodes, "nodes are shared, not copied" );
	assert.equal( assembled.model.primitives, body.model.primitives, "primitives are shared, not copied" );
	assert.equal( assembled.model.particleGraph, body.model.particleGraph, "the authored graph is shared" );
	assert.deepEqual( assembled.images, body.images, "the body images are listed once" );
});

test("assemblies without parts over one body share one compiled graph image", () => {
	const caches = createCharacterPlanCaches();
	const body = { model: sourceModel( [ primitive( "B0" ) ] ), images: [] };
	const source = new Map( [ [ "body", body ] ] );
	const first = createCharacterRenderPlan( assembleCharacter( body, [], source ).model, caches );
	const second = createCharacterRenderPlan( assembleCharacter( body, [], source ).model, caches );
	const own = createCharacterRenderPlan( body.model, caches );
	assert.ok( first.particleGraph, "the assembly plan compiles an image" );
	assert.equal( second.particleGraph, first.particleGraph, "a second assembly reuses the image" );
	assert.equal( own.particleGraph, first.particleGraph, "the assembly reuses the body's own image" );
});

test("an assembly with a part composes its own topology", () => {
	const body = { model: sourceModel( [ primitive( "B0" ) ] ), images: [] };
	const part = { model: sourceModel( [ primitive( "part:P0" ) ] ), images: [] };
	const source = new Map( [ [ "body", body ], [ "part", part ] ] );
	const assembled = assembleCharacter( body, [ { model: "part", parts: [ "P0" ], covers: [] } ], source );
	assert.notEqual( assembled.model.primitives, body.model.primitives, "composition builds its own list" );
	assert.equal( assembled.model.primitives.length, 2, "body and part primitives both draw" );
});
