import { planeKindOf } from "@/engine/foundation/world/plane";
// The same local frame, stair landings and clearances as movement/tavern.go.
import type { Pose } from "@/engine/contracts/gameplay";
import type { GroundPickQuery } from "@/engine/contracts/navigation";
import { normalizeRegionXZ, regionRelativeXZ, worldDelta } from "@/engine/foundation/world/world-space";
export const TAVERN = { regionId: 0x609c, x: 140, y: 230, z: 30 } as const;
type Point = Pick<Pose, "regionId" | "x" | "z" | "y">;
export function innLocal( p: Point ) {
	const [x, z] = worldDelta( TAVERN, p );
	return { x: (x + z) * (Math.SQRT1_2 / 5), z: (z - x) * (Math.SQRT1_2 / 5) };
}
export function innPoint( x: number, z: number, y: number ): Pose {
	return {
		...normalizeRegionXZ( TAVERN.regionId, 140 + (x - z) * Math.SQRT1_2 * 5, 30 + (x + z) * Math.SQRT1_2 * 5 ),
		y,
		angle: 0
	};
}
function inside( x: number, z: number ) {
	return Math.abs( x ) < 55 && z > -52 && z < -3;
}
export function roomAt( p?: Point | null ) {
	if ( !p || planeKindOf( p.regionId ) === "cave" ) return 0;
	const { x, z } = innLocal( p );
	return inside( x, z ) ? (p.y >= 262.5 ? 2 : 1) : 0;
}
export function doorNear( p?: Point | null ) {
	if ( !p || planeKindOf( p.regionId ) === "cave" ) return false;
	return pierAt( p );
}
export function floorHeight( x: number, z: number, h: number ) {
	if ( z < -33 ) return 230 + 65 * Math.max( 0, Math.min( 1, (x + 14) / 26 ) );
	return h >= 262.5 ? 295 : stageHeight( x, z );
}
// Use the same support for predicted steps, corrected spawns and interpolated
// player models. A stale terrain sample must not pull a walker under the house.
export function innSurface( p: Pose, referenceHeight = p.y ): Pose | undefined {
	if ( planeKindOf( p.regionId ) === "cave" ) return;
	const { x, z } = innLocal( p );
	if ( inside( x, z ) ) return { ...p, y: floorHeight( x, z, referenceHeight ) };
	if ( onPier( x, z ) && (z <= 32 || p.y >= 72) ) return { ...p, y: pierY( z, x ) };
}
// Keep these furniture footprints in sync with movement/tavern.go.
function occupied( x: number, z: number, h: number ) {
	if ( h >= 262.5 ) {
		return (x >= -24.5 && x <= 9.5 && z >= -24.5) ||
			(x >= 40.7 && x <= 53.4 && ((z >= -25.3 && z <= -17.2) || (z >= -14.4 && z <= -5.8))) ||
			(x >= -43.4 && x <= -30.6 && z >= -26.4 && z <= -18) ||
			(x >= -51 && x <= -32 && z >= -13.6 && z <= -5);
	}
	return (x >= -48 && x <= -45.5 && z >= -21 && z <= -18.7) ||
		(x >= -52 && x <= -18 && z >= -23.9 && z <= -20.6) ||
		(x >= -21.2 && x <= -18 && z >= -28 && z <= -23) ||
		(x >= -51.6 && x <= -21.4 && z >= -29.35 && z <= -25.5) ||
		(Math.abs( z + 10 ) <= 3.4 && [ -44, -30, -15, -1 ].some( a => Math.abs( x - a ) <= 5 )) ||
		(Math.abs( z + 23 ) <= 3.5 && Math.abs( x + 7 ) <= 5) ||
		((Math.abs( x + 24 ) < 1.25 || Math.abs( x - 9 ) < 1.25) && (Math.abs( z + 24 ) < 1.25 || z > -5.25)) ||
		(x >= 34.4 && z <= -25 && (x <= 35.6 || z <= -28.6 || x >= 49.4 || z >= -26.2 && x <= 45.4)) ||
		(x >= 32.7 && x <= 45.3 && Math.abs( z + 24.2 ) < .65) ||
		(Math.abs( Math.abs( x - 39 ) - 5.7 ) < 1 && Math.abs( z + 16 ) < 1) ||
		(Math.abs( Math.abs( x - 39 ) - 4.8 ) < 1.25 && Math.abs( z + 12.5 ) < 1.25);
}
function stageHeight( x: number, z: number ) {
	const a = Math.abs( x - 39 ), b = Math.abs( z + 19 );
	return 230 + Math.max( 0, Math.min( 4.3, (7 - Math.max( a, b ) - .414214 * Math.min( a, b )) * 7 ) );
}
function west( x: number, z: number ) {
	return x >= -85 && x <= -55 && z >= -24 && z <= -10;
}
function verandaFurniture( x: number, z: number ) {
	return (Math.abs( z - 25 ) < 1.55 && [ -54, -36, -18, 0, 25, 36, 54 ].some( a => Math.abs( x - a ) < 1.55 )) ||
		(Math.abs( z - 18 ) < 3.3 && [ -40, -20, 42 ].some( a => Math.abs( x - a ) < 5 )) ||
		(Math.abs( x + 5 ) < 5 && Math.abs( z - 14.5 ) < 7.5);
}
export function innClip( from: Pose, to: Pose ): Pose | undefined {
	if ( planeKindOf( from.regionId ) === "cave" || planeKindOf( to.regionId ) === "cave" ) return;
	const a = innLocal( from ), b = innLocal( to );
	if (
		Math.min( a.x, b.x ) > 246 || Math.max( a.x, b.x ) < -126 || Math.min( a.z, b.z ) > 281 ||
		Math.max( a.z, b.z ) < -53
	) return;
	const n = Math.ceil( Math.hypot( b.x - a.x, b.z - a.z ) );
	if ( n > 3000 ) return from;
	let { x, z } = a, h = innSurface( from )?.y ?? from.y;
	for ( let i = 1; i <= n; i++ ) {
		const u = a.x + (b.x - a.x) * i / n, v = a.z + (b.z - a.z) * i / n;
		const before = inside( x, z ), after = inside( u, v );
		let blocked = false;
		if ( before !== after ) {
			const side = Math.min( x, u ) <= -55 && v >= -20.5 && v <= -13.5;
			blocked = (!side && (Math.max( z, v ) < -3 || u < 7.6 || u > 20.4)) || before && h > 231;
			if ( !blocked ) h = 230;
		} else if ( after ) {
			// Only the incline has rails. Allow old saves on the apron to step inward.
			blocked = (z < -33) !== (v < -33) && (h > 262.5 ? u < 13 : u > -15);
			if ( v < -33 && u > -14.8 && u < 12.8 && Math.abs( v + 42 ) > 5.25 ) {
				blocked ||= x <= -14.8 || x >= 12.8 || Math.abs( v + 42 ) >= Math.abs( z + 42 );
			}
			if ( v >= -33 ) blocked ||= occupied( u, v, h );
			if ( !blocked ) h = floorHeight( u, v, h );
		}
		if ( !after && !blocked ) {
			if ( onPier( x, z ) && !onPier( u, v ) && !(west( x, z ) && u < -85) ) {
				return { ...innPoint( x, z, h ), angle: to.angle };
			}
			if (
				verandaFurniture( u, v ) ||
				(Math.abs( u + 76 ) < 1.2 && Math.abs( Math.abs( v + 17 ) - 7 ) < 1.3)
			) blocked = true;
			else if ( onPier( u, v ) && !onPier( x, z ) && v > 32 ) blocked = true;
			else if ( onPier( u, v ) ) h = pierY( v, u );
			else if ( onPier( x, z ) && z > 31 ) blocked = true;
		}
		if ( blocked ) return { ...innPoint( x, z, h ), angle: to.angle };
		x = u;
		z = v;
	}
	if ( inside( x, z ) || onPier( x, z ) ) return { ...to, y: h };
	return;
}
function innRay( q: GroundPickQuery ) {
	const { start, delta } = q.ray;
	const [cx, cz] = regionRelativeXZ( q.originRegion, TAVERN );
	const a = (start[0]! - cx + start[2]! - cz) * (Math.SQRT1_2 / 5), dx = (delta[0]! + delta[2]!) * (Math.SQRT1_2 / 5);
	const b = (start[2]! - cz - start[0]! + cx) * (Math.SQRT1_2 / 5), dz = (delta[2]! - delta[0]!) * (Math.SQRT1_2 / 5);
	return { a, b, dx, dz, y: start[1]!, dy: delta[1]! };
}
export function roomPick( p: Pose, q: GroundPickQuery ) {
	const { a, b, dx, dz, y, dy } = innRay( q );
	if ( dy >= 0 ) return;
	const base = roomAt( p ) === 2 ? 295 : 230;
	for ( const [h, slope] of [ [ 265, 2.5 ], [ 230, 0 ], [ 295, 0 ], [ base, 0 ] ] as const ) {
		const t = (h + slope * a - y) / (dy - slope * dx);
		const x = a + t * dx, z = b + t * dz;
		if ( !(t >= 0 && Number.isFinite( t )) || (Math.abs( x ) > 60 && !west( x, z )) || z < -55 || z > 12 ) continue;
		if ( z < -33 ? Math.abs( floorHeight( x, z, base ) - h - slope * x ) > .1 : slope !== 0 || h !== base ) {
			continue;
		}
		const goal = innPoint( x, z, z >= -3 ? 230 : floorHeight( x, z, base ) );
		return innClip( p, goal ) ?? goal;
	}
}
// Search only on an explicit stairs/exit click. Test every leg against the
// same clipper as walking, including the integer wire coordinates.
export function aislePath( p: Pose, goal: Pose, h: number ) {
	const nodes = [ goal ];
	for ( const x of [ innLocal( goal ).x, -54, -52, -44, -37.5, -22.5, -15, 0, 14, 28, 37, 42, 52.8, 54.5 ] ) {
		for ( const z of [ -31.4, -29.8, -19, -17, -15, -4.6 ] ) {
			if ( !occupied( x, z, h ) ) nodes.push( innPoint( x, z, h ) );
		}
	}
	return clearRoute( p, goal, nodes, ( x, z ) => occupied( x, z, h ) );
}

