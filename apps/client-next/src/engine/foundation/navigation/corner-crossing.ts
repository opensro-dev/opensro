/*
===========================================================================

corner-crossing.ts - how an outdoor walk passes a corner of an object mesh

A chord through a mesh corner, exact to rounding, cuts slivers from the
cells between that are too short to own a span: the cells before and after
share no edge. The walk goes on through the cells that touch the corner, and
the edges it crosses there are judged like every crossed edge
(object-navigation.ts navContactDetail). Real points are rounded: an edge
met beside its own cut is named here too. Same rule as the server's
object_surface_path.go traceMeshCells. A dungeon walk that finds no next cell
stops where it stands, on its floor.

===========================================================================
*/
import type { NavMesh } from "@/engine/contracts/navigation";

/** An object-local point; only x and z count. */
type Point = readonly [number, number, number];
interface Step {
	readonly cell: number;
	readonly edge: number;
	readonly closed: boolean;
}
interface FanCell {
	readonly cell: number;
	readonly parent: number;
	readonly edge: number;
}
/** One walk on a mesh, object-local, at the point where a cell no longer holds it. */
export interface WalkStep {
	readonly owner: number;
	/** The neighbour that holds the walk from here on, if one does. */
	readonly next: number | null;
	/** The cells the walk went through before, in order; none when it begins here. */
	readonly passed: readonly number[];
	readonly from: Point;
	readonly to: Point;
	readonly fraction: number;
}
export interface CornerCrossing {
	/** The cell that holds the next span; null when the chord left the mesh here. */
	readonly cell: number | null;
	/** The edge rows crossed here, where the edge's own cut does not say so. */
	readonly edges: readonly number[];
}

// How close two crossings lie on a chord to be the same point.
export const CORNER_TIE_FRACTION = 1e-9;
const DUNGEON_TIE_FRACTION = 1e-8;
const EDGE_STRIDE = 6, EDGE_SOURCE = 2, EDGE_TARGET = 3, EDGE_FLAGS = 4, EDGE_KIND = 5;
const OUTLINE_KIND = 0;
const BLOCKS_FROM_SOURCE = 2, BLOCKS_FROM_TARGET = 1;
// How close an edge passes to a crossing it takes part in: rounding, never a real distance.
const TOUCH_UNITS = 1e-4;
// How far behind a chord its last corner is looked for when nothing lies at the chord itself.
const LAG_UNITS = 1e-2;
// How far past its rim a cell may still hold a chord: a share of its size, and never more than this.
const HOLD_SHARE = 1e-6, HOLD_UNITS = 2e-5;
const DEGENERATE_AREA = 1e-9;

/*
================
shortestSpan

The shortest part of a chord the owner path looks at, and how far an edge's
own cut may lie past the span it belongs to.
================
*/
export function shortestSpan( outdoors: boolean ): number {
	return outdoors ? CORNER_TIE_FRACTION : DUNGEON_TIE_FRACTION;
}

/*
================
lineTouches

Whether the line between two vertices passes a point within reach.
================
*/
function lineTouches( mesh: NavMesh, from: number, to: number, at: Point, reach: number ): boolean {
	const v = mesh.vertices,
		a = from * 3,
		b = to * 3,
		sx = v[b]! - v[a]!,
		sz = v[b + 2]! - v[a + 2]!,
		x = at[0] - v[a]!,
		z = at[2] - v[a + 2]!,
		u = Math.max( 0, Math.min( 1, (x * sx + z * sz) / (sx * sx + sz * sz || 1) ) );
	return Math.hypot( sx * u - x, sz * u - z ) <= reach;
}

/*
================
cellShares

A point's three shares of a cell (barycentric), with the cell's area and its
longest and shortest side; null for a cell without width.
================
*/
function cellShares( mesh: NavMesh, cell: number, x: number, z: number ) {
	const v = mesh.vertices,
		a = mesh.cells[cell * 3]! * 3,
		b = mesh.cells[cell * 3 + 1]! * 3,
		c = mesh.cells[cell * 3 + 2]! * 3,
		bx = v[b]! - v[a]!,
		bz = v[b + 2]! - v[a + 2]!,
		cx = v[c]! - v[a]!,
		cz = v[c + 2]! - v[a + 2]!,
		px = x - v[a]!,
		pz = z - v[a + 2]!,
		area = bx * cz - bz * cx;
	if ( Math.abs( area ) < DEGENERATE_AREA ) return null;
	const u = (px * cz - pz * cx) / area,
		w = (bx * pz - bz * px) / area,
		sides = [ Math.hypot( bx, bz ), Math.hypot( cx, cz ), Math.hypot( cx - bx, cz - bz ) ];
	return {
		least: Math.min( u, w, 1 - u - w ),
		area: Math.abs( area ),
		longest: Math.max( ...sides ),
		shortest: Math.min( ...sides )
	};
}

