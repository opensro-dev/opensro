/*
===========================================================================

pose-storage-packing.test.mjs - a pose's per-node pass values and its
local/global matrices live in one packed array per family, read through
per-node views, instead of one typed array per node per family. The
2026-12-07 heap window counted 717k allocations in pose creation: five
array families times every node of every pose. The views keep the
per-node API; these tests pin the shared backing and the values.

===========================================================================
*/

import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { createLocalPose } = await import( "../../src/engine/foundation/animation/pose-local.ts" );
const { PATH_ROTATION, PATH_TRANSLATION } = await import( "../../src/engine/foundation/animation/pose-channels.ts" );
const { createBoneRotator, createPoseSkeleton } = await import(
	"../../src/engine/foundation/animation/pose-skeleton.ts"
);
const { compose, multiplyDisjoint } = await import( "../../src/engine/foundation/math/pose-math.ts" );

// Three nodes down one chain, each with its own rest translation so a
// settled global is the sum along the chain.
const MODEL = {
	nodes: [
		{ name: "root", parent: -1, translation: [ 1, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] },
		{ name: "child", parent: 0, translation: [ 0, 2, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] },
		{ name: "grandchild", parent: 1, translation: [ 0, 0, 3 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] }
	],
	images: [],
	clips: [],
	primitives: []
};

test("pass values of every node share one backing array per family", () => {
	const local = createLocalPose( MODEL );
	assert.equal(
		local.pass( 2, PATH_TRANSLATION ).buffer,
		local.pass( 0, PATH_TRANSLATION ).buffer,
		"pass translations are packed"
	);
	assert.equal(
		local.pass( 2, PATH_ROTATION ).buffer,
		local.pass( 0, PATH_ROTATION ).buffer,
		"pass rotations are packed"
	);
	local.pass( 0, PATH_TRANSLATION )[0] = 42;
	assert.equal( local.pass( 1, PATH_TRANSLATION )[0], 0, "one node's pass never leaks into another's" );
});

test("retain and same still read the packed pass values", () => {
	const local = createLocalPose( MODEL );
	local.reset();
	local.retain( 0 );
	assert.equal( local.same( 0 ), true, "a retained node matches its sample" );
	assert.equal( local.same( 1 ), false, "an unretained node does not" );
	local.translations[1][0] = 9;
	assert.equal( local.same( 1 ), false, "a moved node does not match the zeroed pass" );
});

test("skeleton matrices share one backing array and settle the chain", () => {
	const local = createLocalPose( MODEL );
	const skeleton = createPoseSkeleton( MODEL, local, createBoneRotator() );
	assert.equal( skeleton.globals[2].buffer, skeleton.globals[0].buffer, "globals are packed" );
	skeleton.begin( true );
	skeleton.settleAll();
	assert.equal( skeleton.publish(), true, "the first settle changes matrices" );
	const expected = MODEL.nodes.map( ( _, n ) => {
		const matrix = new Float32Array( 16 );
		compose( local.translations[n], local.rotations[n], local.scales[n], matrix );
		return matrix;
	} );
	multiplyDisjoint( expected[0], expected[1], expected[1] );
	multiplyDisjoint( expected[1], expected[2], expected[2] );
	for ( let n = 0; n < MODEL.nodes.length; n++ ) {
		assert.deepEqual( [ ...skeleton.globals[n] ], [ ...expected[n] ], `node ${n} global` );
	}
	skeleton.begin( true );
	skeleton.settleAll();
	assert.equal( skeleton.publish(), false, "an unchanged direct evaluation reuses every matrix" );
});
