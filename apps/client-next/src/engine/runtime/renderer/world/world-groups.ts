/*
===========================================================================

world-groups.ts - what a world group is: its draw phase, its GPU cull
eligibility, its textures and the native fade distance

Pure rules over one WorldGroup, shared by every world owner (order, walk,
admission, picking). No state.

===========================================================================
*/
import type { WorldCamera, WorldGroup } from "@/engine/contracts/scene";

// A terrain cell's side in world units: eye and target cells.
export const CELL_SIZE = 320;
// A placement matrix's floats.
export const MATRIX_FLOATS = 16;
// The draw phases (drawPhase): sky, opaque terrain, blended terrain,
// lightmaps, opaque objects (and fading ones), blended objects.
export const PHASE_SKY = -1;
export const PHASE_TERRAIN = 0;
export const PHASE_TERRAIN_BLENDED = 1;
export const PHASE_LIGHTMAP = 2;
export const PHASE_OBJECTS = 3;
export const PHASE_BLENDED = 4;
// The sky material whose group is the generated star field.
export const SKY_STARS = 2;
// A scene's far distance without a background distance.
export const DEFAULT_BACKGROUND_DISTANCE = 3500;
// Night: the day fraction before dawn or after dusk.
export const NIGHT_BEFORE = .25;
export const NIGHT_AFTER = .75;

/*
================
drawPhase

Finish the ground before depth-writing objects blend against it. Asset names
cannot order these passes: even a zero-alpha native object writes depth.
================
*/
export function drawPhase( group: WorldGroup ): number {
	const material = group.material;
	if ( material.sky ) return PHASE_SKY;
	if ( material.lightmap ) return PHASE_LIGHTMAP;
	if ( material.terrain ) return material.blend ? PHASE_TERRAIN_BLENDED : PHASE_TERRAIN;
	if ( material.objectFade ) return PHASE_OBJECTS;
	return material.blend ? PHASE_BLENDED : PHASE_OBJECTS;
}

/*
================
gpuCulledGroup

Port-only, not native (#4692): whether the GPU decides the group's view
visibility (device/object-cull.ts) instead of the walk. Only an opaque
object draw (phase 3) qualifies: the transparent phase sorts its visible
groups by distance on the CPU, terrain has its own choice, and an
animated or cloth group's per-frame work is gated by the walk's verdict.
================
*/
export function gpuCulledGroup( group: WorldGroup, layered: boolean ): boolean {
	return drawPhase( group ) === PHASE_OBJECTS && !group.material.blend && !group.animation &&
		!group.geometry.cloth && !group.geometry.bones && !layered;
}

/*
================
staticObjectGroup

Port-only, not native (#4692): a GPU-culled group the walk has no other
work for, so it is never walked: one draw of fixed placements (not
instanced, whose slots fade and follow the seasonal layers) outside any
dungeon block (whose visibility follows the camera's block), without
chosen ranges (the walk picks terrain LOD ranges by distance). Its
visibility is the GPU's alone, so a camera move costs nothing per group.
================
*/
export function staticObjectGroup( group: WorldGroup, layered: boolean ): boolean {
	// A fading group blends: it keeps its place after the opaque objects.
	return gpuCulledGroup( group, layered ) && !group.material.objectFade && group.instanceRadius === undefined &&
		group.dungeonBlock === undefined && !group.ranges;
}

/*
================
walkReason

Why the prepare walk visits a group, the first rule that keeps it off the
GPU cull (gpuCulledGroup, staticObjectGroup), for the frame benchmark's
census: "static" when the GPU alone decides it. Port-only instrumentation
(#4692); the walk itself does not read it.
================
*/
export function walkReason( group: WorldGroup, layered: boolean, isStatic: boolean ): string {
	if ( isStatic ) return "static";
	const phase = drawPhase( group );
	if ( phase === PHASE_SKY ) return "sky";
	if ( phase === PHASE_TERRAIN || phase === PHASE_TERRAIN_BLENDED ) {
		return group.ranges ?
			"terrain-ranges" :
			"terrain";
	}
	if ( phase === PHASE_LIGHTMAP ) return "lightmap";
	if ( phase === PHASE_BLENDED || group.material.blend ) return "blended";
	return objectWalkReason( group, layered );
}

/*
================
objectWalkReason

walkReason for an opaque object group.
================
*/
function objectWalkReason( group: WorldGroup, layered: boolean ): string {
	if ( group.animation ) return "animated";
	if ( group.geometry.cloth ) return "cloth";
	if ( group.geometry.bones ) return "skinned";
	if ( layered ) return "seasonal-layer";
	if ( group.material.objectFade ) return "fading";
	if ( group.instanceRadius !== undefined ) return "instanced";
	if ( group.dungeonBlock !== undefined ) return "dungeon-block";
	if ( group.ranges ) return "ranges";
	// A static object group whose draw is not admitted yet, or blends.
	return "pending";
}

/*
================
imageDrawKey

The imageDraws key of an upload's ordered frame paths. Paths never contain
a newline, so a single path is its own key and a multi-frame key can never
equal one.
================
*/
export function imageDrawKey( paths: readonly string[] ): string {
	return paths.length === 1 ? paths[0]! : paths.join( "\n" );
}

/*
================
texturePaths
================
*/
export function texturePaths( group: WorldGroup ): readonly string[] {
	return group.material.frames ?? (group.material.texture ? [ group.material.texture ] : []);
}

/*
================
stageTexture

The draw's stage-1 image: an object's lightmap, or water's bump map.
================
*/
export function stageTexture( group: WorldGroup, waterBump: string | undefined ): string | undefined {
	return group.material.objectLightmap ?? (group.material.water ? waterBump : undefined);
}

/*
================
objectFadeDistance

The eye-to-placement distance SWorld_AdvanceObjectFade (0x8C4C60) is fed,
computed as its caller does at 8B988F..8B98F0: each delta stored as a
float, ( dy*dy + dx*dx ) + dz*dz stored as a float, then CRT_sqrt stored
as a float. The client runs x87 at 53-bit precision, so doubles reproduce
the intermediate sums.
================
*/
export function objectFadeDistance( eye: ArrayLike<number>, x: number, y: number, z: number ): number {
	const dx = Math.fround( eye[0]! - x ), dy = Math.fround( eye[1]! - y ), dz = Math.fround( eye[2]! - z );
	return Math.fround( Math.sqrt( Math.fround( dy * dy + dx * dx + dz * dz ) ) );
}

/*
================
isNight

A day fraction before dawn or after dusk.
================
*/
export function isNight( time: number ): boolean {
	return time < NIGHT_BEFORE || time > NIGHT_AFTER;
}

/*
================
cellOf

The terrain cell holding a world coordinate.
================
*/
export function cellOf( value: number ): number {
	return Math.floor( value / CELL_SIZE );
}

/*
================
WorldRenderModes

The SWorld graphic options this renderer owns (graphic-options.ts).
================
*/
export type WorldRenderModes = { ground: boolean; sky: boolean; mapObjects: boolean; levelOfDetail: boolean; };

/*
================
renderModeHides

Whether the negated options keep a group out of the frame: the sky /
terrain / the-rest split compileWalkTable walks by. The walk itself is
never gated (setRenderMode).
================
*/
export function renderModeHides( modes: WorldRenderModes, group: WorldGroup ): boolean {
	if ( group.material.sky ) return !modes.sky;
	return group.ranges ? !modes.ground : !modes.mapObjects;
}

/*
================
sameEye
================
*/
export function sameEye( a: WorldCamera["eye"], b: WorldCamera["eye"] ): boolean {
	return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}
