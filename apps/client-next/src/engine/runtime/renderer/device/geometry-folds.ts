/*
===========================================================================

geometry-folds.ts - the geometry fragment shader with settled inputs folded

One fragment shader (pipelines.ts shadeGeometry) shades every geometry draw:
terrain, scenery, characters, water, sky, reflections, equipment glow. Most
of a screen is terrain and scenery, which use few of its paths, yet every
pixel evaluated all of them. On an Apple M3 at 3024x1430 that was most of
the GPU's frame.

A fold is that same shader text with the material inputs a kind of draw
never varies written as constants, so the compiler removes the paths they
switch off. There is no second copy of the shading to keep in step.

A draw takes a fold only when its own packed material uniform holds exactly
the fold's words (foldOf), and only when nothing rewrites them after upload:
updateMaterialColors, updateTextureFactor and updateTextureTransform write
words no fold names, and updateEquipmentGlow reaches character draws, which
never fold. Any other draw keeps the whole shader.

Only the fragment stage folds. Terrain, its overlays and its lightmap draw
the same ground at equal depth, so all of them keep one vertex shader.

===========================================================================
*/
import {
	type BlendPair,
	D3DBLEND_INVSRCALPHA,
	D3DBLEND_SRCALPHA,
	D3DBLEND_SRCCOLOR,
	D3DBLEND_ZERO
} from "@/engine/foundation/rendering/blend-state";
import type { Geometry } from "@/engine/contracts/geometry";
import type { GeometryPipelineState } from "./pipelines";

/*
================
GeometryFold

"ground" is a terrain texture layer, "ground-light" the terrain lightmap
pass, "scenery" a static world object without a texture stage, second
image or fog of its own.
================
*/
export type GeometryFold = "ground" | "ground-light" | "scenery";

/*
================
FoldedWord

One material input: its name in the shader, its word in the packed uniform
(geometry-material.ts packMaterial) and the value a folding draw holds
there. literal is what the shader reads instead, when that is not value.
A live word must match too, but the shader still reads it.
================
*/
export interface FoldedWord {
	readonly input: string;
	readonly word: number;
	readonly value: number;
	readonly literal?: number;
	readonly live?: boolean;
}

// Where shadeGeometry begins and ends in the geometry shader's text.
const SHADE_BEGIN = "fn shadeGeometry(";
const SHADE_END = "\n}\n";
// The water clip's switch. It is set only in the reflection's own pass,
// whose draws never fold (geometry-bindings.ts reflectedDraw).
const WATER_CLIP_INPUT = "waterPass.plane.w";
// D3DCMP_GREATEREQUAL and D3DCMP_ALWAYS. Every alpha is at least a cutoff of
// 0, so the pair (cutoff 0, GREATEREQUAL) always passes.
const COMPARE_GREATER_EQUAL = 7;
const COMPARE_ALWAYS = 8;

