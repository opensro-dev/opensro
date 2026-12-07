/*
===========================================================================

row-streams.ts - a draw group's per-row streams: opacity, point lights,
row states and material appearance

Owns the renderer's row scratch, bounded by the admitted actor count: one
scratch serves every group and frame, because geometry copies its values
synchronously before the next group can overwrite them. Each stream is
written once per group instead of once per primitive.

===========================================================================
*/
import type { CharacterActor, CharacterPrimitive } from "@/engine/contracts/character";
import type { DungeonBlockLight } from "@/engine/contracts/scene";
import { RENDERED_ACTORS } from "@/engine/foundation/animation/character-budget";
import { dungeonPointLight } from "@/engine/foundation/rendering/dungeon-lights";
import { placement } from "@/engine/foundation/rendering/world-math";

// A row's point light: position and the constant term, ambient and the
// linear term, diffuse and the quadratic term.
const POINT_LIGHT_FLOATS = 12;
const LIGHT_POSITION = 0;
const LIGHT_CONSTANT = 3;
const LIGHT_AMBIENT = 4;
const LIGHT_LINEAR = 7;
const LIGHT_DIFFUSE = 8;
const LIGHT_QUADRATIC = 11;
// A position's and a color's words.
const RGB = 3;
// Where a matrix holds its translation.
const TRANSLATION = 12;
// A row's appearance: RGBA color, then a window (scale and offset).
const APPEARANCE_FLOATS = 8;
const COLOR_WORDS = 4;
const WINDOW = 4;
// A neutral appearance's white color and opaque window words.
const NEUTRAL_WORDS = 6;

/*
================
RowStreams

One renderer-owned scratch, bounded by the admitted actor count. Geometry
copies its values synchronously before the next group can overwrite them.
================
*/
export interface RowStreams {
	rowScratch?: Float32Array;
	lightScratch?: Float32Array;
	// One primitive's row states (updateRowStates), ROW_STATE_FLOATS a row.
	glowScratch?: Float32Array;
}

/*
================
fillRowOpacities

Write fading opacities once per group instead of once per primitive. One
scratch serves every group and frame; updateInstances packs these values
synchronously before returning, so later reuse cannot alter queued draws.
================
*/
export function fillRowOpacities(
	streams: RowStreams,
	rows: readonly CharacterActor[],
	opacity: ( actor: CharacterActor ) => number
): Float32Array {
	if ( rows.length > RENDERED_ACTORS ) throw Error( "Character row scratch exceeds actor limit" );
	if ( !streams.rowScratch || streams.rowScratch.length < rows.length ) {
		streams.rowScratch = new Float32Array( rows.length );
	}
	for ( let i = 0; i < rows.length; i++ ) streams.rowScratch[i] = opacity( rows[i]! );
	return streams.rowScratch.subarray( 0, rows.length );
}

/*
================
rowLight

A row's own effect light, or, in its absence, the authored light of its
dungeon block nearest its pose.
================
*/
function rowLight( row: CharacterActor, blocks: readonly (readonly DungeonBlockLight[])[] | undefined ) {
	const pose = row.pose;
	return row.pointLight ?? dungeonPointLight( blocks, row.dungeonBlock, pose.regionId, pose.x, pose.y, pose.z );
}

