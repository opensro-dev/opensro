/*
===========================================================================
ferry-boat.ts - port-only, not native. Loading proxy and animated helm. The hull,
walkable deck and helm all use the same local coordinates. +Z is the bow.
===========================================================================
*/
import type { Geometry } from "@/engine/contracts/geometry";
import { MASTS, WHEEL_Z, deckWidth, deckHeight } from "@/engine/foundation/gameplay/ship-deck";
import { berthIndex, berths as berthPositions } from "@/engine/foundation/gameplay/tavern-walk";
import { regionRelativeXZ } from "@/engine/foundation/world/world-space";
import { shipMesh, type Point, type ShipMesh } from "./ship-mesh";
import { multiply } from "@/engine/foundation/math/pose-math";
import { swell } from "@/engine/foundation/gameplay/ship-deck";
import { identity, placement } from "./world-math";
import type { CharacterActor } from "@/engine/contracts/character";

const gold = 0xf5bd56,
	brass = 0xc58435,
	teal = 0x13646a,
	red = 0xb73621,
	wood = 0x894327,
	dark = 0x49221c,
	rope = 0xb48551,
	ivory = 0xffe6af;
/*
================
ferryBoatGeometry

Low-detail proxy during streaming or if optional art was not built.
================
*/
export function ferryBoatGeometry(): Geometry {
	const m = shipMesh();
	for ( let z = -200; z < 230; z += 5 ) {
		const a = deckWidth( z ), b = deckWidth( z + 5 ), y = deckHeight( z ), h = deckHeight( z + 5 );
		m.face( [ -a, y, z ], [ a, y, z ], [ b, h, z + 5 ], [ -b, h, z + 5 ], wood );
		for ( const side of [ -1, 1 ] ) {
			m.face( [ side * a, y, z ], [ side * b, h, z + 5 ], [ side * b * .65, -18, z + 5 ], [
				side * a * .65,
				-18,
				z
			], dark );
			m.beam( [ side * a, y + 9, z ], [ side * b, h + 9, z + 5 ], 1, brass );
		}
	}
	for ( const z of MASTS ) {
		const h = 245 - Math.abs( z ) * .4;
		m.beam( [ 0, deckHeight( z ), z ], [ 0, h, z ], 3, wood, 8, 1 );
		m.face( [ -24, 80, z - 26 ], [ 24, 80, z + 26 ], [ 14, h, z + 14 ], [ -16, h - 30, z - 16 ], ivory );
	}
	return m.buildGeometry();
}

/*
================
helmGeometry

Separate local origin at the axle. Handles, brass ferrules, a double
rim and a marked king spoke turn together.
================
*/
export function helmGeometry(): Geometry {
	const m = shipMesh();
	const p = ( a: number, r: number, z = 0 ): Point => [ Math.sin( a ) * r, Math.cos( a ) * r, z ];
	for ( let i = 0; i < 48; i++ ) {
		const a = i * Math.PI / 24, b = (i + 1) * Math.PI / 24;
		m.beam( p( a, 5 ), p( b, 5 ), .62, wood, 5 );
		for ( const r of [ 4.6, 5.4 ] ) m.beam( p( a, r, -.46 ), p( b, r, -.46 ), .13, gold, 4 );
		if ( i % 6 !== 0 ) continue;
		m.beam( p( a, 0 ), p( a, 6.1 ), .3, brass, 8 );
		m.beam( p( a, 5.8 ), p( a, 7.3 ), .47, i === 0 ? red : dark, 8, .35 );
		m.beam( p( a, 7.2 ), p( a, 7.6 ), .5, gold, 8 );
		m.beam( p( a, 4.2 ), p( a, 4.6 ), .49, ivory, 8 );
	}
	m.beam( [ 0, 0, -1 ], [ 0, 0, 1 ], 1.65, dark, 12 );
	m.beam( [ 0, 0, -1.2 ], [ 0, 0, -1 ], 1.4, gold, 12 );
	m.beam( [ 0, 0, -1.4 ], [ 0, 0, -1.2 ], .94, teal, 12 );
	return m.buildGeometry();
}

/*
================
helmTransform
================
*/
export function helmTransform( hull: Float32Array, angle: number ) {
	const local = identity(), out = identity();
	local[0] = local[5] = Math.cos( angle );
	local[1] = Math.sin( angle );
	local[4] = -local[1];
	local[13] = deckHeight( WHEEL_Z ) + 10;
	local[14] = WHEEL_Z;
	multiply( hull, local, out );
	return out;
}

/*
================
shipTransform
================
*/
export function shipTransform(
	p: Pick<CharacterActor["pose"], "regionId" | "x" | "y" | "z" | "yaw"> & { seconds: number; },
	origin: number
) {
	const transform = identity();
	multiply( placement( p.regionId, origin, p.x, p.y, p.z, p.yaw ), swell( p.seconds ), transform );
	return transform;
}

/*
================
gangwayGeometry

Two articulated leaves per berth. Coordinates along the boards run from
zero at the pin to one at the toe, between the starboard gate posts.
================
*/
export function gangwayGeometry() {
	const m = shipMesh();
	const width = 15.6;
	m.box( 0, -.54, .5, width, .32, 1, dark );
	for ( let i = 0; i < 4; i++ ) {
		const z = (i + .5) / 4;
		m.box( 0, -.25, z, width, .25, .237, i % 2 ? 0x965934 : 0x884a2e );
		for ( const side of [ -1, 1 ] ) {
			m.box( side * 6.7, 0, z, .33, .08, .036, brass );
		}
	}
	m.beam( [ -7.86, 0, 0 ], [ 7.86, 0, 0 ], .045, brass, 8 );
	return m.buildGeometry();
}

/*
================
gangwayTransforms

Keep the shore hinge fixed at v-14. The middle knuckle clears the teak
gunwale and the toe follows the local deck at x=51, including roll. With
no ship present, both leaves rest flat on their hinge stops.
================
*/
export function gangwayTransforms(
	boats: readonly Parameters<typeof shipTransform>[0][],
	origin: number
) {
	const berths = berthPositions();
	const transforms = new Float32Array( berths.length * 32 );
	const k = Math.SQRT1_2;
	for ( const [i, berth] of berths.entries() ) {
		const [x, z] = regionRelativeXZ( origin, berth );
		const root: Point = [ x + k * 70, 78, z - k * 70 ];
		let pin: Point = [ x + k * 60, 78, z - k * 60 ];
		let toe: Point = [ x + k * 51, 78, z - k * 51 ];
		const boat = boats.find( b => berthIndex( b ) === i );
		if ( boat && Math.cos( boat.yaw - Math.PI / 4 ) > .9998 ) {
			const m = shipTransform( boat, origin );
			const deck = ( side: number, height: number ): Point => [
				m[12]! + m[0]! * side + m[4]! * height,
				m[13]! + m[1]! * side + m[5]! * height,
				m[14]! + m[2]! * side + m[6]! * height
			];
			pin = deck( 60, 30.45 );
			toe = deck( 51, 28.12 );
		}
		const leaf = ( a: Point, b: Point, at: number ) => {
			transforms.set( [
				k,
				0,
				k,
				0,
				0,
				1,
				0,
				0,
				b[0] - a[0],
				b[1] - a[1],
				b[2] - a[2],
				0,
				a[0],
				a[1],
				a[2],
				1
			], at );
		};
		leaf( root, pin, i * 32 );
		leaf( pin, toe, i * 32 + 16 );
	}
	return transforms;
}
