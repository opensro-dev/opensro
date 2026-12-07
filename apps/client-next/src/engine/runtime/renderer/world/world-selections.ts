/*
===========================================================================

world-selections.ts - each resident group's selection cache

What the selection walk chose for a group and what picking reads back: a
terrain group's chosen ranges, their indices and seam stitching; an
instanced group's shown placements and their opacity. One map, owned by
the world renderer (world.ts); release and device loss drop entries.

===========================================================================
*/
import type { TerrainRange, WorldGroup } from "@/engine/contracts/scene";
import type { PickBounds } from "@/engine/foundation/rendering/picking";
import { MATRIX_FLOATS } from "./world-groups";

/*
================
SeamRecord

A range's installed seam mask and the eye cell it was validated for.
================
*/
export type SeamRecord = { mask: number; cellX: number; cellZ: number; };

/*
================
GroupSelection
================
*/
export type GroupSelection = {
	indices: Uint32Array;
	indexCount?: number;
	instanceCount?: number;
	instances?: Float32Array;
	opacity?: Float32Array;
	sourceInstances?: Int32Array;
	alphas?: Uint8Array;
	// Placement bounds (undefined for animated meshes), once resolved.
	bounds?: PickBounds;
	boundsResolved?: boolean;
	seams?: Map<number, SeamRecord>;
	// The ranges the eye cell's LOD band selects, the previous cell's (a
	// camera that steps back reuses them), the ranges the group's draw
	// holds, and the scratch the next frustum pass fills.
	lodRanges?: TerrainRange[];
	previousLodRanges?: { cellX: number; cellZ: number; lodKey: number; ranges: TerrainRange[]; };
	lodCellX?: number;
	lodCellZ?: number;
	lodKey?: number;
	chosen?: readonly TerrainRange[];
	scratch?: TerrainRange[];
	cellX?: number;
	cellZ?: number;
	// The view stamp the choice was made for (the terrain frustum cull).
	viewStamp?: number;
};

export type WorldSelections = Map<WorldGroup, GroupSelection>;

/*
================
instanceSelection

The selection cache of an instanced group: the placements it shows and
their opacity. Admission builds it for every new group, a few per frame,
so the first frame of a new scene does not.
================
*/
export function instanceSelection( selections: WorldSelections, group: WorldGroup ): GroupSelection {
	const source = group.geometry.instances!;
	let cache = selections.get( group );
	if ( cache ) return cache;
	const placements = source.length / MATRIX_FLOATS;
	cache = {
		indices: new Uint32Array(),
		instances: new Float32Array( source.length ),
		sourceInstances: new Int32Array( placements ).fill( -1 ),
		alphas: new Uint8Array( placements )
	};
	if ( group.visibility ) cache.opacity = new Float32Array( placements );
	selections.set( group, cache );
	return cache;
}

/*
================
terrainSelection

A terrain group's selection cache, made on first use.
================
*/
export function terrainSelection( selections: WorldSelections, group: WorldGroup ): GroupSelection {
	let cache = selections.get( group );
	if ( cache ) return cache;
	cache = { indices: new Uint32Array( group.geometry.indices.length ), seams: new Map(), viewStamp: -1 };
	selections.set( group, cache );
	return cache;
}
