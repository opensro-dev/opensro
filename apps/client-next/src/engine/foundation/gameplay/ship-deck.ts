/*
===========================================================================
ship-deck.ts - port-only, not native. The server moves the hull. The
captain's foot position is relative to that hull, even across a sector seam.
===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";
import type { GroundPickQuery } from "@/engine/contracts/navigation";
import { characterHeadingYaw, radians } from "@/engine/foundation/math/angles";
import { berths, berthIndex } from "./tavern-walk";
import type { Vessel } from "./fleet";
import { normalizeRegionXZ, regionRelativeXZ, worldDelta } from "@/engine/foundation/world/world-space";

export const DECK_HEIGHT = 28;
export const HELM_Z = -141;
export const WHEEL_Z = -133;
export const MASTS = [ -191, -69, 12, 95, 184 ] as const;
export const FRAMES = [ [ -200, 45 ], [ -160, 54 ], [ -90, 59 ], [ 0, 60 ], [ 90, 56 ], [ 145, 48 ], [ 185, 32 ], [
	210,
	17
], [ 230, 1 ] ] as const;

/*
================
deckHeight

Twin stairs run down from the quarterdeck. The foredeck rises more gradually.
================
*/
export function deckHeight( z: number ) {
	return DECK_HEIGHT + Math.max( 0, Math.min( 32, -z - 93 ) ) + Math.max( 0, Math.min( 19, (z - 135) * .42 ) );
}
type Spot = { x: number; z: number; };
export interface DeckState extends Spot {
	mode: "helm" | "walk" | "return";
	yaw: number;
	facing: number;
	wheel: number;
	walking: boolean;
}

/*
================
deckWidth
================
*/
export function deckWidth( z: number ) {
	for ( let i = 1; i < FRAMES.length; i++ ) {
		const [a, w] = FRAMES[i - 1]!, [b, u] = FRAMES[i]!;
		if ( z <= b ) return w + (u - w) * (z - a) / (b - a);
	}
	return 0;
}

// Leave space for the actor's shoulders around the furniture.
const obstacles = [
	{ x: 0, z: -191, w: 10, d: 10 },
	{ x: 0, z: -69, w: 10, d: 10 },
	{ x: 0, z: 12, w: 10, d: 10 },
	{ x: 0, z: 95, w: 10, d: 10 },
	{ x: 0, z: 184, w: 10, d: 10 },
	{ x: -39, z: 122, w: 10, d: 10 },
	{ x: -39, z: -26, w: 10, d: 10 },
	{ x: 39, z: 122, w: 10, d: 10 },
	{ x: 39, z: -26, w: 10, d: 10 },
	{ x: 0, z: -167, w: 30, d: 20 },
	// The two gaps alongside the bulkhead line up with the stair runs.
	{ x: 0, z: -109, w: 30, d: 17 },
	{ x: -53, z: -109, w: 13, d: 17 },
	{ x: 53, z: -109, w: 13, d: 17 },
	{ x: 0, z: -133, w: 10, d: 5 }
] as const;

/*
================
clearPath

Clip the segment against each padded footprint. The deck is convex.
================
*/
function clearPath( a: Spot, b: Spot ) {
	for ( const box of obstacles ) {
		let enter = 0, exit = 1;
		for ( const axis of [ "x", "z" ] as const ) {
			const size = axis === "x" ? box.w : box.d;
			const offset = box[axis] - a[axis], delta = b[axis] - a[axis];
			if ( Math.abs( delta ) < 1e-6 ) {
				if ( Math.abs( offset ) >= size ) {
					enter = 2;
					break;
				}
				continue;
			}
			const near = (offset - size) / delta, far = (offset + size) / delta;
			enter = Math.max( enter, Math.min( near, far ) );
			exit = Math.min( exit, Math.max( near, far ) );
		}
		if ( enter < exit ) return false;
	}
	return true;
}

/*
================
route

A small visibility graph lets a click behind a mast or the wheel work
without the captain walking through it. Only rebuilt on a new destination.
================
*/
function route( start: Spot, end: Spot ): Spot[] {
	if ( clearPath( start, end ) ) return [ end ];
	const nodes = [ start, end ];
	for ( const p of obstacles ) {
		for ( const x of [ -1, 1 ] ) {
			for ( const z of [ -1, 1 ] ) {
				const q = { x: p.x + x * (p.w + 1), z: p.z + z * (p.d + 1) };
				if ( Math.abs( q.x ) <= deckWidth( q.z ) - 6 ) nodes.push( q );
			}
		}
	}
	const cost = nodes.map( () => Infinity ), parent: number[] = [], seen = new Set<number>();
	cost[0] = 0;
	while ( true ) {
		let i = -1;
		for ( let j = 0; j < nodes.length; j++ ) {
			if ( !seen.has( j ) && cost[j]! < (i < 0 ? Infinity : cost[i]!) ) i = j;
		}
		if ( i < 0 ) return [];
		if ( i === 1 ) break;
		seen.add( i );
		const a = nodes[i]!;
		for ( const [j, b] of nodes.entries() ) {
			const next = cost[i]! + Math.hypot( a.x - b.x, a.z - b.z );
			if ( !seen.has( j ) && next < cost[j]! && clearPath( a, b ) ) {
				cost[j] = next;
				parent[j] = i;
			}
		}
	}
	const points: Spot[] = [];
	for ( let i = 1; i !== 0; i = parent[i]! ) points.unshift( nodes[i]! );
	return points;
}