// The long table blocks the former cross-aisle. Check both ends of each
// bench and the gaps between the riverside posts before accepting a turn.
export function verandaPath( p: Pose, goal: Pose ) {
	const nodes = [ goal ];
	for ( const x of [ innLocal( goal ).x, innLocal( p ).x, -47, -32, -27, -12.5, 2.5, 14, 32, 49 ] ) {
		for ( const z of [ 4.5, 22.72, 29 ] ) {
			if ( !verandaFurniture( x, z ) ) nodes.push( innPoint( x, z, 230 ) );
		}
	}
	return clearRoute( p, goal, nodes, verandaFurniture );
}

function clearRoute( p: Pose, goal: Pose, nodes: Pose[], obstructed: ( x: number, z: number ) => boolean ) {
	const queue: Pose[][] = [ [ p ] ];
	const seen = new Set<Pose>();
	for ( const path of queue ) {
		const last = path.at( -1 )!;
		for ( const node of nodes ) {
			if ( seen.has( node ) ) continue;
			const wire = { ...node, x: Math.trunc( node.x ), z: Math.trunc( node.z ) };
			const end = innClip( last, wire );
			if ( !end || end.x !== wire.x || end.z !== wire.z ) continue;
			// A turn can start .65 units early. Keep diagonal shortcuts clear
			// of furniture corners even after the next movement packet rounds.
			const a = innLocal( last ), b = innLocal( wire );
			const steps = Math.ceil( Math.hypot( b.x - a.x, b.z - a.z ) * 2 );
			let clear = true;
			for ( let i = 1; i < steps && clear; i++ ) {
				const x = a.x + (b.x - a.x) * i / steps, z = a.z + (b.z - a.z) * i / steps;
				const r = Math.min( .65, i * .2, (steps - i) * .2 );
				clear = !obstructed( x + r, z + r ) && !obstructed( x - r, z + r ) &&
					!obstructed( x + r, z - r ) && !obstructed( x - r, z - r );
			}
			if ( !clear ) continue;
			if ( node === goal ) return [ ...path.slice( 1 ), goal ];
			seen.add( node );
			queue.push( [ ...path, wire ] );
		}
	}
	return [];
}
export function innRoute( p: Pose, exit: boolean ) {
	const { x, z } = innLocal( p );
	const room = roomAt( p );
	if ( !room && west( x, z ) ) return [ innPoint( x, -17, 230 ), innPoint( -52, -17, 230 ) ];
	if ( !room ) return doorNear( p ) ? [ ...pierRoute( p, false ), innPoint( 14, -15, 230 ) ] : [];
	const down = exit || room === 2;
	const path: Pose[] = [];
	if ( z < -33 ) path.push( innPoint( x, -42, floorHeight( x, -42, p.y ) ) );
	else if ( exit && room === 1 ) return aislePath( p, innPoint( 14, 12, 230 ), 230 );
	else {
		const h = down ? 295 : 230, landing = down ? 37 : -42;
		const approach = aislePath( p, innPoint( landing, down ? -29 : -31.4, h ), h );
		if ( !approach.length ) return [];
		path.push( ...approach, innPoint( landing, -42, h ) );
	}
	// Split at the ends of the run so interpolated feet follow each landing.
	const start = innLocal( path.at( -1 )! ).x;
	for ( const edge of down ? [ 12, -14 ] : [ -14, 12 ] ) {
		if ( down ? start > edge : start < edge ) path.push( innPoint( edge, -42, floorHeight( edge, -42, p.y ) ) );
	}
	const end = down ? -42 : 37, h = down ? 230 : 295;
	path.push( innPoint( end, -42, h ), innPoint( end, down ? -31.4 : -29, h ) );
	if ( exit ) path.push( innPoint( 14, -31.4, h ), innPoint( 14, 12, h ) );
	return path;
}

