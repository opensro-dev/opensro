/*
===========================================================================

world-admission.ts - the pending scene's admission: the textures it waits
for and its groups' bounded GPU upload

The index of what the pending scene waits for (world-admission-index.ts)
is rebuilt atomically on replacement, cancellation and GPU loss (index).
Each frame admits ready groups within a byte and group budget and the
frame's optional work, warming each group's picking data as it goes
(world-pick-warm.ts); the scene is complete when every group is uploaded,
every texture resident and the camera's collision prepared.

Scene membership also owns the selection-decal demand
(world-selection-demand.ts): a world scene with terrain ranges keeps the
decal, footprint and blob shadow textures.

===========================================================================
*/
import type { FrameWork } from "@/engine/contracts/runtime";
import type { WorldGroup } from "@/engine/contracts/scene";
import type { WorldTexture } from "@/engine/contracts/texture";
import type { GeometryCommands, GeometryDraw, ImageCommands, ImageDraw } from "../internal/gpu-contract";
import type { PickAlpha, PickBounds } from "@/engine/foundation/rendering/picking";
import type { createTerrainLayers } from "./terrain-layers";
import type { WorldCameraOwner } from "./world-camera";
import { texturePaths } from "./world-groups";
import { closeTexture, type WorldImages } from "./world-images";
import type { WorldScenes } from "./world-scenes";
import { instanceSelection, type WorldSelections } from "./world-selections";
import { createAdmissionIndex } from "./world-admission-index";
import { picksAlpha, warmPicking } from "./world-pick-warm";
import { selectionDemand } from "./world-selection-demand";
import { createCrossingFloor, createLoadingSlice } from "./world-loading-slice";

// GPU geometry bytes admitted per frame while a scene loads behind a drawn
// one. A region's terrain arrives as a few megabytes; spreading it keeps
// crossings smooth. At least one group is admitted each frame, whatever
// its size. Behind a loading screen only the loading slice bounds a frame.
const UPLOAD_BYTES_PER_FRAME = 4 << 20;
// Groups admitted per frame at most behind a drawn scene.
const UPLOAD_GROUPS_PER_FRAME = 8;
// A packed vertex's bytes (packGeometryVertices), per three position words.
const VERTEX_BYTES = 56;
const POSITION_WORDS = 3;

/*
================
AdmissionPorts
================
*/
export type AdmissionPorts = {
	images: WorldImages;
	scenes: WorldScenes;
	camera: WorldCameraOwner;
	draws: Map<WorldGroup, GeometryDraw>;
	selections: WorldSelections;
	layers: ReturnType<typeof createTerrainLayers>;
	pickBounds: WeakMap<Float32Array, PickBounds>;
	pickBlocks: WeakMap<WorldGroup, Float64Array>;
	keptPaths: () => readonly string[];
	frameWork: () => FrameWork | undefined;
};

/*
================
uploadBytes

A group's GPU geometry bytes: its packed vertices and its indices.
================
*/
function uploadBytes( group: WorldGroup ): number {
	return group.geometry.positions.length / POSITION_WORDS * VERTEX_BYTES + group.geometry.indices.byteLength;
}

