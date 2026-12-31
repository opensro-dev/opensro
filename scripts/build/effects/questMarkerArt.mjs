/*
===========================================================================

questMarkerArt.mjs - the coloured quest marker art the asset build owns

Port-only. The v1.696 client draws its NPC quest markers with coloured
models the v1.150 tree lacks (later-native, v1.696): "?" quest_mark_* and
"!" ex_mark_* in yellow, blue, grey and red (skilleffectset_5000.txt rows
4983-4988), each one npc/*.efp program over neutral grey textures. The
variant layer quest_marker_import.py lays them; this module names them
for the skill-stage model build and owns the two colours v1.696 never
authored (port-only, custom): purple (weekly) and orange (seasonal).

A derived colour is not a file. Its program is the v1.696 blue or yellow
program with every diffuse colour turned by a fixed hue (saturation,
value and alpha kept); its model row reuses the base model's GLB with the
particle modifiers pointed at the derived program. Both carry port_
names, so no reader mistakes them for retail resources.

The browser's Experimental "Quest marker colours" option picks among
these (foundation/gameplay/quest-marker-art.ts); off, the native v1.150
scrolls draw and none of this is read.

===========================================================================
*/

import { normalizeAssetPath } from "../shared/assetPaths.mjs";

// The v1.696 marker models: "?" (quest_mark) and "!" (ex_mark) in the
// four authored colours, yellow, blue, grey and red.
export const QUEST_MARKER_MODELS = Object.freeze(
	[ "quest_mark", "ex_mark" ].flatMap( glyph =>
		[ "y", "b", "g", "r" ].map( colour => `res/etc/${glyph}_${colour}.bsr` )
	)
);

// Degrees on the colour wheel: blue (198) to purple (278), yellow (50)
// to orange (28).
const HUE_TO_PURPLE = 80;
const HUE_TO_ORANGE = -22;
const DEGREES = 360;
const SEXTANT_DEGREES = 60;
const CHANNEL_MAX = 255;

// The colours v1.696 never authored: weekly purple from the blue, and
// seasonal orange from the yellow, for both glyphs.
export const DERIVED_QUEST_MARKERS = Object.freeze( [
	derived( "quest_mark", "question_mark", "b", "p", HUE_TO_PURPLE ),
	derived( "ex_mark", "ex_mark", "b", "p", HUE_TO_PURPLE ),
	derived( "quest_mark", "question_mark", "y", "o", HUE_TO_ORANGE ),
	derived( "ex_mark", "ex_mark", "y", "o", HUE_TO_ORANGE )
].map( row => Object.freeze( row ) ) );

const DERIVED_EFFECTS = new Set( DERIVED_QUEST_MARKERS.map( row => row.effect ) );
const DERIVED_MODELS = new Set( DERIVED_QUEST_MARKERS.map( row => row.model ) );

/*
================
derived

One derived marker: its model and program names, and the v1.696 model
and program it recolours.
================
*/
function derived( model, program, from, to, hueShift ) {
	return {
		model: `res/etc/port_${model}_${to}.bsr`,
		base: `res/etc/${model}_${from}.bsr`,
		effect: `npc/port_${program}_${to}.efp`,
		source: `npc/${program}_${from}.efp`,
		hueShift
	};
}

/*
================
isDerivedQuestMarkerEffect

Whether an effect path names a derived program, which no archive holds.
================
*/
export function isDerivedQuestMarkerEffect( effectPath ) {
	return DERIVED_EFFECTS.has( normalizeAssetPath( effectPath ) );
}

/*
================
isDerivedQuestMarkerModel
================
*/
export function isDerivedQuestMarkerModel( bsr ) {
	return DERIVED_MODELS.has( normalizeAssetPath( bsr ) );
}

