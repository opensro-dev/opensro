/*
===========================================================================

character-modifiers.ts - a batch's material clocks on its draws

Applies the batch's material clocks (equipment glow, colors, texture
motion, pulse) to one primitive's draw. A glow on actor rows in a batch
with room for more than one actor is read per row from the row states; a
one-row batch keeps it in its material uniform, as every batch did before.

===========================================================================
*/
import { characterRowGlow } from "@/engine/foundation/animation/character-budget";
import { ROW_STATE_FLOATS } from "@/engine/foundation/rendering/geometry-instances";
import type { GeometryCommands, GeometryDraw } from "../internal/gpu-contract";
import type { GroupFrame, MaterialClocks } from "./character-types";
import type { RowStreams } from "./row-streams";

// The glow draws only at or below this crowd fraction (the batch key's
// glow bit, batch-plan.ts).
const GLOW_CROWD_FRACTION = .5;
// A row state's words: glow RGB and a pad, then the glow UV and two pads.
const GLOW_COLOR = 0;
const GLOW_PAD = 3;
const GLOW_UV = 4;
const GLOW_TAIL = 6;

type Clock = NonNullable<GroupFrame["modifierClocks"]>[number];

/*
================
rowGlow

Whether primitive p's draw reads its glow colour and UV per row: a glow
on actor rows in a batch with room for more than one actor.
characterBatchBytes charges the row states by the same rule.
================
*/
export function rowGlow( group: GroupFrame, p: number ): boolean {
	return group.capacity > 1 && characterRowGlow( group.model.primitives[p]! );
}

/*
================
glowEnabled

The batch's glow draws (its key's glow bit): not fading, and the first
row within the level of detail that draws it (every row is, by the key).
================
*/
export function glowEnabled( group: GroupFrame ): boolean {
	return !group.fading && (group.rows[0]!.animationLod?.fraction ?? 0) <= GLOW_CROWD_FRACTION;
}

/*
================
createCharacterModifiers
================
*/
export function createCharacterModifiers( rowStreams: RowStreams, materialClocks: MaterialClocks ) {
	/*
	================
	writeRowGlows

	Each row's own glow colour and UV (its material clock) into the draw's
	row states. One scratch serves every draw; updateRowStates copies it.
	The key's modifier term admits only actors with clocks.
	================
	*/
	function writeRowGlows( geometry: GeometryCommands, group: GroupFrame, draw: GeometryDraw, p: number ) {
		const { rows } = group, needed = rows.length * ROW_STATE_FLOATS;
		if ( !rowStreams.glowScratch || rowStreams.glowScratch.length < needed ) {
			rowStreams.glowScratch = new Float32Array( group.capacity * ROW_STATE_FLOATS );
		}
		const states = rowStreams.glowScratch;
		for ( let i = 0; i < rows.length; i++ ) {
			const glow = materialClocks.get( rows[i]! )?.[p]?.glow, at = i * ROW_STATE_FLOATS;
			if ( !glow ) throw Error( "Missing row glow clock" );
			states[at + GLOW_COLOR] = glow.color[0]!;
			states[at + GLOW_COLOR + 1] = glow.color[1]!;
			states[at + GLOW_COLOR + 2] = glow.color[2]!;
			states[at + GLOW_PAD] = 0;
			states[at + GLOW_UV] = glow.uv[0]!;
			states[at + GLOW_UV + 1] = glow.uv[1]!;
			states[at + GLOW_TAIL] = states[at + GLOW_TAIL + 1] = 0;
		}
		geometry.updateRowStates( draw, states.subarray( 0, needed ) );
	}

	/*
	================
	updateGlow

	The batch's equipment glow: per row, or in the material uniform.
	================
	*/
	function updateGlow(
		geometry: GeometryCommands,
		group: GroupFrame,
		draw: GeometryDraw,
		index: number,
		clock: Clock
	) {
		const glow = group.model.primitives[index]!.equipmentGlow;
		if ( !glow || !clock?.glow ) return;
		if ( rowGlow( group, index ) ) {
			writeRowGlows( geometry, group, draw, index );
			return;
		}
		const { color, uv } = clock.glow;
		geometry.updateEquipmentGlow( draw, color, uv, glow.gain, glow.alphaTest, glowEnabled( group ) );
	}

	return {
		/*
		================
		updateModifiers

		Apply the batch's material clocks (glow, colors, texture motion,
		pulse) to one primitive's draw. initial forces every clocked value.
		================
		*/
		updateModifiers(
			geometry: GeometryCommands,
			group: GroupFrame,
			draw: GeometryDraw,
			index: number,
			initial = false
		) {
			const clock = group.modifierClocks?.[index];
			if ( !clock ) return;
			updateGlow( geometry, group, draw, index, clock );
			if ( clock.colors ) {
				for ( const color of clock.colors ) geometry.updateMaterialColors( draw, color.rgb, color.flags );
			}
			if ( clock.color && (initial || clock.colorChanged) ) {
				geometry.updateMaterialColors( draw, clock.color.rgb, clock.flags );
			}
			if ( clock.texture && (initial || clock.textureChanged) ) {
				geometry.updateTextureTransform( draw, clock.texture.matrix );
			}
			if ( clock.pulse && (initial || clock.pulseChanged) ) {
				geometry.updateTextureFactor( draw, clock.pulse.factor );
			}
		}
	};
}

export type CharacterModifiers = ReturnType<typeof createCharacterModifiers>;