/*
================
createWorldAdmission
================
*/
export function createWorldAdmission( ports: AdmissionPorts ) {
	const images = ports.images, draws = ports.draws;
	const waits = createAdmissionIndex();
	const loading = createLoadingSlice(), crossing = createCrossingFloor();
	let decals: readonly string[] = [];

	/*
	================
	missingPaths

	The textures and stage image group needs that are not resident.
	================
	*/
	function missingPaths( group: WorldGroup ): Set<string> {
		const missing = new Set( images.lacking( texturePaths( group ), picksAlpha( group ) ) );
		const stage = ports.scenes.stageOf( group );
		if ( stage && !images.has( stage ) ) missing.add( stage );
		return missing;
	}

	/*
	================
	index

	Rebuilds every index from the held scenes.
	================
	*/
	function index() {
		decals = selectionDemand( ports.scenes );
		ports.camera.forgetPrepared();
		waits.clear();
		const pending = ports.scenes.pending();
		for ( const path of pending?.flareTextures ?? [] ) if ( !images.has( path ) ) waits.miss( path );
		for ( const group of pending?.groups ?? [] ) {
			if ( !draws.has( group ) ) waits.track( group, missingPaths( group ) );
		}
	}

	/*
	================
	groupSource

	What a group uploads: a cloth group's vertices stream from the CPU
	solver, so it uploads unskinned and dynamic.
	================
	*/
	function groupSource( group: WorldGroup ) {
		if ( !group.geometry.cloth ) return group.geometry;
		return { ...group.geometry, joints: undefined, weights: undefined, bones: undefined, dynamicVertices: true };
	}

	/*
	================
	uploadGroup

	One ready group's draw: a terrain layer member, or its own upload.
	================
	*/
	function uploadGroup( geometry: GeometryCommands, textures: ImageCommands, group: WorldGroup ) {
		const paths = texturePaths( group ), pending = ports.scenes.pending()!;
		warmPicking( ports, group, paths );
		const imageDraw = images.framesDraw( textures, paths );
		const stagePath = ports.scenes.stageOf( group );
		const stageImage: ImageDraw | undefined = stagePath ? images.draw( textures, stagePath ) : undefined;
		const draw = ports.layers.eligible( group ) ?
			ports.layers.admit( geometry, pending, group, imageDraw ) :
			geometry.upload( groupSource( group ), imageDraw, undefined, stageImage );
		draws.set( group, draw );
		if ( group.instanceRadius !== undefined ) instanceSelection( ports.selections, group );
		waits.uploaded( group );
	}

	/*
	================
	missing

	Every texture an owner waits for, once.
	================
	*/
	function missing(): string[] {
		const kept = ports.keptPaths().filter( path => !images.has( path ) );
		return [ ...new Set( [ ...waits.missing(), ...kept ] ) ];
	}

	/*
	================
	pendingTextures
	================
	*/
	function pendingTextures(): number {
		return waits.missing().size + decals.filter( path => !images.has( path ) ).length;
	}

	/*
	================
	texture

	A decoded texture arrives: admitted under the budget, and the groups
	waiting for it become ready.
	================
	*/
	function texture( path: string, image: WorldTexture, alpha?: PickAlpha ) {
		if ( images.holdsPixels( path ) ) {
			closeTexture( image );
			return;
		}
		const bytes = images.sizeOf( image );
		if ( !Number.isSafeInteger( bytes ) || bytes <= 0 ) {
			closeTexture( image );
			throw new Error( "World texture residency budget exceeded" );
		}
		const scenes = ports.scenes;
		const origin = scenes.current()?.originRegion ?? scenes.pending()?.originRegion ?? 0;
		scenes.evictForAdmission( bytes, scenes.capacity(), origin );
		images.add( path, image, bytes, alpha );
		waits.arrived( path );
	}

	/*
	================
	drawsWorld

	Whether a drawn scene is on screen. The renderer holds an empty scene
	(no groups) while nothing is drawn: a loading screen.
	================
	*/
	function drawsWorld(): boolean {
		return (ports.scenes.current()?.groups.length ?? 0) > 0;
	}

	/*
	================
	allowance

	The work this frame gives the pending scene: the frame's optional
	allowance behind a drawn scene, never less than the crossing floor,
	and the loading slice behind a loading screen (world-loading-slice.ts).
	================
	*/
	function allowance( drawn: boolean ): FrameWork | undefined {
		return drawn ? crossing.begin( ports.frameWork() ) : loading.begin();
	}

	/*
	================
	upload

	This frame's share of the pending scene's groups; true when the scene
	is complete and can be drawn.
	================
	*/
	function upload( geometry: GeometryCommands, textures: ImageCommands ): boolean {
		const pending = ports.scenes.pending();
		if ( !pending ) return false;
		const drawn = drawsWorld(), frameWork = allowance( drawn );
		ports.camera.prepare( pending, frameWork );
		let groups = drawn ? UPLOAD_GROUPS_PER_FRAME : Infinity, bytes = drawn ? UPLOAD_BYTES_PER_FRAME : Infinity;
		for ( const group of waits.ready() ) {
			if ( !groups-- || bytes <= 0 || (frameWork && frameWork.remaining() <= 0) ) break;
			// An earlier group of this pass may have spent pixels this one
			// needs for another image draw (world-images.ts).
			const missing = missingPaths( group );
			if ( missing.size ) {
				waits.rewait( group, missing );
				continue;
			}
			const started = frameWork ? performance.now() : 0;
			bytes -= uploadBytes( group );
			uploadGroup( geometry, textures, group );
			frameWork?.spend( performance.now() - started );
		}
		return waits.pendingGroups() === 0 && waits.missing().size === 0 && ports.camera.ready();
	}

	return {
		index,
		selectionPaths: () => decals,
		pendingGroups: () => waits.pendingGroups(),
		missing,
		pendingTextures,
		texture,
		upload
	};
}

export type WorldAdmission = ReturnType<typeof createWorldAdmission>;