/*
================
fillRowPointLights

The group's shared point-light stream (position, ambient, diffuse -
twelve floats a row, the attenuation constant/linear/quadratic terms in
the three w components), written once per group instead of once per
primitive. A row's own effect light wins; in its absence a dungeon actor
takes the authored light of its block nearest its pose
(dungeon-lights.ts), as the native dungeon pass binds Light1 per entity.
Same renderer-owned reuse contract as the opacity scratch.
================
*/
export function fillRowPointLights(
	streams: RowStreams,
	rows: readonly CharacterActor[],
	origin: number,
	blocks?: readonly (readonly DungeonBlockLight[])[]
): Float32Array {
	if ( rows.length > RENDERED_ACTORS ) throw Error( "Character row scratch exceeds actor limit" );
	const needed = rows.length * POINT_LIGHT_FLOATS;
	if ( !streams.lightScratch || streams.lightScratch.length < needed ) {
		streams.lightScratch = new Float32Array( needed );
	}
	const lights = streams.lightScratch;
	lights.fill( 0, 0, needed );
	for ( let i = 0; i < rows.length; i++ ) {
		const row = rows[i]!, light = rowLight( row, blocks );
		if ( !light ) continue;
		const pose = light.pose, at = i * POINT_LIGHT_FLOATS;
		const pos = placement( pose.regionId, origin, pose.x, pose.y, pose.z, row.pose.yaw );
		for ( let c = 0; c < RGB; c++ ) {
			lights[at + LIGHT_POSITION + c] = pos[TRANSLATION + c]!;
			lights[at + LIGHT_AMBIENT + c] = light.ambient[c]!;
			lights[at + LIGHT_DIFFUSE + c] = light.diffuse[c]!;
		}
		lights[at + LIGHT_CONSTANT] = light.attenuationConstant ?? 0;
		lights[at + LIGHT_LINEAR] = light.attenuation;
		lights[at + LIGHT_QUADRATIC] = light.attenuationQuadratic ?? 0;
	}
	return lights.subarray( 0, needed );
}

/*
================
frameAppearance

Row i's material-frame color (interpolated unless the frames step) and
window at its time.
================
*/
function frameAppearance(
	frames: NonNullable<CharacterPrimitive["materialFrames"]>,
	time: number,
	appearance: Float32Array,
	i: number
) {
	const count = frames.colors.length / COLOR_WORDS;
	const at = Math.max( 0, Math.min( count - 1, time * frames.fps ) ), index = Math.floor( at );
	const next = Math.min( count - 1, index + 1 ), fraction = frames.sampling === "step" ? 0 : at - index;
	for ( let c = 0; c < COLOR_WORDS; c++ ) {
		appearance[i * APPEARANCE_FLOATS + c] = frames.colors[index * COLOR_WORDS + c]! * (1 - fraction) +
			frames.colors[next * COLOR_WORDS + c]! * fraction;
	}
	const window = frames.windows.subarray( index * WINDOW, index * WINDOW + WINDOW );
	appearance.set( window, i * APPEARANCE_FLOATS + WINDOW );
}

/*
================
writeAppearance

The rows' material-frame colors and windows, tinted; undefined when the
primitive has no appearance stream. Without frames a row is neutral:
white, opaque window, no offset.
================
*/
export function writeAppearance(
	rows: readonly CharacterActor[],
	primitive: CharacterPrimitive,
	appearance: Float32Array | undefined
): Float32Array | undefined {
	if ( !appearance ) return undefined;
	const frames = primitive.materialFrames;
	for ( let i = 0; i < rows.length; i++ ) {
		const at = i * APPEARANCE_FLOATS, tint = rows[i]!.materialTint;
		if ( frames ) frameAppearance( frames, rows[i]!.time, appearance, i );
		else appearance.fill( 1, at, at + NEUTRAL_WORDS ).fill( 0, at + NEUTRAL_WORDS, at + APPEARANCE_FLOATS );
		for ( let c = 0; tint && c < RGB; c++ ) appearance[at + c]! *= tint[c]!;
	}
	return appearance;
}

/*
================
rowStreamBytes

The bytes the scratch holds now.
================
*/
export function rowStreamBytes( streams: RowStreams ): number {
	return (streams.rowScratch?.byteLength ?? 0) + (streams.lightScratch?.byteLength ?? 0) +
		(streams.glowScratch?.byteLength ?? 0);
}

/*
================
clearRowStreams
================
*/
export function clearRowStreams( streams: RowStreams ) {
	streams.rowScratch = streams.lightScratch = streams.glowScratch = undefined;
}
