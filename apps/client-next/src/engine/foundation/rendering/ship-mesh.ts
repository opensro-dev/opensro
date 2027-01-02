/*
===========================================================================
ship-mesh.ts - static vertex-coloured timber, brass and canvas primitives.
Faces share a warm overhead key and cool fill. Split vertices keep the
chines, plank bevels and metal facets crisp without additional GPU draws.
===========================================================================
*/
import type { Geometry } from "@/engine/contracts/geometry";
import { identity } from "./world-math";

export type Point = [number, number, number];

/*
================
cross
================
*/
function cross( a: Point, b: Point ): Point {
	return [ a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0] ];
}

/*
================
unit
================
*/
function unit( p: Point ): Point {
	const d = Math.hypot( ...p ) || 1;
	return [ p[0] / d, p[1] / d, p[2] / d ];
}

/*
================
difference
================
*/
function difference( a: Point, b: Point ): Point {
	return [ a[0] - b[0], a[1] - b[1], a[2] - b[2] ];
}

/*
================
shipMesh
================
*/
export function shipMesh() {
	const positions: number[] = [], colors: number[] = [], indices: number[] = [];
	/*
 ================
 face
 ================
 */
	function face( a: Point, b: Point, c: Point, d: Point, rgb: number, tint = 1 ) {
		const n = unit( cross( difference( b, a ), difference( c, a ) ) );
		const light = tint * (.70 + .29 * Math.abs( n[1] ) + .15 * n[0] - .08 * n[2]);
		const i = positions.length / 3;
		for ( const p of [ a, b, c, d ] ) {
			positions.push( ...p );
			const k = light / 255;
			colors.push(
				Math.min( 1, (rgb >> 16) * k ),
				Math.min( 1, ((rgb >> 8) & 255) * k ),
				Math.min( 1, (rgb & 255) * k ),
				1
			);
		}
		indices.push( i, i + 1, i + 2 );
		if ( c !== d ) indices.push( i, i + 2, i + 3 );
	}
	/*
 ================
 box
 ================
 */
	function box( x: number, y: number, z: number, w: number, h: number, l: number, color: number ) {
		const a = x - w / 2, b = x + w / 2, c = z - l / 2, d = z + l / 2, t = y + h;
		face( [ a, t, c ], [ a, t, d ], [ b, t, d ], [ b, t, c ], color );
		face( [ a, y, d ], [ a, y, c ], [ b, y, c ], [ b, y, d ], color );
		for ( const side of [ -1, 1 ] ) {
			const u = x + w / 2 * side, v = z + l / 2 * side;
			face( [ u, y, c ], [ u, t, c ], [ u, t, d ], [ u, y, d ], color, side > 0 ? 1 : .82 );
			face( [ a, y, v ], [ b, y, v ], [ b, t, v ], [ a, t, v ], color, side > 0 ? .86 : 1 );
		}
	}
	/*
 ================
 beam

Orient a tapered cylinder along a spar, rope or spoke.
 ================
 */
	function beam( a: Point, b: Point, r: number, color: number, sides = 6, end = r ) {
		const axis = unit( difference( b, a ) );
		const u = unit( cross( axis, Math.abs( axis[1] ) > .9 ? [ 1, 0, 0 ] : [ 0, 1, 0 ] ) ), v = cross( axis, u );
		const rim = ( p: Point, radius: number, i: number ): Point => {
			const t = i * Math.PI * 2 / sides, c = radius * Math.cos( t ), s = radius * Math.sin( t );
			return [ p[0] + u[0] * c + v[0] * s, p[1] + u[1] * c + v[1] * s, p[2] + u[2] * c + v[2] * s ];
		};
		let lo = rim( a, r, 0 ), hi = rim( b, end, 0 );
		for ( let i = 1; i <= sides; i++ ) {
			const next = rim( a, r, i ), top = rim( b, end, i );
			face( lo, next, top, hi, color );
			if ( sides >= 6 ) {
				face( a, next, lo, lo, color );
				face( b, hi, top, top, color );
			}
			lo = next;
			hi = top;
		}
	}
	/*
 ================
 buildGeometry
 ================
 */
	function buildGeometry(): Geometry {
		return {
			world: true,
			positions: new Float32Array( positions ),
			colors: new Float32Array( colors ),
			indices: new Uint32Array( indices ),
			transform: identity(),
			instances: identity(),
			material: { color: [ 1, 1, 1, 1 ], alphaCutoff: 0, blend: false, doubleSided: true, unlit: true }
		};
	}
	return { face, beam, box, buildGeometry };
}
export type ShipMesh = ReturnType<typeof shipMesh>;
