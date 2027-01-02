/*
===========================================================================
ship-wake.ts - a trail of stern positions on the water. Samples remain in
their original sectors as the hull turns and the camera crosses a seam.
===========================================================================
*/
import type { Geometry } from "@/engine/contracts/geometry";
import type { shipPose } from "@/engine/foundation/gameplay/ship-deck";
import { regionRelativeXZ } from "@/engine/foundation/world/world-space";
import { identity } from "./world-math";

type Hull = ReturnType<typeof shipPose>;
const lifetime = 5.5;
const rows = 96;
// From port foam fringe through aerated water to starboard fringe.
const profile = [
	[ -1.12, 0 ],
	[ -1.02, .15 ],
	[ -1, .66 ],
	[ -.94, .34 ],
	[ -.85, .1 ],
	[ -.75, .28 ],
	[ -.63, .09 ],
	[ -.38, .14 ],
	[ -.25, .25 ],
	[ 0, .13 ],
	[ .25, .25 ],
	[ .38, .14 ],
	[ .63, .09 ],
	[ .75, .28 ],
	[ .85, .1 ],
	[ .94, .34 ],
	[ 1, .66 ],
	[ 1.02, .15 ],
	[ 1.12, 0 ]
] as const;

/*
================
createWake
================
*/
export function createWake() {
	const columns = profile.length;
	const positions = new Float32Array( rows * columns * 3 );
	const colors = new Float32Array( rows * columns * 4 );
	const indices = new Uint32Array( (rows - 1) * (columns - 1) * 6 );
	let cursor = 0;
	for ( let r = 1; r < rows; r++ ) {
		for ( let j = 1; j < columns; j++ ) {
			const i = r * columns + j;
			indices.set( [ i - columns - 1, i - 1, i, i - columns - 1, i, i - columns ], cursor );
			cursor += 6;
		}
	}
	const geometry: Geometry = {
		positions,
		colors,
		indices,
		world: true,
		dynamicVertices: true,
		transform: identity(),
		instances: identity(),
		material: { color: [ 1, 1, 1, 1 ], alphaCutoff: 0, blend: true, doubleSided: true, unlit: true }
	};
	const trail: Hull[] = [];
	let last: Hull | undefined;
	function clear() {
		trail.length = 0;
		last = undefined;
	}
	function step( p: Hull, origin: number ) {
		const now = p.seconds;
		if ( last ) {
			const [x, z] = regionRelativeXZ( p.regionId, last );
			const distance = Math.hypot( x - p.x, z - p.z );
			const elapsed = now - last.seconds;
			if ( elapsed < 0 || distance > 110 || Math.abs( last.y - p.y ) > 3 ) clear();
			else if ( distance >= 1.5 && elapsed > 0 ) {
				if ( elapsed < .6 && !trail.length ) trail.push( last );
				trail.unshift( p );
				if ( trail.length > rows ) trail.pop();
				last = p;
			} else if ( elapsed > .55 ) last = p;
		}
		last ??= p;
		while ( trail.length && now - trail[trail.length - 1]!.seconds >= lifetime ) trail.pop();
		if ( trail.length < 2 ) return false;
		colors.fill( 0 );
		for ( const [r, h] of trail.entries() ) {
			const [x, z] = regionRelativeXZ( origin, h );
			const age = now - h.seconds;
			const fade = (1 - age / lifetime) ** 1.55 * Math.min( 1, (trail.length - 1 - r) / 3 );
			const c = Math.cos( h.yaw ), s = Math.sin( h.yaw );
			const width = 36 + age * 14;
			for ( const [j, [side, density]] of profile.entries() ) {
				const i = r * columns + j;
				const noise = Math.sin( h.seconds * 17 + j * 1.7 ) + .6 * Math.cos( h.seconds * 31 - j * 2.7 + age );
				const offset = side * width + noise * (1.3 + age * .44);
				const foam = Math.max( 0, Math.min( 1, density * (1 + .58 * noise) ) );
				positions[i * 3] = x - 192 * s + offset * c;
				positions[i * 3 + 1] = h.y + .72 + .17 * noise;
				positions[i * 3 + 2] = z - 192 * c - offset * s;
				colors[i * 4] = .53 + foam * .46;
				colors[i * 4 + 1] = .9 + foam * .1;
				colors[i * 4 + 2] = .96 + foam * .04;
				colors[i * 4 + 3] = fade * foam;
			}
		}
		// Collapse unused rows onto the transparent tail, avoiding a long last triangle.
		for ( let r = trail.length; r < rows; r++ ) {
			positions.copyWithin( r * columns * 3, (trail.length - 1) * columns * 3, trail.length * columns * 3 );
		}
		return true;
	}
	return { geometry, step, clear };
}
