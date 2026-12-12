/*
===========================================================================

ground-ring.ts - one entity's coloured ground ring

Port-only, custom: an entity whose reference row names a ground ring
(contracts/world.ts EntityGroundRing) has the selection ring's decal
drawn under its drawn pose every frame, in the row's colour and width
(runtime/characters/ground-rings.ts publishes them, the world renderer's
world-decals.ts draws them). Mirrors sun-drop-marker.ts.

===========================================================================
*/
/** A coloured ring under one entity, at the pose it is drawn at this frame. */
export interface GroundRing {
	readonly gid: number;
	readonly pose: { readonly regionId: number; readonly x: number; readonly y: number; readonly z: number; };
	readonly slot: 0 | 1 | 2 | 3;
	readonly tint: readonly [number, number, number];
	readonly size: number;
}
