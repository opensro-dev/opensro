/*
===========================================================================

world-material.ts - native world material inputs to the renderer contract

Static and animated world objects share the BMT draw policy. The published
resource projection represents an authored material without a texture as
null; the renderer represents that same state with an absent texture.

===========================================================================
*/
import type { WorldMaterial } from "@/engine/contracts/scene";

/*
================
WorldObjectMaterialSource
================
*/
export interface WorldObjectMaterialSource {
	readonly flags: number;
	readonly colors: { readonly diffuse: [number, number, number, number]; };
	readonly texturePublicPath?: string | null;
}

// A5C510/A5C930 -> AAE3E0: the native draw state uses ALPHAREF=128.
// A GLB's PBR cutoff and doubleSided are export hints, not this contract.
// Static and animated world objects must enter the same material policy.
/*
================
worldObjectMaterial
================
*/
export function worldObjectMaterial( mat: WorldObjectMaterialSource ): WorldMaterial {
	const skip = !!(mat.flags & 0x10000000), alpha = !skip && !!(mat.flags & 0x200) && !(mat.flags & 0x20000000);
	return {
		objectFade: true,
		fadeAlphaOnly: !!(mat.flags & 0x40000000),
		texture: mat.texturePublicPath ?? undefined,
		color: mat.colors.diffuse,
		alphaCutoff: alpha ? 128 / 255 : 0,
		blend: false,
		doubleSided: !skip && !!(mat.flags & 1),
		stageFactor: mat.flags & 8 ? 1 : 2,
		objectLight: 0.6,
		unlit: !!(mat.flags & 8)
	};
}

/*
================
dungeonLightmapStates

The states a dungeon room mesh with a BMS lightmap adds to its material:
the lightmap on stage 1 (MODULATE2X, CCompoundObj +0x260) and no vertex
light, oD0 = 1 (vss0.c NOLIGHT, which the lightmap draw 0xA5BF90 selects).

A BSR material modifier's stage 0 (MODULATE2X of DIFFUSE and TEXTURE in
every Flame Mountain room) therefore doubles the texture at full strength,
not scaled by the object's vertex light. Inferred: the per-object lightmap
draw 0xA5C930 applies modifiers but picks its light mode per object, and
which of the two draws a dungeon room takes is not traced; a native capture
of a Flame Mountain hall measures 4 x texture x lightmap, which only
oD0 = 1 gives (research/findings/flame-mountain-dark-halls.md).
================
*/
export function dungeonLightmapStates( lightmap: string ): Pick<WorldMaterial, "objectLightmap" | "unlit"> {
	return { objectLightmap: lightmap, unlit: true };
}