// The blends the folded passes draw with: a texture layer or a fading object
// over the frame, and the lightmap multiplied into it.
const ALPHA_BLEND: BlendPair = { source: D3DBLEND_SRCALPHA, destination: D3DBLEND_INVSRCALPHA };
const LIGHTMAP_BLEND: BlendPair = { source: D3DBLEND_ZERO, destination: D3DBLEND_SRCCOLOR };
// No terrain lightmap, water, sky, own fog, reflection, equipment glow,
// texture stage, object lightmap or second texture.
const PLAIN_SURFACE: readonly FoldedWord[] = [
	{ input: "skin.z", word: 10, value: 0 },
	{ input: "skin.w", word: 11, value: 0 },
	{ input: "policy.y", word: 21, value: 0 },
	{ input: "reflection.x", word: 44, value: 0 },
	{ input: "reflection.w", word: 47, value: 0 },
	{ input: "equipmentColor.w", word: 51, value: 0 },
	{ input: "stage.x", word: 56, value: 0 },
	{ input: "stagePolicy.z", word: 62, value: 0 },
	{ input: "multiTex.x", word: 68, value: 0 }
];
// Unlit, never fading, with no alpha test to fail.
const GROUND_SURFACE: readonly FoldedWord[] = [
	...PLAIN_SURFACE,
	{ input: "options.x", word: 4, value: 0 },
	{ input: "options.y", word: 5, value: 1 },
	{ input: "options.w", word: 7, value: 1 },
	{ input: "lighting.y", word: 17, value: 0 },
	{ input: "lighting.z", word: 18, value: 0 },
	{ input: "policy.x", word: 20, value: 0 },
	{ input: "policy.w", word: 23, value: 0 },
	{ input: "reflection.y", word: 45, value: COMPARE_GREATER_EQUAL, literal: COMPARE_ALWAYS }
];
const FOLDS: Readonly<Record<GeometryFold, readonly FoldedWord[]>> = {
	"ground": [
		...GROUND_SURFACE,
		{ input: "options.z", word: 6, value: 1 },
		{ input: "skin.y", word: 9, value: 0 }
	],
	"ground-light": [
		...GROUND_SURFACE,
		{ input: "options.z", word: 6, value: 0 },
		{ input: "skin.y", word: 9, value: 1 }
	],
	"scenery": [
		...PLAIN_SURFACE,
		// Folding it moved some pixels by one 8-bit step on an AMD RDNA 2 (#7008).
		{ input: "options.z", word: 6, value: 0, live: true },
		{ input: "skin.y", word: 9, value: 0 }
	]
};

/*
================
FOLDED_STATES

The pipeline states an outdoor scene draws each fold with, compiled before
the device runs; any other is compiled at its first upload.
================
*/
export const FOLDED_STATES: readonly { readonly fold: GeometryFold; readonly state: GeometryPipelineState; }[] = [
	{ fold: "ground", state: { blend: null, cull: false, depthWrite: true, depthCompare: "less-equal" } },
	{ fold: "ground", state: { blend: ALPHA_BLEND, cull: false, depthWrite: false, depthCompare: "less-equal" } },
	{
		fold: "ground-light",
		state: { blend: LIGHTMAP_BLEND, cull: false, depthWrite: false, depthCompare: "less-equal" }
	},
	{ fold: "scenery", state: { blend: ALPHA_BLEND, cull: false, depthWrite: true, depthCompare: "less-equal" } },
	{ fold: "scenery", state: { blend: ALPHA_BLEND, cull: true, depthWrite: true, depthCompare: "less-equal" } }
];

/*
================
foldedWords
================
*/
export function foldedWords( fold: GeometryFold ): readonly FoldedWord[] {
	return FOLDS[fold];
}

/*
================
foldOf

The fold data's draw takes, or undefined for the whole shader. packed is
its material uniform: the words decide, not the material's fields, so a
field a fold does not know about can never be folded away.
================
*/
export function foldOf( data: Geometry, packed: Float32Array ): GeometryFold | undefined {
	const mat = data.material;
	if ( !mat || !data.world || data.bones || data.dynamicMaterial || data.rowStates || data.weather ) return undefined;
	const fold = mat.terrain ? "ground" : mat.lightmap ? "ground-light" : mat.objectFade ? "scenery" : undefined;
	if ( !fold ) return undefined;
	return FOLDS[fold].every( folded => packed[folded.word] === folded.value ) ? fold : undefined;
}

/*
================
foldShader

The geometry shader's text with fold's inputs constant in shadeGeometry.
The rest of the text, the vertex stage included, is untouched.
================
*/
export function foldShader( source: string, fold: GeometryFold ): string {
	const begin = source.indexOf( SHADE_BEGIN ), end = source.indexOf( SHADE_END, begin );
	if ( begin < 0 || end < 0 ) throw Error( "Geometry shader has no shadeGeometry to fold" );
	let body = source.slice( begin, end ).replaceAll( WATER_CLIP_INPUT, "0.0" );
	for ( const { input, value, literal = value, live } of FOLDS[fold] ) {
		if ( live ) continue;
		body = body.replaceAll( `material.${input}`, literal.toFixed( 1 ) );
	}
	return source.slice( 0, begin ) + body + source.slice( end );
}
