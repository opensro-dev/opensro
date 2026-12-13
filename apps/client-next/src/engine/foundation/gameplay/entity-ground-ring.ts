/*
===========================================================================

entity-ground-ring.ts - a reference row's ground ring, read from the
world catalog

Port-only, custom: the server may name, on a reference row, a coloured
ring its entities stand on while they live (contracts/world.ts
EntityGroundRing): the selection ring's decal, multiplied by tint and
size world units wide. Nothing native carries one; a row without it is
native.

===========================================================================
*/
import type { EntityGroundRing } from "@/engine/contracts/world";

// Red, green and blue.
const TINT_CHANNELS = 3;
// The native selection ring textures (terrain-interaction.ts selectionTextures).
const RING_SLOTS = 4;
// The widest ring a row may ask for, in world units (the native
// selection ring is 12).
const MAX_RING_SIZE = 200;
// The narrowest: the decal projection divides by the width in float32
// (terrain-interaction.ts selectionDecalGeometry, 2 / size), so a tiny
// width overflows to Infinity and every UV turns nonfinite.
const MIN_RING_SIZE = 1;

/*
================
referenceGroundRing

A catalog row's groundRing field: undefined when absent, else the
validated ring. Throws on any other shape; the catalog is the server's,
and a bad row is a contract fault, not a cosmetic one.
================
*/
export function referenceGroundRing( value: unknown ): EntityGroundRing | undefined {
	if ( value === undefined ) return undefined;
	const row = value as { slot?: unknown; tint?: unknown; size?: unknown; } | null;
	if ( !row || typeof row !== "object" || !unitColour( row.tint ) || !ringSize( row.size ) ) {
		throw Error( "Invalid entity reference ground ring" );
	}
	const slot = row.slot ?? 0;
	if ( !Number.isInteger( slot ) || (slot as number) < 0 || (slot as number) >= RING_SLOTS ) {
		throw Error( "Invalid entity reference ground ring" );
	}
	return { slot: slot as 0 | 1 | 2 | 3, tint: [ row.tint[0]!, row.tint[1]!, row.tint[2]! ], size: row.size };
}

/*
================
unitColour

Whether value is an RGB triple with every channel in [0, 1].
================
*/
function unitColour( value: unknown ): value is readonly number[] {
	if ( !Array.isArray( value ) || value.length !== TINT_CHANNELS ) return false;
	return value.every( v => typeof v === "number" && Number.isFinite( v ) && v >= 0 && v <= 1 );
}

/*
================
ringSize

Whether value is a ring width in [MIN_RING_SIZE, MAX_RING_SIZE].
================
*/
function ringSize( value: unknown ): value is number {
	return typeof value === "number" && Number.isFinite( value ) && value >= MIN_RING_SIZE && value <= MAX_RING_SIZE;
}
