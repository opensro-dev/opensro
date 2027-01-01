/*
===========================================================================

deck-wall.ts - a closed object that stands on another object's deck

A walker on one object's deck passes the edges of other objects: a bridge
runs over a fence. An object closed all round that stands at the deck's own
height is not under it, and the server stops the walker at its wall (#3668,
objectnav_collision.go closedWallAtStand). Without the same rule the client
walked on through it, and the server put the walker back. This module is the
client twin.

INFERENCE (as on the server): neither binary is cited for one object's walls
met from another's deck. The rule covers only objects without a way in or
out, which no walk can enter legitimately.

A walker on a building of Hotan's fortress passes: that deck runs over the
closed plate the castle stands on (server fortress_ground.go).

===========================================================================
*/
import type { NavMesh, NavPlacement } from "@/engine/contracts/navigation";
import type { NavigationIndex } from "./spatial-index";
import type { NavOwner, NavOwnerSpan } from "./dungeon-ownership";
import { CORNER_TIE_FRACTION } from "./corner-crossing";
import { navContactDetail, navHeight, navLocal, terrainVisit } from "./object-navigation";

type Point = readonly number[];
/** One walk of a leg: where it goes and whose cells it stands in on the way. */
export interface DeckWalk {
	readonly objects: readonly NavPlacement[];
	readonly from: Point;
	readonly to: Point;
	readonly spans: readonly NavOwnerSpan[];
	readonly slide: boolean;
	readonly index?: NavigationIndex;
}
export interface DeckWall {
	/** Where the walk meets the wall. */
	readonly fraction: number;
	/** When its object is stepped: contacts are ordered by this, then by fraction. */
	readonly key: number;
	readonly response: ReturnType<typeof navContactDetail>;
}

const EDGE_STRIDE = 6, EDGE_FLAGS = 4, EDGE_KIND = 5;
const OUTLINE_KIND = 0;
const BLOCKS = 3, UNSTEPPED = 0x10;
// How far above or below a closed object the deck may lie. Server closedObjectYSlack.
const HEIGHT_SLACK = 10;
// How far apart two regions may place the same object.
const COPY_ROUNDING = .01;
// The walker is taken to stand this far short of the wall. Server deckWallBackoffUnits.
const STAND_OFF = 1;
// A building of Hotan's fortress names the zones of its structures so. Server castlePlateZone.
const CASTLE_PLATE_ZONE = "structure_pos_ht_";

/*
================
closedMesh

Whether every outline edge blocks: no way in or out.
================
*/
function closedMesh( mesh: NavMesh ): boolean {
	const e = mesh.edges;
	let outlines = 0;
	for ( let row = 0; row < e.length; row += EDGE_STRIDE ) {
		if ( e[row + EDGE_KIND] !== OUTLINE_KIND ) continue;
		if ( !(e[row + EDGE_FLAGS]! & BLOCKS) ) return false;
		outlines++;
	}
	return outlines > 0;
}

/*
================
passes

Whether a walk's box passes over an object's.
================
*/
function passes( mesh: NavMesh, a: Point, b: Point ): boolean {
	const box = mesh.bounds;
	return Math.max( a[0]!, b[0]! ) >= box[0]! && Math.min( a[0]!, b[0]! ) <= box[3]! &&
		Math.max( a[2]!, b[2]! ) >= box[2]! && Math.min( a[2]!, b[2]! ) <= box[5]!;
}

/*
================
pointAt
================
*/
function pointAt( walk: DeckWalk, t: number ): readonly [number, number, number] {
	const at = ( axis: 0 | 1 | 2 ) => walk.from[axis]! + (walk.to[axis]! - walk.from[axis]!) * t;
	return [ at( 0 ), at( 1 ), at( 2 ) ];
}

/*
================
deckAt

The deck cell a walker stands in at this fraction of its walk.
================
*/
export function deckAt( spans: readonly NavOwnerSpan[] | undefined, t: number ): NavOwner | undefined {
	const span = spans?.find( row => t >= row.from - CORNER_TIE_FRACTION && t <= row.to + CORNER_TIE_FRACTION );
	return span && { placement: span.placement, cell: span.cell };
}

/*
================
sameObject

Whether two rows are one object: each region lists the objects that reach
into it, with its position rounded apart.
================
*/
function sameObject( a: NavPlacement, b: NavPlacement ): boolean {
	return a === b || a.mesh.cells.length === b.mesh.cells.length && Math.abs( a.yaw - b.yaw ) < COPY_ROUNDING &&
			Math.max( Math.abs( a.x - b.x ), Math.abs( a.y - b.y ), Math.abs( a.z - b.z ) ) < COPY_ROUNDING;
}

/*
================
runsOverCastlePlate

Whether a deck is one of Hotan's fortress buildings.
================
*/
function runsOverCastlePlate( deck: NavMesh ): boolean {
	return !!deck.eventNames?.some( name => name.toLowerCase().startsWith( CASTLE_PLATE_ZONE ) );
}

