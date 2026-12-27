/*
===========================================================================

corner-crossing.ts - how an outdoor walk passes a corner of an object mesh

A chord through a mesh corner, exact to rounding, cuts slivers from the
cells between that are too short to own a span: the cells before and after
share no edge. The walk goes on through the cells that touch the corner, and
the edges it crosses there are judged like every crossed edge
(object-navigation.ts navContactDetail). Same rule as the server's
object_surface_path.go cellPastCorner. A dungeon walk that finds no next cell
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
export interface CornerCrossing {
	/** The cell that holds the next span; null when the chord left the mesh here. */
	readonly cell: number | null;
	/** The edge rows crossed in the corner. */
	readonly edges: readonly number[];
}

const EDGE_STRIDE = 6, EDGE_SOURCE = 2, EDGE_TARGET = 3, EDGE_FLAGS = 4, EDGE_KIND = 5;
const OUTLINE_KIND = 0;
const BLOCKS_FROM_SOURCE = 2, BLOCKS_FROM_TARGET = 1;
// How close an edge passes to a crossing it takes part in: rounding, never a real distance.
const TOUCH_UNITS = 1e-4;
// The share of a cell's size within which a point still touches it.
const TOUCH_SHARE = 1e-4;
const DEGENERATE_AREA = 1e-9;

/*
================
cellTouches
================
*/
function cellTouches( mesh: NavMesh, cell: number, at: Point ): boolean {
	const v = mesh.vertices,
		a = mesh.cells[cell * 3]! * 3,
		b = mesh.cells[cell * 3 + 1]! * 3,
		c = mesh.cells[cell * 3 + 2]! * 3,
		bx = v[b]! - v[a]!,
		bz = v[b + 2]! - v[a + 2]!,
		cx = v[c]! - v[a]!,
		cz = v[c + 2]! - v[a + 2]!,
		x = at[0] - v[a]!,
		z = at[2] - v[a + 2]!,
		area = bx * cz - bz * cx;
	if ( Math.abs( area ) < DEGENERATE_AREA ) return false;
	const u = (x * cz - z * cx) / area, w = (bx * z - bz * x) / area;
	return u >= -TOUCH_SHARE && w >= -TOUCH_SHARE && 1 - u - w >= -TOUCH_SHARE;
}

/*
================
edgeTouches
================
*/
function edgeTouches( mesh: NavMesh, edge: number, at: Point ): boolean {
	const v = mesh.vertices,
		a = mesh.edges[edge * EDGE_STRIDE]! * 3,
		b = mesh.edges[edge * EDGE_STRIDE + 1]! * 3,
		sx = v[b]! - v[a]!,
		sz = v[b + 2]! - v[a + 2]!,
		x = at[0] - v[a]!,
		z = at[2] - v[a + 2]!,
		u = Math.max( 0, Math.min( 1, (x * sx + z * sz) / (sx * sx + sz * sz || 1) ) );
	return Math.hypot( sx * u - x, sz * u - z ) <= TOUCH_UNITS;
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
			if ( cellTouches( mesh, step.cell, at ) ) fan.push( { cell: step.cell, parent: i, edge: step.edge } );
		}
	}
	return { fan, crossing: null };
}

/*
================
fanExits

The outline edges at the corner that belong to a fan's cells.
================
*/
function fanExits( mesh: NavMesh, fan: readonly FanCell[], at: Point ): number[] {
	const exits: number[] = [], e = mesh.edges;
	for ( let row = 0; row < e.length; row += EDGE_STRIDE ) {
		if ( e[row + EDGE_KIND] !== OUTLINE_KIND || !fan.some( cell => cell.cell === e[row + EDGE_SOURCE] ) ) continue;
		if ( edgeTouches( mesh, row / EDGE_STRIDE, at ) ) exits.push( row / EDGE_STRIDE );
	}
	return exits;
}

/*
================
cellPastCorner

The cell that holds a chord's next span past the corner at this point, and
the edges crossed there. A way round without a closed edge wins; else the
closed edge on the way stops the walk.
================
*/
export function cellPastCorner(
	mesh: NavMesh,
	owner: number,
	at: Point,
	holds: ( cell: number ) => boolean
): CornerCrossing {
	const walls: number[] = [], open = searchFan( mesh, owner, at, holds, walls );
	const crossing = open.crossing ?? searchFan( mesh, owner, at, holds ).crossing;
	if ( crossing ) return crossing;
	const exits = fanExits( mesh, open.fan, at );
	return { cell: null, edges: exits.length ? exits : walls.filter( edge => edgeTouches( mesh, edge, at ) ) };
}
