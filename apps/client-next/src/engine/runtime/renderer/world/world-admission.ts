/*
===========================================================================

world-admission.ts - the pending scene's admission: the textures it waits
for and its groups' bounded GPU upload

These indexes describe only the owned pending scene. Reads do not walk its
geometry; replacement, cancellation and GPU loss rebuild them atomically
(index). Each frame admits ready groups within a byte and group budget and
the frame's optional work; the scene is complete when every group is
uploaded, every texture resident and the camera's collision prepared.

Scene membership also owns the selection-decal demand: a world scene with
terrain ranges keeps the decal, footprint and blob shadow textures.

===========================================================================
*/
import type { FrameWork } from "@/engine/contracts/runtime";
import type { WorldGroup } from "@/engine/contracts/scene";
import type { WorldTexture } from "@/engine/contracts/texture";
import type { GeometryCommands, GeometryDraw, ImageCommands, ImageDraw } from "../internal/gpu-contract";
import { BLOB_SHADOW_TEXTURE } from "@/engine/foundation/rendering/character-shadow";
import { blendAdds } from "@/engine/foundation/rendering/blend-state";
import { footprintTextures } from "@/engine/foundation/rendering/footprints";
import {
	geometryPickBlocks,
	geometryPickBounds,
	type PickAlpha,
	type PickBounds
} from "@/engine/foundation/rendering/picking";
import { selectionTextures } from "@/engine/foundation/rendering/terrain-interaction";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { createTerrainLayers } from "./terrain-layers";
import type { WorldCameraOwner } from "./world-camera";
import { texturePaths } from "./world-groups";
import { closeTexture, type WorldImages } from "./world-images";
import type { WorldScenes } from "./world-scenes";
import { instanceSelection, type WorldSelections } from "./world-selections";

