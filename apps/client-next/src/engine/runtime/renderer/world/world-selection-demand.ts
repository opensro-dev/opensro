/*
===========================================================================

world-selection-demand.ts - the decal textures a held world scene keeps

A world scene with terrain ranges shows the selection decal, the
footprints and the blob shadow on its ground, so it keeps their textures
resident. A frontend scene and a scene without terrain ranges keep none.

===========================================================================
*/
import { BLOB_SHADOW_TEXTURE } from "@/engine/foundation/rendering/character-shadow";
import { footprintTextures } from "@/engine/foundation/rendering/footprints";
import { selectionTextures } from "@/engine/foundation/rendering/terrain-interaction";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { WorldScenes } from "./world-scenes";

/*
================
showsDecals

Whether a held world scene has terrain ranges.
================
*/
function showsDecals( scenes: WorldScenes ): boolean {
	for ( const scene of [ scenes.current(), scenes.pending() ] ) {
		if ( !scene || scene.residency === "frontend" ) continue;
		if ( scene.groups.some( group => group.material.terrain && group.ranges?.length ) ) return true;
	}
	return false;
}

/*
================
selectionDemand

The decal texture paths the held scenes keep, or none.
================
*/
export function selectionDemand( scenes: WorldScenes ): readonly string[] {
	if ( !showsDecals( scenes ) ) return [];
	return [ ...selectionTextures(), ...footprintTextures(), nativeImage( BLOB_SHADOW_TEXTURE ) ];
}
