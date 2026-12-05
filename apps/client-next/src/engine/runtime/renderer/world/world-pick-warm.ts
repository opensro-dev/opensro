/*
===========================================================================

world-pick-warm.ts - a group's picking data, prepared while it is admitted

Picking reads a texture's alpha mask and a geometry's bounds and blocks.
Building them belongs to the bounded admission work, not to the first
hover over a resident object: a first nameplate hover would otherwise
read texture alpha back or scan the scene's vertex buffers.

===========================================================================
*/
import type { WorldGroup } from "@/engine/contracts/scene";
import { blendAdds } from "@/engine/foundation/rendering/blend-state";
import { geometryPickBlocks, geometryPickBounds, type PickBounds } from "@/engine/foundation/rendering/picking";
import type { WorldImages } from "./world-images";

/*
================
PickWarmPorts

The images whose alpha masks picking reads, and the bounds and block
caches it reads, keyed by positions and by group.
================
*/
export type PickWarmPorts = {
	images: WorldImages;
	pickBounds: WeakMap<Float32Array, PickBounds>;
	pickBlocks: WeakMap<WorldGroup, Float64Array>;
};

/*
================
warmPickMasks

The alpha masks of group's textures, animated frames included. Sky,
lightmapped and additive groups are never picked through their alpha.
================
*/
function warmPickMasks( ports: PickWarmPorts, group: WorldGroup, paths: readonly string[] ) {
	if ( group.material.sky || group.material.lightmap || blendAdds( group.material ) ) return;
	for ( const path of paths ) {
		const texture = ports.images.source( path );
		if ( texture && ports.images.canPick( texture ) ) ports.images.pickMask( texture );
	}
}

/*
================
warmPickBounds

Immutable pick bounds, and the blocks of a group without terrain ranges.
A skinned group is picked through its pose, never these.
================
*/
function warmPickBounds( ports: PickWarmPorts, group: WorldGroup ) {
	const geometry = group.geometry;
	if ( geometry.bones ) return;
	if ( !ports.pickBounds.has( geometry.positions ) ) {
		ports.pickBounds.set( geometry.positions, geometryPickBounds( geometry.positions ) );
	}
	if ( !group.ranges && !ports.pickBlocks.has( group ) ) {
		ports.pickBlocks.set( group, geometryPickBlocks( geometry ) );
	}
}

/*
================
warmPicking

Everything picking reads of group, whose textures are paths.
================
*/
export function warmPicking( ports: PickWarmPorts, group: WorldGroup, paths: readonly string[] ) {
	warmPickMasks( ports, group, paths );
	warmPickBounds( ports, group );
}