// GPU geometry bytes admitted per frame while a scene loads. A region's
// terrain arrives as a few megabytes; spreading it keeps crossings smooth.
// At least one group is admitted each frame, whatever its size.
const UPLOAD_BYTES_PER_FRAME = 4 << 20;
// Groups admitted per frame at most.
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
createWorldAdmission
================
*/
export function createWorldAdmission( ports: AdmissionPorts ) {
	const images = ports.images, draws = ports.draws;
	const missingTextures = new Set<string>(), readyGroups = new Set<WorldGroup>();
	const textureWaiters = new Map<string, Set<WorldGroup>>(), groupWaits = new Map<WorldGroup, number>();
	let pendingGroupCount = 0, selectionDemand: readonly string[] = [];

	/*
	================
	demandsSelection

	Whether a held world scene has terrain ranges (it shows decals).
	================
	*/
	function demandsSelection(): boolean {
		for ( const scene of [ ports.scenes.current(), ports.scenes.pending() ] ) {
			if ( !scene || scene.residency === "frontend" ) continue;
			if ( scene.groups.some( group => group.material.terrain && group.ranges?.length ) ) return true;
		}
		return false;
	}

	/*
	================
	waitFor

	group waits for path.
	================
	*/
	function waitFor( group: WorldGroup, path: string ) {
		missingTextures.add( path );
		let waiters = textureWaiters.get( path );
		if ( !waiters ) textureWaiters.set( path, waiters = new Set() );
		waiters.add( group );
	}

	/*
	================
	indexGroup

	One pending group: ready, or waiting for its missing textures.
	================
	*/
	function indexGroup( group: WorldGroup ) {
		if ( draws.has( group ) ) return;
		pendingGroupCount++;
		const wanted = [ ...texturePaths( group ), ports.scenes.stageOf( group ) ];
		const paths = new Set( wanted.filter( ( path ): path is string => path !== undefined && !images.has( path ) ) );
		if ( !paths.size ) {
			readyGroups.add( group );
			return;
		}
		groupWaits.set( group, paths.size );
		for ( const path of paths ) waitFor( group, path );
	}

	/*
	================
	index

	Rebuilds every index from the held scenes.
	================
	*/
	function index() {
		const decals = [ ...selectionTextures(), ...footprintTextures(), nativeImage( BLOB_SHADOW_TEXTURE ) ];
		selectionDemand = demandsSelection() ? decals : [];
		ports.camera.forgetPrepared();
		missingTextures.clear();
		readyGroups.clear();
		textureWaiters.clear();
		groupWaits.clear();
		pendingGroupCount = 0;
		const pending = ports.scenes.pending();
		for ( const path of pending?.flareTextures ?? [] ) if ( !images.has( path ) ) missingTextures.add( path );
		for ( const group of pending?.groups ?? [] ) indexGroup( group );
	}

	/*
	================
	warmPickMasks

	Alpha readback belongs to bounded resource admission, not the first
	hover over a resident object. Animated texture frames are admitted too.
	================
	*/
	function warmPickMasks( group: WorldGroup, paths: readonly string[] ) {
		if ( group.material.sky || group.material.lightmap || blendAdds( group.material ) ) return;
		for ( const path of paths ) {
			const texture = images.source( path );
			if ( texture && images.canPick( texture ) ) images.pickMask( texture );
		}
	}

	/*
	================
	warmPickBounds

	Immutable pick bounds within the bounded upload work, so the first
	nameplate hover cannot scan the entire scene's vertex buffers.
	================
	*/
	function warmPickBounds( group: WorldGroup ) {
		const geometry = group.geometry;
		if ( geometry.bones ) return;
		if ( !ports.pickBounds.has( geometry.positions ) ) {
			ports.pickBounds.set( geometry.positions, geometryPickBounds( geometry.positions ) );
		}
		if ( !group.ranges && !ports.pickBlocks.has( group ) ) {
			ports.pickBlocks.set( group, geometryPickBlocks( geometry ) );
		}
	}

	/*
	================
	uploadGroup

	One ready group's draw: a terrain layer member, or its own upload (a
	cloth group's vertices stream from the CPU solver).
	================
	*/
	function uploadGroup( geometry: GeometryCommands, textures: ImageCommands, group: WorldGroup ) {
		const paths = texturePaths( group ), pending = ports.scenes.pending()!;
		warmPickMasks( group, paths );
		const imageDraw = images.framesDraw( textures, paths );
		const stagePath = ports.scenes.stageOf( group );
		const stageImage: ImageDraw | undefined = stagePath ? images.draw( textures, stagePath ) : undefined;
		warmPickBounds( group );
		const source = group.geometry.cloth ?
			{ ...group.geometry, joints: undefined, weights: undefined, bones: undefined, dynamicVertices: true } :
			group.geometry;
		const draw = ports.layers.eligible( group ) ?
			ports.layers.admit( geometry, pending, group, imageDraw ) :
			geometry.upload( source, imageDraw, undefined, stageImage );
		draws.set( group, draw );
		if ( group.instanceRadius !== undefined ) instanceSelection( ports.selections, group );
		readyGroups.delete( group );
		pendingGroupCount--;
	}

	return {
		index,
		selectionPaths: () => selectionDemand,
		pendingGroups: () => pendingGroupCount,
		/*
		================
		missing

		Every texture an owner waits for, once.
		================
		*/
		missing(): string[] {
			const kept = ports.keptPaths().filter( path => !images.has( path ) );
			return [ ...new Set( [ ...missingTextures, ...kept ] ) ];
		},
		/*
		================
		pendingTextures
		================
		*/
		pendingTextures: () => missingTextures.size + selectionDemand.filter( path => !images.has( path ) ).length,
		/*
		================
		texture

		A decoded texture arrives: admitted under the budget, and the groups
		waiting for it become ready.
		================
		*/
		texture( path: string, image: WorldTexture, alpha?: PickAlpha ) {
			if ( images.has( path ) ) {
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
			missingTextures.delete( path );
			for ( const group of textureWaiters.get( path ) ?? [] ) {
				const count = groupWaits.get( group )! - 1;
				if ( count ) groupWaits.set( group, count );
				else {
					groupWaits.delete( group );
					readyGroups.add( group );
				}
			}
			textureWaiters.delete( path );
		},
		/*
		================
		upload

		This frame's share of the pending scene's groups; true when the
		scene is complete and can be drawn.
		================
		*/
		upload( geometry: GeometryCommands, textures: ImageCommands ): boolean {
			const pending = ports.scenes.pending();
			if ( !pending ) return false;
			const frameWork = ports.frameWork();
			ports.camera.prepare( pending, frameWork );
			let groups = UPLOAD_GROUPS_PER_FRAME, bytes = UPLOAD_BYTES_PER_FRAME;
			for ( const group of readyGroups ) {
				if ( !groups-- || bytes <= 0 || (frameWork && frameWork.remaining() <= 0) ) break;
				const started = frameWork ? performance.now() : 0;
				bytes -= group.geometry.positions.length / POSITION_WORDS * VERTEX_BYTES +
					group.geometry.indices.byteLength;
				uploadGroup( geometry, textures, group );
				frameWork?.spend( performance.now() - started );
			}
			return pendingGroupCount === 0 && missingTextures.size === 0 && ports.camera.ready();
		}
	};
}

export type WorldAdmission = ReturnType<typeof createWorldAdmission>;
