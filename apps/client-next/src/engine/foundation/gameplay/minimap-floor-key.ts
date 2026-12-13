/*
===========================================================================

minimap-floor-key.ts - the shared cell key for dungeon floor lookups

The UI asks the simulation worker which DOF floor a pose sits on, then
looks the answer up by a pose sampled frames later. An exact-float key
misses whenever the entity has walked since the query, so dungeon minimap
markers vanished for as long as anything moved. Both sides instead key a
pose by the coarse cell it falls in; the worker resolves the floor at the
queried pose itself, so a cell's answer is its first querier's floor.

A pose that has just crossed into a cell nobody has asked about yet is
answered from the neighbouring cells (#6328): the cell it came from is one
of them, and it is still in the worker's last answer, so the marker keeps
its floor through the round trip instead of blinking out for a frame.

===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";

// Floor volumes are room-sized; cells this wide keep a walking entity's
// key stable across the worker round trip without straddling rooms often.
export const MINIMAP_FLOOR_CELL_XZ = 16;
export const MINIMAP_FLOOR_CELL_Y = 8;

// The 26 cells around a cell, the face neighbours first: a walker crosses
// one cell line far more often than an edge or a corner. A neighbouring
// cell reaches at most 16 units up or down, far inside any two floors' gap
// (a stacked cave's floors are 140 apart), so it never lends another
// floor's answer.
const NEIGHBOUR_CELLS: readonly (readonly [number, number, number])[] = [
	[ -1, 0, 0 ],
	[ 0, -1, 0 ],
	[ 0, 0, -1 ],
	[ 0, 0, 1 ],
	[ 0, 1, 0 ],
	[ 1, 0, 0 ],
	[ -1, -1, 0 ],
	[ -1, 0, -1 ],
	[ -1, 0, 1 ],
	[ -1, 1, 0 ],
	[ 0, -1, -1 ],
	[ 0, -1, 1 ],
	[ 0, 1, -1 ],
	[ 0, 1, 1 ],
	[ 1, -1, 0 ],
	[ 1, 0, -1 ],
	[ 1, 0, 1 ],
	[ 1, 1, 0 ],
	[ -1, -1, -1 ],
	[ -1, -1, 1 ],
	[ -1, 1, -1 ],
	[ -1, 1, 1 ],
	[ 1, -1, -1 ],
	[ 1, -1, 1 ],
	[ 1, 1, -1 ],
	[ 1, 1, 1 ]
] as const;

/*
================
minimapPoseKey
================
*/
export function minimapPoseKey( p: Pick<Pose, "regionId" | "x" | "y" | "z"> ): string {
	return cellKey(
		p.regionId,
		Math.floor( p.x / MINIMAP_FLOOR_CELL_XZ ),
		Math.floor( p.y / MINIMAP_FLOOR_CELL_Y ),
		Math.floor( p.z / MINIMAP_FLOOR_CELL_XZ )
	);
}

/*
================
cellKey
================
*/
function cellKey( regionId: number, x: number, y: number, z: number ): string {
	return regionId + ":" + x + ":" + y + ":" + z;
}

/*
================
minimapFloorAt

The floor the worker answered for a pose's cell, or, while that cell
awaits its answer, the first answered neighbouring cell's; undefined when
nothing near the pose was answered.
================
*/
export function minimapFloorAt(
	floors: Readonly<Record<string, number | undefined>> | undefined,
	p: Pick<Pose, "regionId" | "x" | "y" | "z">
): number | undefined {
	if ( !floors ) return undefined;
	const x = Math.floor( p.x / MINIMAP_FLOOR_CELL_XZ ),
		y = Math.floor( p.y / MINIMAP_FLOOR_CELL_Y ),
		z = Math.floor( p.z / MINIMAP_FLOOR_CELL_XZ ),
		own = floors[cellKey( p.regionId, x, y, z )];
	if ( own !== undefined ) return own;
	for ( const [dx, dy, dz] of NEIGHBOUR_CELLS ) {
		const floor = floors[cellKey( p.regionId, x + dx, y + dy, z + dz )];
		if ( floor !== undefined ) return floor;
	}
	return undefined;
}
