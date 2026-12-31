import { multiplyQuaternion } from "@/engine/foundation/math/pose-math";

// Work in model space so the biped's bone-local axes can differ across bodies.
type V = readonly number[];
export function product( a: ArrayLike<number>, b: ArrayLike<number> ) {
	const q = new Float32Array( 4 );
	multiplyQuaternion( a, b, q );
	return q;
}
export function inverse( q: Float32Array ) {
	return [ -q[0]!, -q[1]!, -q[2]!, q[3]! ];
}
export function aim( q: Float32Array, child: V, target: V ) {
	const a = product( product( q, [ ...child, 0 ] ), inverse( q ) );
	const [x, y, z] = Array.from( a ) as [number, number, number, number],
		[u, v, w] = target as [number, number, number];
	const turn = [
		y * w - z * v,
		z * u - x * w,
		x * v - y * u,
		Math.hypot( x, y, z ) * Math.hypot( u, v, w ) + x * u + y * v + z * w
	];
	const length = Math.hypot( ...turn );
	return length < 1e-6 ? q : product( turn.map( c => c / length ), q );
}