/*
================
cellHolds

Whether an outdoor cell holds a point of a walk.
================
*/
export function cellHolds( mesh: NavMesh, cell: number, x: number, z: number ): boolean {
	const shares = cellShares( mesh, cell, x, z );
	if ( !shares ) return false;
	const highest = shares.area / shares.shortest;
	return shares.least >= -Math.min( HOLD_SHARE, HOLD_UNITS / highest );
}

/*
================
cellTouches

Whether a point lies in a cell or within reach of its rim. An upright face
has no width and no floor to walk on.
================
*/
function cellTouches( mesh: NavMesh, cell: number, at: Point, reach: number ): boolean {
	const shares = cellShares( mesh, cell, at[0], at[2] );
	if ( !shares || shares.area <= shares.longest * TOUCH_UNITS ) return false;
	if ( shares.least >= 0 ) return true;
	const [a, b, c] = [ mesh.cells[cell * 3]!, mesh.cells[cell * 3 + 1]!, mesh.cells[cell * 3 + 2]! ];
	return lineTouches( mesh, a, b, at, reach ) || lineTouches( mesh, b, c, at, reach ) ||
		lineTouches( mesh, c, a, at, reach );
}

/*
================
edgeTouches
================
*/
function edgeTouches( mesh: NavMesh, edge: number, at: Point, reach: number ): boolean {
	return lineTouches( mesh, mesh.edges[edge * EDGE_STRIDE]!, mesh.edges[edge * EDGE_STRIDE + 1]!, at, reach );
}

/*
================
stepsFrom

The cells next to one cell, and whether the edge between stops the step.
================
*/
function stepsFrom( mesh: NavMesh, cell: number ): Step[] {
	const steps: Step[] = [], e = mesh.edges;
	for ( let row = 0; row < e.length; row += EDGE_STRIDE ) {
		const source = e[row + EDGE_SOURCE]!, target = e[row + EDGE_TARGET]!;
		if ( e[row + EDGE_KIND] === OUTLINE_KIND || source !== cell && target !== cell ) continue;
		const outward = source === cell;
		steps.push( {
			cell: outward ? target : source,
			edge: row / EDGE_STRIDE,
			closed: (e[row + EDGE_FLAGS]! & (outward ? BLOCKS_FROM_SOURCE : BLOCKS_FROM_TARGET)) !== 0
		} );
	}
	return steps;
}

/*
================
wayTo

The edges crossed from the first cell of a fan to the one at this index.
================
*/
function wayTo( fan: readonly FanCell[], index: number ): number[] {
	const way: number[] = [];
	for ( let i = index; i > 0; i = fan[i]!.parent ) way.push( fan[i]!.edge );
	return way;
}

/*
================
searchFan

From neighbour to neighbour through the cells that touch the corner, until
one holds the next span. With walls given, a closed edge stops the search
and is noted there.
================
*/
function searchFan(
	mesh: NavMesh,
	owner: number,
	at: Point,
	reach: number,
	holds: ( cell: number ) => boolean,
	walls?: number[]
): { fan: FanCell[]; crossing: CornerCrossing | null; } {
	const fan: FanCell[] = [ { cell: owner, parent: 0, edge: -1 } ];
	for ( let i = 0; i < fan.length; i++ ) {
		for ( const step of stepsFrom( mesh, fan[i]!.cell ) ) {
			if ( walls && step.closed ) {
				walls.push( step.edge );
				continue;
			}
			if ( fan.some( row => row.cell === step.cell ) ) continue;
			if ( holds( step.cell ) ) {
				return { fan, crossing: { cell: step.cell, edges: [ ...wayTo( fan, i ), step.edge ] } };
			}
			if ( cellTouches( mesh, step.cell, at, reach ) ) {
				fan.push( { cell: step.cell, parent: i, edge: step.edge } );
			}
		}
	}
	return { fan, crossing: null };
}

/*
================
crossedOutwards

Whether the walk goes over an outline edge from its cell's side.
================
*/
function crossedOutwards( mesh: NavMesh, row: number, step: WalkStep ): boolean {
	const v = mesh.vertices,
		a = mesh.edges[row]! * 3,
		b = mesh.edges[row + 1]! * 3,
		cell = mesh.edges[row + EDGE_SOURCE]! * 3,
		sx = v[b]! - v[a]!,
		sz = v[b + 2]! - v[a + 2]!;
	let cx = 0, cz = 0;
	for ( let k = 0; k < 3; k++ ) {
		cx += v[mesh.cells[cell + k]! * 3]! / 3;
		cz += v[mesh.cells[cell + k]! * 3 + 2]! / 3;
	}
	const heading = sx * (step.to[2] - step.from[2]) - sz * (step.to[0] - step.from[0]);
	return heading * (sx * (cz - v[a + 2]!) - sz * (cx - v[a]!)) < 0;
}