// Floor clicks and world markers share a route. Stop on the far landing so
// the next click is free to choose a direction along the gallery.
export function passagePath( p: Pose, passage: "front" | "west" | "stairs" ): Pose[] {
	const room = roomAt( p );
	const { x, z } = innLocal( p );
	if ( !room ) {
		if ( !pierAt( p ) || passage !== (west( x, z ) ? "west" : "front") ) return [];
		return innRoute( p, false );
	}
	if ( passage === "stairs" ) return innRoute( p, false );
	if ( passage === "front" ) return innRoute( p, true );
	if ( room !== 1 || passage !== "west" ) return [];
	const start = z < -33 ? [ innPoint( -42, -42, 230 ), innPoint( -42, -31.4, 230 ) ] : [];
	const approach = aislePath( start.at( -1 ) ?? p, innPoint( -52, -17, 230 ), 230 );
	return approach.length ? [ ...start, ...approach, innPoint( -62, -17, 230 ) ] : [];
}

// Match the thresholds and the sloped run behind the hall. Restrict hits
// to the actual openings so clicking nearby walls still uses normal clipping.
export function passageRoute( p: Pose, q: GroundPickQuery ): Pose[] | undefined {
	const room = roomAt( p );
	if ( !room && !pierAt( p ) ) return;
	const { a, b, dx, dz, y, dy } = innRay( q );
	if ( dy >= 0 ) return;
	const t = (230 - y) / dy;
	if ( t >= 0 && t <= 1 ) {
		const x = a + t * dx, z = b + t * dz;
		if ( x >= 6 && x <= 22 && z >= -4.5 && z <= -1.5 ) return passagePath( p, "front" );
		if ( z >= -20.5 && z <= -13.5 && Math.abs( x + 55 ) <= 1.5 ) return passagePath( p, "west" );
	}
	if ( !room ) return;
	const stair = (265 + 2.5 * a - y) / (dy - 2.5 * dx);
	const x = a + stair * dx, z = b + stair * dz;
	if ( stair >= 0 && stair <= 1 && x >= -14 && x <= 12 && z > -48 && z < -36 ) {
		return passagePath( p, "stairs" );
	}
}
// Coordinates are in the tavern frame. The order also numbers the physical
// plaques and the server's reservations in simulation/marina.go.
const slips = [
	[ 14, 150 ],
	[ -90, 150 ],
	[ 14, 220 ],
	[ -90, 220 ],
	[ 134, 220 ],
	[ 238, 220 ],
	[ 14, 290 ],
	[ -90, 290 ],
	[ 134, 290 ],
	[ 238, 290 ]
] as const;
export function berths() {
	return slips.map( ( [x, z] ) => innPoint( x, z, 50 ) );
}
export function berthIndex( p: Point ) {
	if ( Math.abs( p.y - 50 ) >= 2 ) return -1;
	return berths().findIndex( b => Math.hypot( ...worldDelta( b, p ) ) < 3 );
}
export function landingAt( p: Point ) {
	const slip = slips[berthIndex( p )];
	return slip && innPoint( slip[0], slip[1] - 10.2, 78 );
}
export function parked( p: Point ) {
	return berthIndex( p ) >= 0;
}
export function onPier( x: number, z: number ) {
	if ( z < -3 ) return west( x, z );
	if ( z <= 32 ) return Math.abs( x ) <= 55;
	if ( z < 112 ) return Math.abs( x - 14 ) <= 7;
	if ( z > 281 || x < -125 || x > 245 ) return false;
	return Math.abs( x + 38 ) <= 3 && z >= 120 && z <= 260 ||
		x <= 49 && Math.abs( z - 120 ) <= 8 || Math.abs( z - 190 ) <= 8 || Math.abs( z - 260 ) <= 8 ||
		slips.some( ( [a, b] ) =>
			Math.abs( x - a ) <= Math.min( 2.65, 1.4 + Math.max( 0, b - 14 - z ) * 1.25 / 3 ) && z >= b - 22 &&
			z <= b - 9.5
		);
}
export function pierY( z: number, x = 14 ) {
	if ( west( x, z ) ) return 230 + Math.max( 0, (-75 - x) * 2 - (z + 17) * .95 );
	return 230 - 152 * Math.max( 0, Math.min( 1, (z - 32) / 80 ) );
}
export function pierAt( p?: Point | null ) {
	if ( !p || planeKindOf( p.regionId ) === "cave" ) return false;
	const { x, z } = innLocal( p );
	return onPier( x, z ) && p.y >= 72;
}

