/*
===========================================================================

footprint.ts - one world-owned footprint decal

A footprint the world leaves where an actual animated toe socket met
the ground: its pose, which foot made it, the surface it shows on and
when it started. characters/footprints.ts owns the set; the renderer
draws the decals.

===========================================================================
*/
export interface Footprint {
	readonly id: number;
	readonly pose: { readonly regionId: number; readonly x: number; readonly y: number; readonly z: number; };
	readonly yaw: number;
	readonly right: boolean;
	readonly surface: "SAND" | "SNOW";
	readonly started: number;
}