/*
================
deckHeight

The height of the deck the walker stands on at this fraction, null where it
stands on the ground, on the object itself or on a deck that runs over it.
================
*/
function deckHeight( walk: DeckWalk, itself: NavPlacement, t: number ): number | null {
	const here = deckAt( walk.spans, t );
	const own = walk.spans.filter( span => sameObject( walk.objects[span.placement]!, itself ) );
	if ( !here || deckAt( own, t ) ) return null;
	const deck = walk.objects[here.placement]!;
	if ( runsOverCastlePlate( deck.mesh ) ) return null;
	const q = navLocal( deck, ...pointAt( walk, t ) );
	const height = navHeight( deck.mesh, q[0], q[2], q[1], here.cell );
	return height === null ? null : height + deck.y;
}

/*
================
standsOn

Whether the object stands on the walker's deck at this fraction, not above
or below it.
================
*/
function standsOn( walk: DeckWalk, p: NavPlacement, t: number ): boolean {
	const height = deckHeight( walk, p, t );
	return height !== null && height - p.y >= p.mesh.bounds[1]! - HEIGHT_SLACK &&
		height - p.y <= p.mesh.bounds[4]! + HEIGHT_SLACK;
}

/*
================
firstWall

The first fraction at which the walk meets the object's outline from a deck.
================
*/
function firstWall( walk: DeckWalk, p: NavPlacement, a: Point, b: Point, visit: number ): number {
	const e = p.mesh.edges, v = p.mesh.vertices, rx = b[0]! - a[0]!, rz = b[2]! - a[2]!;
	let first = Infinity;
	for ( let row = 0; row < e.length; row += EDGE_STRIDE ) {
		if ( e[row + EDGE_KIND] !== OUTLINE_KIND || p.terrainCells && e[row + EDGE_FLAGS]! & UNSTEPPED ) continue;
		const from = e[row]! * 3,
			to = e[row + 1]! * 3,
			x = v[from]! - a[0]!,
			z = v[from + 2]! - a[2]!,
			sx = v[to]! - v[from]!,
			sz = v[to + 2]! - v[from + 2]!,
			den = rx * sz - rz * sx,
			t = (x * sz - z * sx) / den,
			u = (x * rz - z * rx) / den;
		if ( !(t > 0 && t <= 1 && t < first && u >= 0 && u <= 1) || t < visit - CORNER_TIE_FRACTION ) continue;
		if ( standsOn( walk, p, t ) ) first = t;
	}
	return first;
}

/*
================
wallOf

Where the walk meets one object's wall from a deck, and where it puts the
walker: the ordinary answer for a walker who stands just short of it.
================
*/
function wallOf( walk: DeckWalk, p: NavPlacement ): Omit<DeckWall, "key"> & { visit: number; } | null {
	const a = walk.index?.local( p, walk.from ) ?? navLocal( p, walk.from[0]!, walk.from[1]!, walk.from[2]! ),
		b = walk.index?.local( p, walk.to ) ?? navLocal( p, walk.to[0]!, walk.to[1]!, walk.to[2]! );
	if ( p.linked || !passes( p.mesh, a, b ) ) return null;
	const visit = terrainVisit( p.terrainCells, walk.from, walk.to );
	if ( visit === Infinity || !closedMesh( p.mesh ) ) return null;
	const fraction = firstWall( walk, p, a, b, visit );
	if ( fraction === Infinity ) return null;
	const stand = Math.max( 0, fraction - STAND_OFF / Math.hypot( b[0] - a[0], b[2] - a[2] ) );
	const response = navContactDetail(
		p,
		pointAt( walk, stand ),
		walk.to,
		walk.objects,
		[],
		walk.slide,
		false,
		undefined,
		walk.index
	);
	return response && { fraction, visit, response };
}

/*
================
deckLeft

The fraction at which the walker leaves the deck it started on, 0 when it
started on the ground: no other object is stepped before that. Server
navWalk.departureEnd.
================
*/
export function deckLeft( spans: readonly NavOwnerSpan[] | undefined ): number {
	return !spans?.length || spans[0]!.from > 0 ? 0 : spans.at( -1 )!.to;
}

/*
================
deckWall

The first closed object a walker meets on a deck. Another object is stepped
from the ground, so not before the walker has left the deck it started on.
================
*/
export function deckWall( walk: DeckWalk, candidates?: readonly number[] ): DeckWall | null {
	if ( !walk.spans.length ) return null;
	const left = deckLeft( walk.spans );
	let best: DeckWall | null = null;
	for ( const p of candidates ? candidates.map( i => walk.objects[i]! ) : walk.objects ) {
		const wall = wallOf( walk, p );
		if ( !wall ) continue;
		const met = { fraction: wall.fraction, key: Math.max( wall.visit, left ), response: wall.response };
		if ( stepsBefore( met, best ) ) best = met;
	}
	return best;
}

/*
================
stepsBefore

Whether a contact comes before another: first by when its object is stepped.
================
*/
export function stepsBefore(
	a: Pick<DeckWall, "fraction" | "key">,
	b: Pick<DeckWall, "fraction" | "key"> | null
): boolean {
	if ( !b || a.key < b.key - CORNER_TIE_FRACTION ) return true;
	return a.key <= b.key + CORNER_TIE_FRACTION && a.fraction < b.fraction;
}
