/*
===========================================================================

sealed-lane.ts - a terrain walker leaving a sealed sunken lane

Some placed objects carry a lane of cells sunk below the terrain with no
exit back to it: the tree skirts (0x61A8, cells at -1.25 under flat ground
at 0; 0x5EA3 near Jangan, 9.6 units under the ground). A terrain walker
standing over such a lane is not on it, but its outline still read as a
wall on the way out, so the client boxed the walker in on most sides while
the server let it walk away, and every server position snapped it back
(#6127). The server's permit is objectnav_collision.go (#4148, #4202):
leaving a sealed sunken lane on the terrain plane is never walled; entry
crossings are unaffected. This module is its client twin.

INFERENCE (as on the server): neither binary is cited for this permit. A
lane with no exit cannot hold a terrain walker natively, because the
native walker never enters it; the permit only undoes the port's wall.

===========================================================================
*/
import type { NavMesh, NavPlacement } from "@/engine/contracts/navigation";
import { navHeight } from "./object-navigation";

// How far the cell under the walker must lie below the walker's own height
// before the lane reads as a sunken artifact rather than the floor at its
// feet (a building floor, a stall counter). Server sealedDeckBelowGradeUnits.
const SEALED_DECK_BELOW_GRADE = 0.5;
// The outline nudge sliver (428300 nudges a walker 0.01u inward); a start
// inside it keeps the nudge rule's walls. Server withinOutlineNudgeMargin.
const NUDGE_MARGIN = 0.019999999552965164;
// Cells one lane walk may visit before it gives up and calls the lane open.
const LANE_VISIT_LIMIT = 65536;
// Edge record stride and fields (object-navigation.ts objectNavigation).
const EDGE_STRIDE = 6;
const EDGE_A = 0;
const EDGE_B = 1;
const EDGE_SRC = 2;
const EDGE_DST = 3;
const EDGE_FLAGS = 4;
const EDGE_GROUP = 5;
// Edge flag bits: 1 blocks src->dst, 2 blocks dst->src, 8 marks a link edge.
const EDGE_BLOCKS_FORWARD = 1;
const EDGE_BLOCKS_BACKWARD = 2;
const EDGE_LINK = 8;

/*
================
cellPlaneAt

The height of the first cell holding the object-local point, as the
server's objectMeshCellPlaneAt walks them.
================
*/
function cellPlaneAt( mesh: NavMesh, x: number, z: number ): number | null {
	for ( let cell = 0; cell < mesh.cells.length / 3; cell++ ) {
		const y = navHeight( mesh, x, z, 0, cell );
		if ( y !== null ) return y;
	}
	return null;
}

/*
================
withinNudgeMargin
================
*/
function withinNudgeMargin( mesh: NavMesh, x: number, z: number ): boolean {
	const e = mesh.edges, v = mesh.vertices;
	for ( let i = 0; i < e.length; i += EDGE_STRIDE ) {
		if ( e[i + EDGE_GROUP] !== 0 || !(e[i + EDGE_FLAGS]! & EDGE_BLOCKS_FORWARD) ) continue;
		const ax = v[e[i + EDGE_A]! * 3]!, az = v[e[i + EDGE_A]! * 3 + 2]!;
		const sx = v[e[i + EDGE_B]! * 3]! - ax, sz = v[e[i + EDGE_B]! * 3 + 2]! - az, lenSq = sx * sx + sz * sz;
		const u = lenSq > 0 ? Math.max( 0, Math.min( 1, ((x - ax) * sx + (z - az) * sz) / lenSq ) ) : 0;
		const dx = x - (ax + sx * u), dz = z - (az + sz * u);
		if ( dx * dx + dz * dz <= NUDGE_MARGIN * NUDGE_MARGIN ) return true;
	}
	return false;
}

/*
================
laneNeighbours

The cells one step from (placement, cell): through internal edges open in
that direction, and across outline link edges into the linked placement.
Returns null when an outline edge with no flags opens the lane to terrain.
================
*/
function laneNeighbours(
	objects: readonly NavPlacement[],
	placement: number,
	cell: number
): [number, number][] | null {
	const p = objects[placement]!, e = p.mesh.edges, next: [number, number][] = [];
	for ( let i = 0; i < e.length; i += EDGE_STRIDE ) {
		const src = e[i + EDGE_SRC]!, dst = e[i + EDGE_DST]!, flags = e[i + EDGE_FLAGS]!;
		if ( e[i + EDGE_GROUP] !== 0 ) {
			if ( src === cell && !(flags & EDGE_BLOCKS_BACKWARD) ) next.push( [ placement, dst ] );
			if ( dst === cell && !(flags & EDGE_BLOCKS_FORWARD) ) next.push( [ placement, src ] );
			continue;
		}
		if ( src !== cell ) continue;
		if ( flags === 0 ) return null;
		if ( !(flags & EDGE_LINK) ) continue;
		const link = p.links?.find( l => l.edge === i / EDGE_STRIDE ), target = link && objects[link.target];
		if ( target ) next.push( [ link.target, target.mesh.edges[link.targetEdge * EDGE_STRIDE + EDGE_SRC]! ] );
	}
	return next;
}

/*
================
laneSealed

Whether no walk from the cell reaches a terrain exit (server
objectLinkedLaneSealed). A reachable link is not itself an exit: the walk
goes on through the linked placement's cells.
================
*/
function laneSealed( objects: readonly NavPlacement[], placement: number, cell: number ): boolean {
	const queue: [number, number][] = [ [ placement, cell ] ], seen = new Set<string>();
	while ( queue.length ) {
		const [at, c] = queue.shift()!, key = `${at}:${c}`;
		if ( seen.has( key ) ) continue;
		seen.add( key );
		if ( seen.size > LANE_VISIT_LIMIT || c < 0 || c >= objects[at]!.mesh.cells.length / 3 ) return false;
		const next = laneNeighbours( objects, at, c );
		if ( !next ) return false;
		queue.push( ...next );
	}
	return true;
}

/*
================
sunkenLaneExit

Whether a terrain walker starting at the object-local point may cross an
outline edge out of the source cell: it stands well above the cell under
its feet, outside the nudge sliver, and the cell's lane has no exit.
================
*/
export function sunkenLaneExit(
	p: NavPlacement,
	objects: readonly NavPlacement[],
	start: readonly number[],
	cell: number
): boolean {
	const plane = cellPlaneAt( p.mesh, start[0]!, start[2]! );
	if ( plane === null || start[1]! - plane <= SEALED_DECK_BELOW_GRADE ) return false;
	if ( withinNudgeMargin( p.mesh, start[0]!, start[2]! ) ) return false;
	const placement = objects.indexOf( p );
	if ( placement < 0 ) return false;
	// Evaluated only on an exit crossing, which most chords never make.
	return laneSealed( objects, placement, cell );
}
