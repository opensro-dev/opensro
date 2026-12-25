/*
===========================================================================

scene.ts - the world scene contract

Types only: the decoded world scene the asset worker publishes and the
renderer admits (groups, terrain ranges, materials), plus the world camera
and render statistics.

===========================================================================
*/
import type { Geometry } from "./geometry";
import type { EnvironmentStages } from "@/engine/foundation/rendering/environment-stages";
/*
================
WorldMaterial
================
*/
export interface WorldMaterial {
	readonly deferredParticle?: boolean;
	/** The environment map's native stage setup (EnvironmentStages); absent draws none. */
	readonly environmentReflection?: EnvironmentStages;
	/** D3DCMPFUNC, default GREATEREQUAL. */
	readonly alphaCompare?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
	readonly colorTimeline?: import("@/engine/foundation/rendering/material-timeline").MaterialTimeline;
	readonly uvAtlas?: import("@/engine/foundation/rendering/texture-atlas").TextureAtlas;
	readonly surfaceAlpha?: boolean;
	readonly depthWrite?: boolean;
	/** Native CRTModTexAni mode 1: rates for m00,m01,m10,m11,m20,m21. */
	readonly uvVelocity?: readonly [number, number, number, number, number, number];
	/** The texture animation's words24[0]: the stage its matrix was authored for (multi-texture.ts). */
	readonly textureAnimationStage?: 0 | 1;
	/** A ModDataMultiTex(Rev) second stage; the draw's second image is its texture (multi-texture.ts). */
	readonly multiTexture?: import("@/engine/foundation/rendering/multi-texture").MultiTexture;
	/** D3D SRCBLEND/DESTBLEND when blend is set (blend-state.ts); default SRCALPHA/INVSRCALPHA. */
	readonly blendPair?: import("@/engine/foundation/rendering/blend-state").BlendPair;
	/** D3DRS_TEXTUREFACTOR rgba in [0, 1] for a stage's TFACTOR argument; default white. */
	readonly textureFactor?: readonly [number, number, number, number];
	/**
	 * A BSR material modifier's TEXTUREFACTOR pulse (CRTModMtrl_AdvancePulseChannel): an alpha
	 * byte oscillating between low and high at rate * delta ms * 0.01.
	 */
	readonly textureFactorPulse?: { readonly low: number; readonly high: number; readonly rate: number; };
	readonly instanceMaterialTint?: boolean;
	readonly decal?: boolean;
	/** SWorld pooled terrain decal pass: source alpha blend, no depth test/write. */
	readonly groundDecal?: boolean;
	readonly ambient?: readonly [number, number, number];
	readonly textureAlpha?: boolean;
	readonly fog?: {
		readonly color: number;
		readonly nearPlane: number;
		readonly farPlane: number;
		readonly intensity: number;
		/** The .dof height term; dungeon-fog.ts names its fields. */
		readonly heightFog?: {
			readonly unk3: number;
			readonly unk4: number;
			readonly unk5: number;
			readonly unk6: number;
		} | null;
		/** Table fog over near..far (dungeon water, 8AEEAC), not the block's shader fog. */
		readonly linear?: boolean;
	};
	readonly fogDisabled?: boolean;
	// Fade additive dungeon billboards as the camera passes through them.
	readonly softBillboard?: boolean;
	readonly instanceFade?: boolean;
	readonly objectFade?: boolean;
	readonly fadeAlphaOnly?: boolean;
	readonly color: readonly [number, number, number, number];
	readonly texture?: string;
	readonly frames?: readonly string[];
	readonly alphaCutoff: number;
	readonly sharedPose?: boolean;
	readonly sky?: 1 | 2 | 3 | 4 | 5 | 6;
	readonly lightmap?: boolean;
	/**
	 * A BMS 0x400 mesh's lightmap texture. Retail draws it with the NOLIGHT
	 * shader (oD0 = 1) and the lightmap on stage 1 at MODULATE2X
	 * (RenderCompound_DrawMeshesA A5BF90, CCompoundObj_Constructor A9EC10
	 * +0x260 = 5), addressed by the geometry's second UV set (maskUVs).
	 */
	readonly objectLightmap?: string;
	readonly water?: boolean;
	readonly blend: boolean;
	readonly doubleSided: boolean;
	// Presence selects native object vertex lighting; scalar multiplies ambient only.
	// On this path unlit means native NOLIGHT (white), not material diffuse tint.
	readonly objectLight?: number;
	readonly stageFactor?: number;
	readonly unlit?: boolean;
	readonly terrain?: boolean;
	readonly order?: number;
	/**
	 * The stage's DIFFUSE is a BSR vertex shader's oD0 (vss0.c/vss2.c): lit,
	 * the light with alpha 1 (RenderState_ApplyTintedMaterialColor A91970 sets
	 * both light constants' w to 1); NOLIGHT, white. Otherwise it is the
	 * fixed-function vertex diffuse (effects).
	 */
	readonly shaderDiffuse?: boolean;
	/** Native stage-0 colour/alpha ops (effects B153A0, BSR material modifiers CRTModMtrl_BeginStates). */
	readonly textureStage?: import("@/engine/foundation/rendering/texture-stage").TextureStage;
	/** Port-only, custom: a weapon's light, drawn by its own shader variant (weapon-light.ts). */
	readonly lightStrip?: boolean;
}
/*
================
TerrainRange
================
*/
export interface TerrainRange {
	/** Admission-owned [vertex index, 17x17 height index] pairs. */ readonly seamVertices?: Uint32Array;
	readonly bounds?: readonly [number, number, number, number, number, number];
	readonly water?: { readonly type: number; readonly waveType: number; readonly height: number; };
	readonly cell: readonly [number, number];
	readonly lod: number;
	readonly indexStart: number;
	readonly indexCount: number;
	readonly vertexStart: number;
	readonly vertexCount: number;
	readonly center: readonly [number, number, number];
	readonly radius: number;
	readonly heights: readonly number[];
}
/*
================
WorldGroup
================
*/
export interface WorldGroup {
	readonly dungeonBlock?: number;
	readonly collision?: readonly {
		readonly instance: number;
		readonly object: string;
		readonly order: number;
		readonly indexStart: number;
		readonly indexCount: number;
	}[];
	// Native object batches traverse a material set in index order (0xA5C510).
	readonly materialOrder?: { readonly set: string; readonly index: number; };
	readonly visibility?: readonly {
		readonly id: string;
		readonly radius: number;
		readonly range: number;
		readonly sceneryRange?: boolean;
		readonly cells: readonly (readonly [number, number])[];
		readonly cellRadius: number;
		// A seasonal world layer member: drawn only while its event group
		// is active (foundation/world/world-layers.ts).
		readonly layer?: number;
	}[];
	readonly animation?: { readonly model: string; readonly primitive: number; readonly clip: string; };
	readonly instanceRadius?: number;
	readonly ranges?: readonly TerrainRange[];
	// The outdoor region whose terrain this group belongs to: terrain, lightmap
	// and water groups of one region are decoded, transferred and kept resident
	// as a unit, so a region crossing re-admits only the regions it adds.
	readonly terrainSector?: number;
	readonly id: string;
	readonly geometry: Geometry;
	readonly material: WorldMaterial;
	readonly center: readonly [number, number, number];
	readonly radius: number;
	readonly cell?: readonly [number, number];
	readonly lod?: number;
}
/*
================
EnvironmentTrack
================
*/
export interface EnvironmentTrack {
	readonly t: number;
	readonly r?: number;
	readonly g?: number;
	readonly b?: number;
	readonly value?: number;
}
/*
================
WorldEnvironment
================
*/
export interface WorldEnvironment {
	readonly startTimeOfDay: number;
	readonly ratePerSecond: number;
	readonly tracks: Readonly<Record<string, readonly EnvironmentTrack[]>>;
}
/*
================
DungeonBlockLight

One authored Light1 point light of a dungeon block (DunBlockLightEntry,
CRTDunBlock_ReadFromArchive 0x00AD8090), in the region's own coordinate
frame: the position CRTDunBlock_FindNearestPointLight (0x00AD3C30)
measures against, the authored diffuse/ambient/specular triplets, the
range the character channel does not consume (the entry's builder
0xAD19F0 stores the constant 99999.0 in D3DLIGHT9::Range; no DOF scalar
is a range), the attenuation pair [constant, linear], and the quadratic
term kept separate so a tab that checks a two-element pair keeps loading.
The falloff is 1 / (constant + linear * d + quadratic * d * d). The
ambient triplet is authored; the 1/1.67 divisor RenderLight_ApplyLight1
(0x00A5A7F0) applies is taken when a light is bound to an actor, not here.
================
*/
export interface DungeonBlockLight {
	readonly name: string;
	readonly position: readonly [number, number, number];
	readonly diffuse: readonly [number, number, number];
	readonly ambient: readonly [number, number, number];
	readonly specular: readonly [number, number, number];
	readonly range: number;
	readonly attenuation: readonly [number, number];
	readonly attenuationQuadratic?: number;
}
/*
================
WorldScene
================
*/
export interface WorldScene {
	readonly scenery?: readonly import("./scenery").SceneryEmitter[];
	readonly soundTerrain?: readonly import("@/engine/foundation/audio/terrain-sounds").SoundTerrain[];
	readonly dungeonVisibility?: readonly (readonly number[])[];
	readonly dungeonAmbient?: readonly number[];
	readonly dungeonLights?: readonly (readonly DungeonBlockLight[])[];
	readonly waterBump?: string;
	readonly flareTextures?: readonly string[];
	readonly starRandomState?: number;
	readonly terrainDetail?: "full" | "distance";
	readonly residency?: "frontend";
	readonly models?: Readonly<Record<string, import("./character").CharacterModel>>;
	readonly environment?: WorldEnvironment;
	readonly id: string;
	readonly originRegion: number;
	readonly groups: readonly WorldGroup[];
	readonly warnings: readonly string[];
}
/*
================
WorldCamera
================
*/
export interface WorldCamera {
	readonly dungeonBlock?: number;
	readonly follow?: {
		readonly yaw: number;
		readonly pitch: number;
		readonly distance: number;
		readonly height?: number;
		readonly mounted?: boolean;
		readonly offset?: readonly [number, number];
	};
	readonly up?: readonly [number, number, number];
	// Port-only framing (GH #1246, not native): frontend tracks are authored
	// for a landscape frame. When set, viewProjection keeps the horizontal
	// FOV in portrait (aspect < 1) instead of cropping the authored sides.
	// Gameplay cameras never set it; aspect >= 1 is always unaffected.
	readonly lockHorizontalFov?: boolean;
	readonly originRegion?: number;
	readonly eye: readonly [number, number, number];
	readonly target: readonly [number, number, number];
	readonly fov: number;
	readonly near: number;
	readonly far: number;
}
/*
================
WorldRenderStats
================
*/
export interface WorldRenderStats {
	readonly pendingGroups: number;
	readonly sceneId: string | null;
	// A settled frontend scene a device loss dropped (renderer settle.ts):
	// its owner requests it again. Null once a scene is admitted.
	readonly lostSceneId?: string | null;
	readonly residentGroups: number;
	// The groups the walk found visible; the static object groups
	// (staticGroups, resident and submitted every frame) are the GPU's to
	// cull and not among them. walkedGroups: those the last prepare visited.
	readonly visibleGroups: number;
	readonly staticGroups?: number;
	readonly walkedGroups?: number;
	// The current scene's groups by why the walk visits them ("static": the
	// GPU alone culls them), the census for moving the walk to the GPU.
	readonly walkReasons?: Readonly<Record<string, number>>;
	// Render bundles the frame recorded so far (frame.ts stats).
	readonly bundleRecords?: { readonly geometryRecords: number; readonly persistentRecords: number; };
	readonly triangles: number;
	readonly pendingTextures: number;
	readonly bundleRebuilds: number;
	// The weather owner's counters (weather.ts stats), for the frame benchmark.
	readonly weather?: Readonly<Record<string, number | readonly number[]>>;
}

/*
================
FollowCameraTarget
================
*/
export interface FollowCameraTarget {
	readonly pose: import("./gameplay").Pose;
	readonly height: number;
	readonly mounted: boolean;
	// The drawn body's native yaw (CICharactor +0x88), which turns toward a
	// new heading at 3*pi rad/s (86CBA0) while pose.angle has already
	// snapped there. The third-person camera follows this one.
	readonly yaw?: number;
}
