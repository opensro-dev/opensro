/*
===========================================================================

entity-aura.ts - a reference row's permanent aura, read from the world
catalog

Port-only, custom: the server may name, on a reference row, a permanent
effect resource and RGB tint looped on its entities (contracts/world.ts
EntityAura). Nothing native carries one; a row without it is native.

===========================================================================
*/
import type { EntityAura } from "@/engine/contracts/world";

const COLOUR_CHANNELS = 3;
const MAX_EFFECT_LENGTH = 160;

/*
================
referenceAura

A catalog row's aura field: undefined when absent, else the validated
effect and tint. Throws on any other shape.
================
*/
export function referenceAura( value: unknown ): EntityAura | undefined {
	if ( value === undefined ) return undefined;
	const row = value as { effect?: unknown; tint?: unknown; } | null;
	if (
		!row || typeof row !== "object" || typeof row.effect !== "string" ||
		row.effect.trim() === "" || row.effect.length > MAX_EFFECT_LENGTH || !unitColour( row.tint )
	) {
		throw Error( "Invalid entity reference aura" );
	}
	return { effect: row.effect, tint: [ row.tint[0]!, row.tint[1]!, row.tint[2]! ] };
}

/*
================
unitColour

Whether value is an RGB triple with every channel in [0, 1].
================
*/
function unitColour( value: unknown ): value is readonly number[] {
	if ( !Array.isArray( value ) || value.length !== COLOUR_CHANNELS ) return false;
	return value.every( v => typeof v === "number" && Number.isFinite( v ) && v >= 0 && v <= 1 );
}