/*
================
shiftHue

An [r, g, b, a] colour turned by degrees on the hue circle. Saturation,
value and alpha stay; a grey has no hue and is returned as it is.
================
*/
export function shiftHue( colour, degrees ) {
	const [r, g, b, a] = colour;
	const max = Math.max( r, g, b );
	const delta = max - Math.min( r, g, b );
	if ( delta === 0 ) return [ r, g, b, a ];
	const sextant = max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
	const hue = ((sextant * SEXTANT_DEGREES + degrees) % DEGREES + DEGREES) % DEGREES;
	const channel = ( n ) => {
		const k = (n + hue / SEXTANT_DEGREES) % 6;
		return Math.round( max - delta * Math.max( 0, Math.min( k, 4 - k, 1 ) ) );
	};
	return [ channel( 5 ), channel( 3 ), channel( 1 ), a ].map( v => Math.min( CHANNEL_MAX, v ) );
}

/*
================
mapEffectColours

A copy of a parsed program with recolour applied to every diffuse colour
site: the DiffuseGraph controllers' keys, the BlendDiffuseGraph
parameters' keys and the FrameDiffuse samples (SetGraphDiffuse). Nothing
else moves.
================
*/
export function mapEffectColours( effect, recolour ) {
	const turn = ( points ) => points.map( point => ({ ...point, value: recolour( point.value ) }) );
	const walk = ( value ) => {
		if ( Array.isArray( value ) ) return value.map( walk );
		if ( !value || typeof value !== "object" ) return value;
		const copy = Object.fromEntries( Object.entries( value ).map( ( [key, child] ) => [ key, walk( child ) ] ) );
		if ( copy.name === "DiffuseGraph" ) copy.diffuse = { ...copy.diffuse, points: turn( copy.diffuse.points ) };
		if ( copy.kind === "BlendDiffuseGraph" ) copy.value = { ...copy.value, points: turn( copy.value.points ) };
		if ( copy.kind === "FrameDiffuse" ) copy.value = copy.value.map( colour => recolour( colour ) );
		return copy;
	};
	return walk( effect );
}

/*
================
recolorEffectProgram

A copy of a parsed program with every diffuse colour turned by degrees.
================
*/
export function recolorEffectProgram( effect, degrees ) {
	return mapEffectColours( effect, colour => shiftHue( colour, degrees ) );
}

/*
================
derivedQuestMarkerModels

The derived model rows for a built skill-stage manifest's models: each
reuses its base row (GLB, clips, bindings) with the particle modifiers
pointed at the derived program. A base the build could not make yields
no row.
================
*/
export function derivedQuestMarkerModels( models ) {
	const rows = {};
	for ( const row of DERIVED_QUEST_MARKERS ) {
		const base = models[row.base];
		if ( !base?.glb || base.error ) continue;
		const names = ( entry ) => normalizeAssetPath( entry.effectPath ) === row.source;
		const modifiers = base.particleModifiers ?? [];
		// A base that never names the source would publish the base colour
		// under the derived name.
		if ( !modifiers.some( modifier => modifier.entries.some( names ) ) ) {
			throw Error( `[quest-markers] ${row.base} names no ${row.source}` );
		}
		rows[row.model] = {
			...base,
			bsr: row.model,
			particleModifiers: modifiers.map( modifier => ({
				...modifier,
				entries: modifier.entries.map( entry => names( entry ) ? { ...entry, effectPath: row.effect } : entry )
			}) )
		};
	}
	return rows;
}

/*
================
derivedQuestMarkerPrograms

The derived programs a build's references name, each recoloured from
its base program as the build parsed it. A referenced derived program
whose base was not built refuses: the base model's row names that base,
so its absence is a broken closure, not a missing colour.
================
*/
export function derivedQuestMarkerPrograms( references, effects ) {
	const wanted = new Set( references.map( normalizeAssetPath ) );
	const programs = {};
	for ( const row of DERIVED_QUEST_MARKERS ) {
		if ( !wanted.has( row.effect ) ) continue;
		const base = effects[row.source];
		if ( !base ) throw Error( `[quest-markers] ${row.effect} has no built source program ${row.source}` );
		programs[row.effect] = { source: row.source, effect: recolorEffectProgram( base, row.hueShift ) };
	}
	return programs;
}