// Always bend at the spine and gangplank centres. Keep each destination
// within the movement packet's 1,000-unit range, even from the far quay.
export function pierRoute( p: Point, out: boolean, index = 0 ): Pose[] {
	const { x, z } = innLocal( p );
	if ( west( x, z ) ) {
		if ( !out ) return [];
		const entry = innPoint( -52, -17, 230 ), front = innPoint( 14, 12, 230 );
		return [
			innPoint( x, -17, 230 ),
			entry,
			...aislePath( entry, front, 230 ),
			...pierRoute( front, true, index )
		];
	}
	if ( z < 32 && Math.abs( x - 14 ) > 7 ) {
		const entry = innPoint( 14, out ? 32 : 9, 230 );
		const approach = verandaPath( { ...p, angle: 0 }, entry );
		if ( !approach.length || !out ) return approach;
		return [ ...approach, ...pierRoute( entry, true, index ) ];
	}
	const path: Pose[] = [];
	let cx = x, cz = z;
	const add = ( a: number, b: number ) => {
		const n = Math.ceil( Math.hypot( a - cx, b - cz ) / 160 );
		for ( let i = 1; i <= n; i++ ) {
			const h = cz + (b - cz) * i / n;
			path.push( innPoint( cx + (a - cx) * i / n, h, pierY( h ) ) );
		}
		cx = a;
		cz = b;
	};
	const [sx, sz] = slips[index] ?? slips[0];
	const target = out ? sz - 30 : 120;
	const stops = [ 9, 32, 72, 112, 120 ];
	if ( z < 112 ) {
		add( 14, z );
		for ( const d of out ? stops : stops.reverse() ) if ( out ? d > z : d < z ) add( 14, d );
		if ( !out ) return path;
	} else if ( Math.abs( x + 38 ) <= 3 && z >= 120 && z <= 260 ) {
		add( -38, z );
		add( -38, target );
	} else {
		const row = 120 + 70 * Math.round( (z - 120) / 70 );
		add( x, row );
	}
	if ( cz !== target ) {
		add( -38, cz );
		add( -38, target );
	}
	if ( out ) {
		add( sx, target );
		add( sx, sz - 10.2 );
	} else {
		add( 14, 120 );
		for ( const d of [ 112, 72, 32, 9 ] ) add( 14, d );
	}
	return path;
}
export function pierPick( p: Pose, q: GroundPickQuery ) {
	const { a, b, dx, dz, y, dy } = innRay( q );
	if ( dy >= 0 ) return;
	const grade = (230 - 2 * (75 + a) - .95 * (b + 17) - y) / (dy + 2 * dx + .95 * dz);
	const u = a + grade * dx, v = b + grade * dz;
	if ( grade >= 0 && west( u, v ) && pierY( v, u ) > 230 ) return innClip( p, innPoint( u, v, pierY( v, u ) ) );
	for ( const [h, slope] of [ [ 230, 0 ], [ 290.8, -1.9 ], [ 78, 0 ] ] as const ) {
		const t = (h + slope * b - y) / (dy - slope * dz), x = a + t * dx, z = b + t * dz;
		if (
			t >= 0 && Number.isFinite( t ) &&
			(onPier( x, z ) || x >= -55 && x < -49 && z >= -20 && z <= -14 ||
				z >= -15 && z < -3 && Math.abs( x - 14 ) < 8) &&
			Math.abs( pierY( z, x ) - h - slope * z ) < .01
		) return innClip( p, innPoint( x, z, pierY( z, x ) ) );
	}
}

