/*
===========================================================================
treasureChestTexture.test.mjs - the Golden chest's inside and its ramps

Port-only, custom (SRO_SERVER_MISSIONS). The inside faces are the UV
island the lid's underside reads, grown through shared vertices and
charts drawn over it; a box texel is recoloured along a ramp by its luma.
===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { INNER_RAMP, insideFaces, ramped } from "../../build/char/treasureChestTexture.mjs";

const LID = 2, BODY = 0;
// A texture this many texels wide.
const SIZE = 16;

/*
================
boxOf

Four faces: the lid's underside in two triangles (the second's first
vertex on the body, joined through its shared corners), the body's top
drawn over the same island without a shared vertex, and the lid's top
on a chart of its own.
================
*/
function boxOf() {
	const vertices = [
		// position, uv, bone
		[ [ 0, 10, 0 ], [ .55, .55 ], LID ],
		[ [ 1, 10, 0 ], [ .70, .55 ], LID ],
		[ [ 0, 10, 1 ], [ .55, .70 ], LID ],
		[ [ 1, 10, 1 ], [ .70, .70 ], BODY ],
		[ [ 0, 8, 0 ], [ .60, .60 ], BODY ],
		[ [ 0, 8, 1 ], [ .65, .60 ], BODY ],
		[ [ 1, 8, 0 ], [ .60, .65 ], BODY ],
		[ [ 0, 12, 0 ], [ .05, .05 ], LID ],
		[ [ 0, 12, 1 ], [ .20, .05 ], LID ],
		[ [ 1, 12, 0 ], [ .05, .20 ], LID ]
	];
	// Underside (down), underside rest (down), body top (up), lid top (up).
	const indices = [ 0, 1, 2, 3, 2, 1, 4, 5, 6, 7, 8, 9 ];
	return {
		vertexCount: vertices.length,
		triangleCount: indices.length / 3,
		positions: Float32Array.from( vertices.flatMap( v => v[0] ) ),
		uvs: Float32Array.from( vertices.flatMap( v => v[1] ) ),
		indices: Uint16Array.from( indices ),
		boneIndices: Uint16Array.from( vertices.flatMap( v => [ v[2], v[2] ] ) ),
		boneWeights: Float32Array.from( vertices.flatMap( () => [ 1, 0 ] ) )
	};
}

test("the inside is the lid's underside island, its shared and overdrawn faces", () => {
	const { inside, outside } = insideFaces( boxOf(), SIZE );
	assert.deepEqual( inside.sort(), [ 0, 1, 2 ] );
	assert.deepEqual( outside, [ 3 ] );
});

test("a box without a downward lid face has no inside", () => {
	const box = boxOf();
	box.indices = Uint16Array.from( [ 7, 8, 9, 4, 5, 6 ] );
	box.triangleCount = 2;
	assert.deepEqual( insideFaces( box, SIZE ), { inside: [], outside: [ 0, 1 ] } );
});

test("a texel follows the ramp by its luma within the range", () => {
	const range = [ 20, 220 ];
	const texel = luma => Uint8Array.from( [ luma, luma, luma, 255 ] );
	assert.deepEqual( ramped( texel( 10 ), 0, range, INNER_RAMP ), INNER_RAMP[0] );
	assert.deepEqual( ramped( texel( 120 ), 0, range, INNER_RAMP ), INNER_RAMP[1] );
	assert.deepEqual( ramped( texel( 250 ), 0, range, INNER_RAMP ), INNER_RAMP[2] );
});