/*
================
deckOffset
================
*/
function deckOffset( deck: DeckState, seconds: number ) {
	const c = Math.cos( deck.yaw ), s = Math.sin( deck.yaw );
	const m = swell( seconds ), h = deckHeight( deck.z );
	const x = m[0]! * deck.x + m[4]! * h;
	const y = m[1]! * deck.x + m[5]! * h + m[9]! * deck.z + m[13]!;
	const z = m[2]! * deck.x + m[6]! * h + m[10]! * deck.z;
	return [ x * c + z * s, z * c - x * s, y ] as const;
}

/*
================
swell

Local roll followed by pitch. Use the same presentation clock for the
captain, the hull and the wheel. Navigation stays on the water plane.
================
*/
export function swell( t: number ) {
	const roll = .017 * Math.sin( 1.38 * t ) + .004 * Math.sin( 2.07 * t );
	const pitch = .007 * Math.sin( 1.05 * t );
	const rise = .72 * Math.sin( 1.68 * t ) + .21 * Math.sin( 2.31 * t );
	const a = Math.sin( roll ), b = Math.cos( roll ), c = Math.sin( pitch ), d = Math.cos( pitch );
	return new Float32Array( [ b, a * d, a * c, 0, -a, b * d, b * c, 0, 0, -c, d, 0, 0, rise, 0, 1 ] );
}

/*
================
captainPose
================
*/
export function captainPose( origin: Pose, deck: DeckState, seconds = 0 ): Pose {
	const [dx, dz, dy] = deckOffset( deck, seconds );
	const bearing = Math.PI / 2 - deck.yaw - deck.facing;
	const angle = Math.round( ((bearing / (2 * Math.PI) % 1 + 1) % 1) * 65535 );
	return {
		...normalizeRegionXZ( origin.regionId, origin.x + dx, origin.z + dz ),
		y: origin.y + dy,
		angle
	};
}

/*
================
shipPose

Undo the captain's local offset on the drawn pose so interpolation never
slides the feet across the planks.
================
*/
export function shipPose( actor: Pick<Pose, "regionId" | "x" | "y" | "z">, deck: DeckState, seconds = 0 ) {
	const [dx, dz, dy] = deckOffset( deck, seconds );
	return {
		...normalizeRegionXZ( actor.regionId, actor.x - dx, actor.z - dz ),
		y: actor.y - dy,
		seconds,
		yaw: radians( deck.yaw )
	};
}