// Round the ends of the quays, leaving room for the bow to swing.
// The western opening is shallow near the bank, so enter on a diagonal.
export function dockingCourse( p: Point, index = 0 ) {
	const dest = slips[index];
	if ( !dest ) return [];
	let { x, z } = innLocal( p );
	const [tx, tz] = dest;
	const course: Pose[] = [];
	const leg = ( a: number, b: number ) => {
		if ( Math.hypot( a - x, b - z ) < .4 ) return;
		const n = Math.ceil( Math.hypot( a - x, b - z ) / 160 );
		for ( let i = 1; i <= n; i++ ) course.push( innPoint( x + (a - x) * i / n, z + (b - z) * i / n, 50 ) );
		x = a;
		z = b;
	};
	const west = x < -38, goWest = tx < -38;
	const channel = z < 182 ? 150 : z < 252 ? 220 : 290;
	if ( west ) {
		if ( channel !== tz || !goWest ) leg( -178, Math.max( 170, channel ) );
		if ( !goWest ) {
			leg( -178, 290 );
			leg( 335, 290 );
		}
	} else {
		if ( z < 132 && index === 0 ) {
			leg( 220, 88 );
			leg( 100, 150 );
		} else if ( z < 132 ) leg( 335, 88 );
		else if ( channel !== tz || goWest ) leg( 335, channel );
		if ( goWest ) {
			leg( 335, 290 );
			leg( -178, 290 );
		}
	}
	if ( goWest && Math.abs( z - tz ) > 22 ) leg( -178, Math.max( 170, tz ) );
	if ( !goWest && Math.abs( z - tz ) > 8 ) leg( 335, tz );
	leg( tx, tz );
	return course;
}
