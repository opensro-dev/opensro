/*
===========================================================================

entity-aura.ts - a reference row's aura, read from the world catalog

Port-only, custom: the server may name, on a reference row, an effect
program its entities wear for as long as they stand, and the colour its
particles and meshes are multiplied by (contracts/world.ts EntityAura).
Nothing native carries one; a row without it is native.

The effect is a path inside the effect program bundle, so it is held to
the shape a skill stage's .efp resource has: relative, forward slashes,
no parent step.

===========================================================================
*/
import type { EntityAura } from "@/engine/contracts/world";

// The resource suffix every effect program has (effect-programs.ts).
const EFFECT_SUFFIX = ".efp";
// A path no longer than any reference catalog string.
const MAX_EFFECT_LENGTH = 256;
// Red, green and blue.
const TINT_CHANNELS = 3;
// The most layers one aura keeps.
const MAX_LAYERS = 16;

/*
================
referenceAura

A catalog row's aura field: undefined when absent, else the validated
aura. Throws on any other shape; the catalog is the server's, and a bad
row is a contract fault, not a cosmetic one.
================
*/
export function referenceAura( value: unknown ): EntityAura | undefined {
	if ( value === undefined ) return undefined;
	const row = value as { effect?: unknown; tint?: unknown; layers?: unknown; } | null;
	if ( !row || typeof row !== "object" || !effectPath( row.effect ) || !unitColour( row.tint ) ) {
		throw Error( "Invalid entity reference aura" );
	}
	const aura = { effect: row.effect, tint: [ row.tint[0]!, row.tint[1]!, row.tint[2]! ] as const };
	if ( row.layers === undefined ) return aura;
	if ( !layerList( row.layers ) ) throw Error( "Invalid entity reference aura" );
	return { ...aura, layers: [ ...row.layers ] };
}

/*
================
layerList

Whether value is a non-empty list of layer paths: child names joined by
"/", none empty.
================
*/
function layerList( value: unknown ): value is readonly string[] {
	if ( !Array.isArray( value ) || !value.length || value.length > MAX_LAYERS ) return false;
	return value.every( layer =>
		typeof layer === "string" && layer.length <= MAX_EFFECT_LENGTH && !layer.split( "/" ).includes( "" )
	);
}

/*
================
effectPath

Whether value is a relative .efp path inside the bundle.
================
*/
function effectPath( value: unknown ): value is string {
	if ( typeof value !== "string" || value.length > MAX_EFFECT_LENGTH ) return false;
	if ( !value.endsWith( EFFECT_SUFFIX ) || value.length === EFFECT_SUFFIX.length ) return false;
	if ( value.startsWith( "/" ) || value.includes( "\\" ) || value.includes( ":" ) ) return false;
	return !value.split( "/" ).some( part => part === "" || part === "." || part === ".." );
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