/*
================
createDeck
================
*/
export function createDeck( angle: number, passenger = false, boarding = false, spot?: Spot ) {
	const state: DeckState = {
		mode: passenger || boarding ? "walk" : "helm",
		x: boarding ? 51 : passenger ? spot?.x ?? 20 : 0,
		z: boarding ? 0 : passenger ? spot?.z ?? -48 : HELM_Z,
		yaw: characterHeadingYaw( angle ),
		facing: 0,
		wheel: 0,
		walking: false
	};
	let path: Spot[] = [], last: number | undefined;
	/*
 ================
 walkTo
 ================
 */
	function walkTo( x: number, z: number ) {
		if ( state.mode !== "walk" || !Number.isFinite( x + z ) ) return;
		z = Math.max( -188, Math.min( 207, z ) );
		const width = deckWidth( z ) - 9;
		x = Math.max( -width, Math.min( width, x ) );
		if ( Math.abs( x ) < 11 && Math.abs( z - WHEEL_Z ) < 7 ) {
			if ( !passenger ) {
				toggle();
				return;
			}
			// A passenger can walk up alongside the helmsman without
			// interrupting the captain's steering or stepping into the wheel.
			x = (state.x < 0 ? -1 : 1) * 17;
			z = HELM_Z;
		}
		const next = route( state, { x, z } );
		if ( next.length ) path = next;
	}
	/*
 ================
 toggle
 ================
 */
	function toggle() {
		if ( passenger ) return;
		if ( state.mode === "walk" ) {
			path = route( state, { x: 0, z: HELM_Z } );
			state.mode = "return";
		} else {
			state.mode = "walk";
			path = [];
			state.walking = false;
		}
	}
	/*
 ================
 click
 ================
 */
	function click( p: Pose, query: GroundPickQuery ) {
		const { start, delta } = query.ray;
		if ( !(delta[1]! < 0) ) return;
		const [cx, cz] = regionRelativeXZ( query.originRegion, p );
		const s = Math.sin( state.yaw ), c = Math.cos( state.yaw );
		const dx = start[0]! - cx, dz = start[2]! - cz;
		const originX = dx * c - dz * s, originZ = dx * s + dz * c;
		const vx = delta[0]! * c - delta[2]! * s, vz = delta[0]! * s + delta[2]! * c;
		// Intersect the actual planes from high to low, keeping the nearest hit.
		let hit = Infinity;
		for (
			const [a, b, slope] of [ [ -200, -125, 0 ], [ -125, -93, -1 ], [ -93, 135, 0 ], [
				135,
				135 + 19 / .42,
				.42
			], [ 135 + 19 / .42, 230, 0 ] ] as const
		) {
			const t = (p.y + deckHeight( a ) + slope * (originZ - a) - start[1]!) / (delta[1]! - slope * vz);
			const z = originZ + t * vz;
			if ( t >= 0 && t < hit && z >= a && z <= b && Math.abs( originX + vx * t ) <= deckWidth( z ) ) hit = t;
		}
		if ( Number.isFinite( hit ) ) walkTo( originX + hit * vx, originZ + hit * vz );
	}
	/*
 ================
 step
 ================
 */
	function step( now: number, angle: number ) {
		const dt = Math.max( 0, Math.min( .15, (now - (last ?? now)) / 1000 ) );
		last = now;
		const diff = characterHeadingYaw( angle ) - state.yaw;
		const turn = Math.atan2( Math.sin( diff ), Math.cos( diff ) );
		const wasWalking = state.walking;
		if ( !path.length && !wasWalking && Math.abs( turn ) < .00001 && state.wheel === 0 ) return false;
		state.yaw += Math.sign( turn ) * Math.min( Math.abs( turn ), dt * 1.1 );
		const desired = Math.max( -1.6, Math.min( 1.6, turn * 2.5 ) );
		state.wheel += (desired - state.wheel) * Math.min( 1, dt * 7 );
		if ( Math.abs( state.wheel ) < .001 && Math.abs( turn ) < .00001 ) state.wheel = 0;
		let remaining = dt * 60;
		while ( path.length && remaining > 0 ) {
			const goal = path[0]!, dx = goal.x - state.x, dz = goal.z - state.z, d = Math.hypot( dx, dz );
			if ( d > .001 ) state.facing = Math.atan2( dx, dz );
			if ( d <= remaining ) {
				state.x = goal.x;
				state.z = goal.z;
				path.shift();
				remaining -= d;
			} else {
				state.x += remaining * dx / d;
				state.z += remaining * dz / d;
				break;
			}
		}
		state.walking = path.length > 0;
		if ( !state.walking && state.mode === "return" ) {
			state.mode = "helm";
			state.facing = 0;
		}
		return true;
	}
	return { toggle, click, walkTo, step, snapshot: () => ({ ...state }) };
}

/*
================
gangwayPose

Sample the two leaves drawn by gangwayTransforms. Project on the shore
normal so the contact height follows both roll and the server's rounded
mooring position, without changing simulation movement or water height.
================
*/
export function gangwayPose( p: Pose, ships: readonly Vessel[] | undefined, seconds: number ): Pose {
	if ( p.y !== 78 || !ships?.length ) return p;
	const k = Math.SQRT1_2;
	for ( const ship of ships ) {
		const berth = berths()[berthIndex( ship.pose )];
		const yaw = ship.yaw - Math.PI / 4;
		if ( !berth || Math.cos( yaw ) <= .9998 ) continue;
		const [dx, dz] = worldDelta( berth, p );
		const side = (dx - dz) * k;
		if ( Math.abs( (dx + dz) * k ) > 8 || side > 70 || side < 47 ) continue;
		const [x, z] = worldDelta( berth, ship.pose );
		const m = swell( seconds );
		const sample = ( u: number, h: number ) => ({
			side: (x - z) * k + (m[0]! * u + m[4]! * h) * Math.cos( yaw ) +
				(m[2]! * u + m[6]! * h) * Math.sin( yaw ),
			y: ship.pose.y + m[1]! * u + m[5]! * h + m[13]!
		});
		const pin = sample( 60, 30.45 );
		const a = side > pin.side ? { side: 70, y: 78 } : pin;
		const b = side > pin.side ? pin : sample( 51, 28.12 );
		const t = Math.max( 0, Math.min( 1, (a.side - side) / (a.side - b.side) ) );
		return { ...p, y: a.y + (b.y - a.y) * t };
	}
	return p;
}
