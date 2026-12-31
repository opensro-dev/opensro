/*
===========================================================================

view.ts - the camera as the firework passes read it

Port-only, custom (SRO_FIREWORKS). The passes turn a pixel's depth back
into a place, face their sprites to the eye and keep a star at least a
pixel wide: they need the inverse of the picture's matrix, the camera's
axes and the angle of one pixel.

===========================================================================
*/

import type { WorldCamera } from "@/engine/contracts/scene";
import { cameraBasis, projectionTangents } from "@/engine/foundation/rendering/world-math";

const SIDE = 4;
// A row of the elimination: the matrix's and the unit matrix's.
const WIDE = 8;

/*
================
FireworksView
================
*/
export interface FireworksView {
	readonly inverse: Float32Array;
	readonly eye: readonly [number, number, number];
	readonly right: readonly [number, number, number];
	readonly up: readonly [number, number, number];
	readonly pixelAngle: number;
}

/*
================
inverted

The inverse of a 4x4 matrix by elimination, column by column with the
largest pivot, in doubles. work holds the rows, each with its share of the
unit matrix behind it.
================
*/
export function inverted( matrix: ArrayLike<number>, work = new Float64Array( SIDE * WIDE ) ): Float32Array {
	for ( let i = 0; i < work.length; i++ ) {
		const row = Math.floor( i / WIDE ), column = i % WIDE;
		work[i] = column < SIDE ? matrix[column * SIDE + row]! : Number( column - SIDE === row );
	}
	for ( let c = 0; c < SIDE; c++ ) eliminate( work, c );
	const out = new Float32Array( SIDE * SIDE );
	for ( let i = 0; i < out.length; i++ ) out[i] = work[i % SIDE * WIDE + SIDE + Math.floor( i / SIDE )]!;
	return out;
}

/*
================
eliminate

Brings the largest value of column c into row c, makes it one and clears
the column in the other rows.
================
*/
function eliminate( work: Float64Array, c: number ) {
	let best = c;
	for ( let r = c + 1; r < SIDE; r++ ) {
		if ( Math.abs( work[r * WIDE + c]! ) > Math.abs( work[best * WIDE + c]! ) ) best = r;
	}
	const pivot = work[best * WIDE + c]!;
	for ( let i = 0; i < WIDE; i++ ) {
		const value = work[best * WIDE + i]!;
		work[best * WIDE + i] = work[c * WIDE + i]!;
		work[c * WIDE + i] = value / pivot;
	}
	for ( let r = 0; r < SIDE; r++ ) if ( r !== c ) clearRow( work, r, c );
}

/*
================
clearRow
================
*/
function clearRow( work: Float64Array, r: number, c: number ) {
	const by = work[r * WIDE + c]!;
	for ( let i = 0; i < WIDE; i++ ) work[r * WIDE + i] = work[r * WIDE + i]! - by * work[c * WIDE + i]!;
}

/*
================
fireworksView
================
*/
export function fireworksView(
	camera: WorldCamera,
	matrix: ArrayLike<number>,
	width: number,
	height: number
): FireworksView {
	const axes = cameraBasis( camera );
	return {
		inverse: inverted( matrix ),
		eye: [ camera.eye[0], camera.eye[1], camera.eye[2] ],
		right: [ axes.right[0]!, axes.right[1]!, axes.right[2]! ],
		up: [ axes.up[0]!, axes.up[1]!, axes.up[2]! ],
		pixelAngle: 2 * projectionTangents( camera, width / height ).tanY / height
	};
}