/*
================
fanExits

The outline edges the walk leaves over at the corner. They belong to a fan's
cells.
================
*/
function fanExits( mesh: NavMesh, fan: readonly FanCell[], at: Point, reach: number, step: WalkStep ): number[] {
	const exits: number[] = [], e = mesh.edges;
	for ( let row = 0; row < e.length; row += EDGE_STRIDE ) {
		if ( e[row + EDGE_KIND] !== OUTLINE_KIND || !fan.some( cell => cell.cell === e[row + EDGE_SOURCE] ) ) continue;
		if ( crossedOutwards( mesh, row, step ) && edgeTouches( mesh, row / EDGE_STRIDE, at, reach ) ) {
			exits.push( row / EDGE_STRIDE );
		}
	}
	return exits;
}

/*
================
cellPastCorner

The cell that holds a chord's next span past the corner at this point, and
the edges crossed there. A way round without a closed edge wins; else the
closed edge on the way stops the walk. With no next cell, the edges it
leaves over or stops at.
================
*/
function cellPastCorner(
	mesh: NavMesh,
	step: WalkStep,
	at: Point,
	reach: number,
	holds: ( cell: number ) => boolean
): CornerCrossing {
	const walls: number[] = [], open = searchFan( mesh, step.owner, at, reach, holds, walls );
	const crossing = open.crossing ?? searchFan( mesh, step.owner, at, reach, holds ).crossing;
	if ( crossing ) return crossing;
	const shut = walls.filter( edge => edgeTouches( mesh, edge, at, reach ) );
	return { cell: null, edges: [ ...fanExits( mesh, open.fan, at, reach, step ), ...shut ] };
}

/*
================
edgeBetween

The internal edge between two neighbouring cells, -1 when the mesh names none.
================
*/
function edgeBetween( mesh: NavMesh, from: number, to: number ): number {
	return stepsFrom( mesh, from ).find( step => step.cell === to )?.edge ?? -1;
}

/*
================
edgeMetAside

Whether the walk changes cell elsewhere than on the edge between the two. The
cell test allows for rounding, so near a corner the change can come a hair
before or after the edge's own cut.
================
*/
function edgeMetAside( mesh: NavMesh, edge: number, step: WalkStep ): boolean {
	const v = mesh.vertices,
		a = mesh.edges[edge * EDGE_STRIDE]! * 3,
		b = mesh.edges[edge * EDGE_STRIDE + 1]! * 3,
		sx = v[b]! - v[a]!,
		sz = v[b + 2]! - v[a + 2]!,
		dx = step.to[0] - step.from[0],
		dz = step.to[2] - step.from[2],
		x = v[a]! - step.from[0],
		z = v[a + 2]! - step.from[2],
		den = dx * sz - dz * sx,
		u = (x * dz - z * dx) / den;
	return Math.abs( (x * sz - z * sx) / den - step.fraction ) > CORNER_TIE_FRACTION || u < 0 || u > 1;
}

/*
================
wentOver

Whether the walk went from cell to cell over this edge before: it is judged
there, not again at a later corner.
================
*/
function wentOver( mesh: NavMesh, passed: readonly number[], edge: number ): boolean {
	const source = mesh.edges[edge * EDGE_STRIDE + EDGE_SOURCE], target = mesh.edges[edge * EDGE_STRIDE + EDGE_TARGET];
	return passed.some( ( cell, i ) =>
		cell === source && passed[i + 1] === target || cell === target && passed[i + 1] === source
	);
}

/*
================
walkOn

Where an outdoor walk goes on when its cell no longer holds it, and the edges
it crosses there that the contact test would not find by itself. With a
neighbour: the edge between, when the walk begins on it or changes over
beside it. Without: past the corner.
================
*/
export function walkOn( mesh: NavMesh, step: WalkStep, holds: ( cell: number ) => boolean ): CornerCrossing {
	if ( step.next !== null ) {
		const edge = edgeBetween( mesh, step.owner, step.next ),
			named = edge >= 0 && (!step.passed.length || edgeMetAside( mesh, edge, step ));
		return { cell: step.next, edges: named ? [ edge ] : [] };
	}
	const { from, to, fraction } = step,
		at = [ from[0] + (to[0] - from[0]) * fraction, 0, from[2] + (to[2] - from[2]) * fraction ] as const;
	let crossing = cellPastCorner( mesh, step, at, TOUCH_UNITS, holds );
	if ( crossing.cell === null && !crossing.edges.length ) {
		// Nothing at all lies here: at a narrow angle the last cell held the
		// walk some way past the corner it left over.
		crossing = cellPastCorner( mesh, step, at, LAG_UNITS, holds );
	}
	return { cell: crossing.cell, edges: crossing.edges.filter( edge => !wentOver( mesh, step.passed, edge ) ) };
}
