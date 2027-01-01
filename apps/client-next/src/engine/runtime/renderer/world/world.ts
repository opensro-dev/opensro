/*
===========================================================================

world.ts - the world renderer: its owners composed, and the frame

Composes the owners of the world renderer and runs its frame (prepare) in
their visible order. Each owner keeps its own state:

- world-scenes.ts: the drawn, pending and retired scenes, their budget;
- world-admission.ts: the pending scene's textures and bounded uploads;
  world-admission-index.ts what it waits for, world-pick-warm.ts the
  picking data built on upload, world-selection-demand.ts its decals;
- world-images.ts: decoded textures, their GPU draws and pick masks;
- world-camera.ts: the frame's camera, its collision and smoothing;
- world-atmosphere.ts: environment, stars, weather and flares;
- world-decals.ts / world-shadow-receivers.ts: ground decals, shadows;
- world-order.ts: the draw order, the walk table, the static block;
- world-fades.ts: placement fades across frames and scenes;
- world-terrain.ts: terrain ranges, LOD and seams;
- world-walk.ts: the selection walk;
- world-submission.ts: the frame's draw list;
- world-animation.ts: poses, cloth and material animation;
- world-picking.ts: picks and occlusion.

Diagnostics observe it only through the frame probe (profile).

===========================================================================
*/
import type { SoundEvent } from "@/engine/contracts/audio";
import type { Footprint } from "@/engine/contracts/footprint";
import type { PresentationRandom } from "@/engine/contracts/presentation-random";
import type { FrameWork, RenderFrameProbe } from "@/engine/contracts/runtime";
import type { WorldCamera, WorldGroup, WorldRenderStats, WorldScene } from "@/engine/contracts/scene";
import type { SceneryEmitter } from "@/engine/contracts/scenery";
import type { SunDropMarker } from "@/engine/contracts/sun-drop-marker";
import type { GroundRing } from "@/engine/contracts/ground-ring";
import type { WorldTexture } from "@/engine/contracts/texture";
import type { WorldSceneLease, WorldTerrainPart } from "@/engine/contracts/world-admission";
import type { WeatherOptions } from "@/engine/foundation/gameplay/weather";
import {
	GRAPHIC_OPTION_GROUND,
	GRAPHIC_OPTION_LEVEL_OF_DETAIL,
	GRAPHIC_OPTION_MAP_OBJECTS,
	GRAPHIC_OPTION_SKY
} from "@/engine/foundation/rendering/graphic-options";
import type { PickAlpha, PickBounds, PickRay } from "@/engine/foundation/rendering/picking";
import { createTerrainPickCache, pickTerrainCells } from "@/engine/foundation/rendering/terrain-interaction";
import { waterReflectionMatrix } from "@/engine/foundation/rendering/water-reflection";
import { prepareViewFrustum, viewProjection, visibleFrustumSphere } from "@/engine/foundation/rendering/world-math";
import { sameWorldLayers } from "@/engine/foundation/world/world-layers";
import type {
	GeometryCommands,
	GeometryDraw,
	ImageCommands,
	PreparedWorld
} from "@/engine/runtime/renderer/internal/gpu-contract";
import { createShadowSurfaces } from "./shadow-surfaces";
import { createTerrainLayers } from "./terrain-layers";
import { createWorldAdmission } from "./world-admission";
import { createWorldAnimation } from "./world-animation";
import { createWorldAtmosphere, type AtmosphereFrame } from "./world-atmosphere";
import { createWorldCamera, type CameraFrame } from "./world-camera";
import { createWorldDecals, type DecalState } from "./world-decals";
import { createWorldFades } from "./world-fades";
import { cellOf, DEFAULT_BACKGROUND_DISTANCE, sameEye, type WorldRenderModes } from "./world-groups";
import { closeTexture, createWorldImages } from "./world-images";
import { createWorldOrder } from "./world-order";
import { createWorldPicking } from "./world-picking";
import { createWorldScenes } from "./world-scenes";
import type { WorldSelections } from "./world-selections";
import { createShadowReceivers, type ShadowCandidate } from "./world-shadow-receivers";
import { createWorldSubmission } from "./world-submission";
import { createWorldTerrain, type TerrainFrame } from "./world-terrain";
import { createWorldWalk } from "./world-walk";

// The fade range of scenery objects follows the background distance: its
// share of it, capped, less a margin.
const SCENERY_RANGE_SCALE = .8;
const SCENERY_RANGE_MAX = 2500;
const SCENERY_RANGE_MARGIN = 480;

/*
================
FrameView

The frame's view: its camera, matrix, frustums and water mirror.
================
*/
type FrameView = {
	camera: WorldCamera;
	matrix: Float32Array;
	frustum: Float64Array;
	waterHeight: number | undefined;
	reflectionMatrix: Float32Array | undefined;
	reflectionFrustum: Float64Array | undefined;
};

/*
================
FrameInputs

prepare's arguments past the GPU commands.
================
*/
type FrameInputs = {
	aspect: number;
	seconds: number;
	viewportWidth: number;
	viewportHeight: number;
	backgroundDistance: number | undefined;
	reflectWater: boolean;
};

/*
================
FrameDraws

The frame's decal, weather and flare draws, reused across frames.
================
*/
type FrameDraws = {
	decalDraws: readonly GeometryDraw[];
	groundDecalDraws: readonly GeometryDraw[];
	sunMarkerDraws: readonly GeometryDraw[];
	weatherDraws: readonly GeometryDraw[];
	flares: PreparedWorld["flares"];
};

/*
================
sameMatrix
================
*/
function sameMatrix( a: Float32Array | null, b: Float32Array ): boolean {
	if ( !a ) return false;
	for ( let i = 0; i < b.length; i++ ) if ( a[i] !== b[i] ) return false;
	return true;
}

/*
================
sceneryRange
================
*/
function sceneryRange( backgroundDistance: number | undefined ): number {
	const scaled = Math.fround(
		(backgroundDistance ?? DEFAULT_BACKGROUND_DISTANCE) * Math.fround( SCENERY_RANGE_SCALE )
	);
	return Math.min( SCENERY_RANGE_MAX, scaled ) - SCENERY_RANGE_MARGIN;
}

/*
================
createWorldRenderer
================
*/
export function createWorldRenderer(
	budget?: number,
	readAlpha?: ( image: ImageBitmap ) => PickAlpha,
	random?: PresentationRandom,
	sound?: ( event: SoundEvent ) => void,
	spendPixels = false
) {
	const draws = new Map<WorldGroup, GeometryDraw>(), selections: WorldSelections = new Map();
	const pickBounds = new WeakMap<Float32Array, PickBounds>(), pickBlocks = new WeakMap<WorldGroup, Float64Array>();
	const modes: WorldRenderModes = { ground: true, sky: true, mapObjects: true, levelOfDetail: true };
	const layers = createTerrainLayers(), surfaces = createShadowSurfaces();
	const images = createWorldImages( readAlpha, spendPixels );
	// Ground pick bounds and triangles of resident terrain cells (terrain-interaction.ts).
	const terrainPicks = createTerrainPickCache();
	let probe: RenderFrameProbe | undefined, frameWork: FrameWork | undefined, disposed = false;
	const keptPaths = () => [ ...atmosphere.weather.paths(), ...admission.selectionPaths() ];
	const scenes = createWorldScenes( { budget, random, images, draws, selections, layers, pickBounds, keptPaths } );
	const camera = createWorldCamera();
	const atmosphere = createWorldAtmosphere( { random, sound, images } );
	const admission = createWorldAdmission( {
		images,
		scenes,
		camera,
		draws,
		selections,
		layers,
		pickBounds,
		pickBlocks,
		keptPaths,
		frameWork: () => frameWork
	} );
	const decals = createWorldDecals( {
		images,
		scene: () => scenes.current(),
		environment: () => atmosphere.state()
	} );
	const receivers = createShadowReceivers( { images, decals, surfaces } );
	const order = createWorldOrder( { draws, selections, layers, pickBounds, surfaces, receivers } );
	const fades = createWorldFades();
	const terrain = createWorldTerrain( {
		selections,
		layers,
		draws,
		surfaces,
		orderOf: group => order.table.index.get( group )!
	} );
	const walk = createWorldWalk( { order, fades, terrain, selections, draws } );
	const submission = createWorldSubmission( { order, layers, modes } );
	const animation = createWorldAnimation( { random, draws, scene: () => scenes.current(), visible: order.visible } );
	const picking = createWorldPicking( {
		order,
		modes,
		images,
		draws,
		selections,
		pickBounds,
		pickBlocks,
		pickGroups: submission.pickGroups
	} );
	// The last walked view, and the inputs the stationary early-out compares.
	let lastReflection = false, lastView: Float32Array | null = null, lastEye: WorldCamera["eye"] | null = null;
	let retainedTargetX = NaN, retainedTargetZ = NaN, selectedLayerRevision = -1;
	let renderModeRevision = 0, composedRenderModeRevision = -1;
	// Reused per-frame inputs of the owners (no per-frame objects).
	const cameraFrame: CameraFrame = {
		scene: null,
		backgroundDistance: undefined,
		seconds: 0,
		animation,
		probe: undefined
	};
	const atmosphereFrame: AtmosphereFrame = {
		scene: null,
		camera: camera.input(),
		dungeonBlock: undefined,
		aspect: 1,
		seconds: 0,
		viewportWidth: 1,
		viewportHeight: 1,
		backgroundDistance: undefined,
		target: [ 0, 0, 0 ]
	};
	const terrainFrame: TerrainFrame = {
		geometry: null!,
		eyeCellX: 0,
		eyeCellZ: 0,
		fullDetail: false,
		levelOfDetail: true,
		reflectionFrustum: undefined,
		probe: undefined,
		sampleDetails: false
	};
	const extras: FrameDraws = {
		decalDraws: [],
		groundDecalDraws: [],
		sunMarkerDraws: [],
		weatherDraws: [],
		flares: undefined
	};
	const inputs: FrameInputs = {
		aspect: 1,
		seconds: 0,
		viewportWidth: 1,
		viewportHeight: 1,
		backgroundDistance: undefined,
		reflectWater: false
	};

	/*
	================
	reorder

	A new draw order: the walk's and picks' caches go with the old one.
	================
	*/
	function reorder( groups: readonly WorldGroup[] ) {
		order.orderGroups( groups );
		walk.reset();
		picking.reset();
	}

	/*
	================
	commitScene

	The pending scene is complete: it becomes the drawn one.
	================
	*/
	function commitScene( geometry: GeometryCommands, seconds: number ) {
		const previous = scenes.commit( geometry ), current = scenes.current()!;
		camera.commit( current );
		admission.index();
		fades.commit( previous, current );
		animation.reset( current );
		submission.clear();
		lastView = null;
		atmosphere.commitScene( current, seconds );
		order.setObjectOrder( current );
		reorder( current.groups );
	}

	/*
	================
	admit

	Retired scenes go, a settling scene settles, and the pending scene
	takes this frame's share of uploads.
	================
	*/
	function admit( geometry: GeometryCommands, textures: ImageCommands, seconds: number ) {
		scenes.releaseRetired( geometry );
		// A settled frontend scene has no receivers to build from its streams.
		if ( scenes.settleDrawn( geometry ) ) {
			surfaces.reset();
			surfaces.commit();
		}
		if ( admission.upload( geometry, textures ) ) commitScene( geometry, seconds );
		if ( scenes.needsPrune() ) scenes.collectUnused( textures );
	}

	/*
	================
	frameCamera

	The frame's camera in the drawn scene's space.
	================
	*/
	function frameCamera(): WorldCamera {
		cameraFrame.scene = scenes.current();
		cameraFrame.backgroundDistance = inputs.backgroundDistance;
		cameraFrame.seconds = inputs.seconds;
		cameraFrame.probe = probe;
		return camera.frame( cameraFrame );
	}

	/*
	================
	frameAtmosphere

	The atmosphere's inputs for local.
	================
	*/
	function frameAtmosphere( local: WorldCamera ): AtmosphereFrame {
		const requested = camera.input(), frame = atmosphereFrame;
		frame.scene = scenes.current();
		frame.camera = local;
		frame.dungeonBlock = requested.dungeonBlock;
		frame.aspect = inputs.aspect;
		frame.seconds = inputs.seconds;
		frame.viewportWidth = inputs.viewportWidth;
		frame.viewportHeight = inputs.viewportHeight;
		frame.backgroundDistance = inputs.backgroundDistance;
		frame.target[0] = requested.target[0] + camera.offsetX();
		frame.target[1] = requested.target[1];
		frame.target[2] = requested.target[2] + camera.offsetZ();
		return frame;
	}

	/*
	================
	reflectionWater

	The first water group in view, which the mirror reflects.
	================
	*/
	function reflectionWater( frustum: Float64Array ): WorldGroup | undefined {
		if ( !inputs.reflectWater ) return undefined;
		return scenes.current()?.groups.find( group =>
			group.material.water &&
			visibleFrustumSphere( frustum, group.center[0], group.center[1], group.center[2], group.radius )
		);
	}

	/*
	================
	frameView
	================
	*/
	function frameView( local: WorldCamera ): FrameView {
		const matrix = viewProjection( local, inputs.aspect ), frustum = prepareViewFrustum( matrix );
		const waterHeight = reflectionWater( frustum )?.center[1];
		const reflectionMatrix = waterHeight === undefined ?
			undefined :
			waterReflectionMatrix( matrix, waterHeight, local.eye[1] >= waterHeight );
		const reflectionFrustum = reflectionMatrix ? prepareViewFrustum( reflectionMatrix ) : undefined;
		return { camera: local, matrix, frustum, waterHeight, reflectionMatrix, reflectionFrustum };
	}

	/*
	================
	viewChanged

	A mirror re-chooses every frame; otherwise the matrix or eye moved.
	================
	*/
	function viewChanged( view: FrameView ): boolean {
		const reflect = inputs.reflectWater;
		const changed = reflect || lastReflection !== reflect || !sameMatrix( lastView, view.matrix ) || !lastEye ||
			!sameEye( lastEye, view.camera.eye );
		lastReflection = reflect;
		lastEye = view.camera.eye;
		return changed;
	}

	/*
	================
	stationary

	Nothing the walk reads moved: its last verdict stands.
	================
	*/
	function stationary( changed: boolean, targetCellX: number, targetCellZ: number ): boolean {
		return !changed && !fades.changing() && targetCellX === retainedTargetX && targetCellZ === retainedTargetZ &&
			layers.revision() === selectedLayerRevision && renderModeRevision === composedRenderModeRevision;
	}

	/*
	================
	beginTerrain

	The walk's terrain inputs and the frame's terrain cull.
	================
	*/
	function beginTerrain( geometry: GeometryCommands, view: FrameView, changed: boolean, sampleDetails: boolean ) {
		terrain.view( view.frustum, !!view.reflectionFrustum, changed, view.camera, inputs.aspect );
		terrainFrame.geometry = geometry;
		terrainFrame.eyeCellX = cellOf( view.camera.eye[0] );
		terrainFrame.eyeCellZ = cellOf( view.camera.eye[2] );
		terrainFrame.fullDetail = scenes.current()?.terrainDetail === "full";
		terrainFrame.levelOfDetail = modes.levelOfDetail;
		terrainFrame.reflectionFrustum = view.reflectionFrustum;
		terrainFrame.probe = probe;
		terrainFrame.sampleDetails = sampleDetails;
		terrain.begin( terrainFrame );
	}

	/*
	================
	beginWalk

	The walk's per-frame inputs.
	================
	*/
	function beginWalk( geometry: GeometryCommands, view: FrameView, changed: boolean, dt: number ) {
		const frame = walk.frame;
		frame.geometry = geometry;
		frame.scene = scenes.current();
		frame.dungeonBlock = camera.input().dungeonBlock;
		frame.viewChanged = changed;
		frame.eye = view.camera.eye;
		frame.targetCellX = cellOf( view.camera.target[0] );
		frame.targetCellZ = cellOf( view.camera.target[2] );
		frame.frustum = view.frustum;
		frame.reflectionFrustum = view.reflectionFrustum;
		frame.sceneryRange = sceneryRange( inputs.backgroundDistance );
		frame.dt = dt;
		frame.probe = probe;
		frame.sampleDetails = terrainFrame.sampleDetails;
	}

	/*
	================
	select

	The selection walk and the frame's draw list. Both GPU culls
	(index-cull.ts, object-cull.ts) test this view; each ignores it while
	it holds nothing.
	================
	*/
	function select( geometry: GeometryCommands, view: FrameView, changed: boolean, dt: number ) {
		fades.beginWalk();
		lastView = view.matrix;
		picking.view( view.frustum, inputs.seconds );
		geometry.cullView( view.frustum, view.reflectionFrustum ?? null );
		beginTerrain( geometry, view, changed, probe?.sampleDetails?.() ?? false );
		order.adoptStatic( geometry );
		beginWalk( geometry, view, changed, dt );
		const moving = walk.run( terrainFrame.eyeCellX, terrainFrame.eyeCellZ );
		// A pending scene's admission can grow (replace) a layer the current
		// one shares while the camera stands still; that must reopen the walk.
		layers.flush( geometry );
		selectedLayerRevision = layers.revision();
		composedRenderModeRevision = renderModeRevision;
		surfaces.commit();
		fades.endWalk( moving );
		probe?.worldMark?.( "world-selection" );
		retainedTargetX = walk.frame.targetCellX;
		retainedTargetZ = walk.frame.targetCellZ;
		animation.activate();
		submission.compose( view.camera.eye );
	}

	/*
	================
	prepared

	The frame's prepared world.
	================
	*/
	function prepared( view: FrameView, environment: Float32Array ): PreparedWorld {
		const current = scenes.current();
		return {
			decalDraws: extras.decalDraws,
			groundDecalDraws: extras.groundDecalDraws,
			sunMarkerDraws: extras.sunMarkerDraws,
			weatherDraws: extras.weatherDraws,
			flares: extras.flares,
			camera: view.camera,
			waterHeight: view.waterHeight,
			reflectionMatrix: view.reflectionMatrix,
			terrainEnd: submission.terrainEnd(),
			thunder: atmosphere.weather.overlay(),
			matrix: view.matrix,
			draws: submission.selected(),
			persistent: submission.persistent(),
			transparentStart: submission.transparentStart(),
			environment,
			sky: !!current?.environment && modes.sky,
			originRegion: current?.originRegion ?? 0
		};
	}

	/*
	================
	prepareFrame
	================
	*/
	function prepareFrame( geometry: GeometryCommands, textures: ImageCommands ): PreparedWorld {
		const seconds = inputs.seconds;
		probe?.worldBegin?.();
		admit( geometry, textures, seconds );
		const local = frameCamera();
		probe?.worldMark?.( "world-camera" );
		const frame = frameAtmosphere( local ), environment = atmosphere.environment( frame );
		const dt = fades.begin( seconds );
		atmosphere.update( frame, environment );
		extras.flares = atmosphere.flares( frame, environment, dt, textures );
		picking.view( null, seconds );
		const view = frameView( local ), changed = viewChanged( view );
		extras.decalDraws = decals.prepareDecal( geometry, textures );
		extras.groundDecalDraws = decals.prepareFootprints( geometry, textures, seconds );
		// Port-only, custom: the ground rings draw with the ground decals.
		const rings = decals.prepareGroundRings( geometry, textures );
		if ( rings.length ) extras.groundDecalDraws = [ ...extras.groundDecalDraws, ...rings ];
		extras.sunMarkerDraws = decals.prepareSunMarkers( geometry, textures, seconds );
		extras.weatherDraws = atmosphere.weatherDraws( geometry, textures, frame, view.matrix );
		probe?.worldMark?.( "world-environment" );
		if ( stationary( changed, cellOf( local.target[0] ), cellOf( local.target[2] ) ) ) {
			// Every resident object would receive this frame stamp without changing
			// selection or opacity. Materialize those stamps only on the next walk.
			fades.defer();
			walk.idle();
		} else select( geometry, view, changed, dt );
		animation.animate( geometry, seconds );
		probe?.worldMark?.( "world-finalize" );
		return prepared( view, environment );
	}

	/*
	================
	sceneryShown

	A dungeon room's emitter shows while the active block's visibility list
	names it; a placed emitter while its placement was selected shown.
	================
	*/
	function sceneryShown( scene: WorldScene, emitter: SceneryEmitter, blocks: readonly number[] | undefined ) {
		if (
			scene.dungeonVisibility && emitter.dungeonBlock !== undefined && !blocks?.includes( emitter.dungeonBlock )
		) {
			return false;
		}
		const row = fades.fades.find( emitter.placement );
		return row === undefined || fades.shown( row );
	}

	/*
	================
	holderVisible

	An emitter whose compound's sphere is outside the last walked view
	keeps its slot but its clock stops (A9EFB0 ticks attached objects on
	the visible path).
	================
	*/
	function holderVisible( emitter: SceneryEmitter ): boolean {
		const frustum = picking.frustum(), holder = emitter.holder;
		return !frustum || !holder || visibleFrustumSphere( frustum, holder[0], holder[1], holder[2], holder[3] );
	}

	/*
	================
	setMode

	The option's new value; false when it did not change.
	================
	*/
	function setMode( key: keyof WorldRenderModes, enabled: boolean ): boolean {
		if ( modes[key] === enabled ) return false;
		modes[key] = enabled;
		return true;
	}

	/*
	================
	modeKey
	================
	*/
	function modeKey( mode: number ): keyof WorldRenderModes | null {
		if ( mode === GRAPHIC_OPTION_GROUND ) return "ground";
		if ( mode === GRAPHIC_OPTION_SKY ) return "sky";
		if ( mode === GRAPHIC_OPTION_MAP_OBJECTS ) return "mapObjects";
		return mode === GRAPHIC_OPTION_LEVEL_OF_DETAIL ? "levelOfDetail" : null;
	}

	/*
	================
	forgetView

	Every derived view is dropped (device loss, disposal).
	================
	*/
	function forgetView() {
		reorder( [] );
		order.clearObjectOrder();
		lastEye = null;
		lastView = null;
		terrain.invalidate();
		submission.clear();
	}

	return {
		profile( value: RenderFrameProbe | undefined ) {
			probe = value;
		},
		/*
		================
		frameWork

		Admission shares the runtime budget with optional actor work. Keep the
		resident scene and collision usable until the replacement is complete.
		================
		*/
		frameWork( value: FrameWork ) {
			frameWork = value;
		},
		/*
		================
		dungeonLights

		The resident scene's authored per-block dungeon lights, published to
		the character renderer so actors standing in a block are lit by its
		nearest entry (dungeon-lights.ts).
		================
		*/
		dungeonLights: () => scenes.current()?.dungeonLights,
		/*
		================
		night
		================
		*/
		night(): boolean {
			const current = scenes.current();
			return !!current && atmosphere.night( current, picking.seconds() );
		},
		/*
		================
		characterShadows

		Retain terrain clipping by grid bounds; each changed point still gets
		its exact triangle rejection, UV projection and native attenuation.
		================
		*/
		characterShadows: (
			candidates: readonly ShadowCandidate[],
			geometry: GeometryCommands,
			textures: ImageCommands
		) => receivers.characterShadows( candidates, geometry, textures ),
		/*
		================
		scenery

		A dungeon room's emitters follow its meshes: retail draws a block's
		objects only while the active block's visibility list names it (the
		walk's dungeonVisibility test), so torches in hidden rooms and on
		other floors neither draw nor take actor slots.
		================
		*/
		scenery() {
			const current = scenes.current(), block = camera.input().dungeonBlock;
			if ( !current?.scenery?.length ) return null;
			const blocks = current.dungeonVisibility && block !== undefined ?
				current.dungeonVisibility[block] :
				undefined;
			return {
				emitters: current.scenery.filter( emitter => sceneryShown( current, emitter, blocks ) ),
				night: atmosphere.night( current, picking.seconds() ),
				holderVisible
			};
		},
		pickInterface: picking.pickInterface,
		interfaceCenters: picking.interfaceCenters,
		pick: picking.pick,
		occludes: picking.occludes,
		occlusionScope: picking.occlusionScope,
		/*
		================
		blockHides

		True when the dungeon room block is not among those the room
		activeBlock draws (the same dungeonVisibility list that culls the
		scenery). The character presenter passes the same frame's navigation
		block, so a character and its room's scenery switch on the frame the
		viewer crosses. With no active room nothing hides.
		================
		*/
		blockHides( block: number, activeBlock?: number ) {
			const current = scenes.current();
			if ( !current?.dungeonVisibility || activeBlock === undefined ) return false;
			const visible = current.dungeonVisibility[activeBlock];
			return visible !== undefined && !visible.includes( block );
		},
		/*
		================
		pickGround
		================
		*/
		pickGround: ( ray: PickRay ) => pickTerrainCells( decals.cells(), ray, terrainPicks ),
		footprints: ( value: readonly Footprint[] ) => decals.footprints( value ),
		sunDropMarkers: ( value: readonly SunDropMarker[] ) => decals.sunDropMarkers( value ),
		groundRings: ( value: readonly GroundRing[] ) => decals.groundRings( value ),
		selectionDecal: ( value: DecalState ) => decals.selectionDecal( value ),
		weather: ( value: WeatherOptions | null ) => atmosphere.setWeather( value ),
		/*
		================
		worldLayers

		The seasonal layers to draw; an equal set keeps the resident lists.
		================
		*/
		worldLayers( value: ReadonlySet<number> ) {
			if ( sameWorldLayers( value, order.eventLayers() ) ) return;
			order.worldLayers( value );
		},
		clock: ( value: { timeOfDay: number; lunarDay: number; } | null ) => atmosphere.setClock( value ),
		settle: ( sceneId: string ): boolean => !disposed && scenes.settle( sceneId ),
		/*
		================
		cancelPending
		================
		*/
		cancelPending() {
			if ( disposed ) return;
			scenes.cancelPending();
			admission.index();
		},
		/*
		================
		adopt
		================
		*/
		adopt(
			lease: WorldSceneLease,
			detail?: WorldScene["terrainDetail"],
			terrainParts: readonly WorldTerrainPart[] = []
		) {
			if ( disposed ) throw new Error( "World renderer disposed" );
			if ( detail !== undefined && detail !== "full" && detail !== "distance" ) {
				throw new Error( "Invalid terrain detail policy" );
			}
			scenes.adopt( lease, detail, terrainParts );
			admission.index();
		},
		/*
		================
		scene
		================
		*/
		scene( scene: WorldScene | null ) {
			if ( !scene ) atmosphere.clearScene();
			if ( disposed ) throw new Error( "World renderer disposed" );
			scenes.scene( scene );
			admission.index();
		},
		/*
		================
		camera
		================
		*/
		camera( value: WorldCamera ) {
			if ( camera.set( value ) ) lastView = null;
		},
		smoothCamera: ( enabled: boolean ) => camera.smooth( enabled ),
		setCameraCollision: ( enabled: boolean ) => camera.collision( enabled ),
		neededTextures: () => admission.missing(),
		/*
		================
		texture
		================
		*/
		texture( path: string, image: WorldTexture, alpha?: PickAlpha ) {
			if ( disposed ) {
				closeTexture( image );
				throw new Error( "World renderer disposed" );
			}
			admission.texture( path, image, alpha );
		},
		/*
		================
		releaseRetired

		The release half of prepare, safe to run while no frame can
		(world-scenes.ts releaseRetired).
		================
		*/
		releaseRetired( geometry: GeometryCommands, textures: ImageCommands ) {
			scenes.releaseRetired( geometry );
			if ( scenes.needsPrune() ) scenes.collectUnused( textures );
		},
		/*
		================
		prepare
		================
		*/
		prepare(
			geometry: GeometryCommands,
			textures: ImageCommands,
			aspect: number,
			seconds = 0,
			viewportWidth = 1,
			viewportHeight = 1,
			backgroundDistance?: number,
			reflectWater = false,
			enableDynamicAnimation = false
		): PreparedWorld {
			animation.setDynamic( enableDynamicAnimation );
			inputs.aspect = aspect;
			inputs.seconds = seconds;
			inputs.viewportWidth = viewportWidth;
			inputs.viewportHeight = viewportHeight;
			inputs.backgroundDistance = backgroundDistance;
			inputs.reflectWater = reflectWater;
			return prepareFrame( geometry, textures );
		},
		/*
		================
		setRenderMode

		One graphic option negated by the console's render family. The
		options gate the composed draws only: the walk still selects, uploads
		and caches every group, so picking never notices, exactly as the
		native options gate render passes and nothing else. A level-of-detail
		change re-chooses every terrain cell at once - native recomputes the
		per-cell LOD byte on each update (8B7F1D) - so the terrain selections
		and their eye-cell stamps are dropped and the next frame counts as
		view-changed. Options this renderer does not own are ignored.
		================
		*/
		setRenderMode( mode: number, enabled: boolean ) {
			const key = modeKey( mode );
			if ( !key || !setMode( key, enabled ) ) return;
			if ( key === "levelOfDetail" ) {
				selections.clear();
				order.table.walk.cell.fill( NaN );
				lastEye = null;
				terrain.rechoose();
			}
			renderModeRevision++;
		},
		/*
		================
		invalidate

		The device is gone: every GPU resource is made again.
		================
		*/
		invalidate() {
			decals.invalidate();
			atmosphere.weather.invalidate();
			forgetView();
			animation.reset( undefined, true );
			draws.clear();
			layers.clear();
			selections.clear();
			images.invalidate();
			scenes.invalidate();
			admission.index();
		},
		/*
		================
		stats
		================
		*/
		stats(): WorldRenderStats {
			return {
				sceneId: scenes.current()?.id ?? null,
				lostSceneId: scenes.lostSceneId(),
				pendingGroups: Math.max( admission.pendingGroups(), camera.preparing() ? 1 : 0 ),
				residentGroups: draws.size,
				visibleGroups: submission.selected().length,
				staticGroups: order.table.staticGroups.length,
				walkedGroups: walk.walkedGroups(),
				walkReasons: { ...order.table.walkReasons },
				triangles: walk.triangles(),
				pendingTextures: admission.pendingTextures(),
				bundleRebuilds: submission.rebuilds(),
				weather: atmosphere.weather.stats()
			};
		},
		/*
		================
		dispose
		================
		*/
		dispose( geometry: GeometryCommands | null, textures: ImageCommands | null ) {
			if ( disposed ) return;
			disposed = true;
			animation.dispose();
			decals.dispose( geometry );
			atmosphere.weather.dispose( geometry );
			forgetView();
			camera.dispose();
			fades.clear();
			for ( const [group, draw] of draws ) if ( geometry && !layers.member( group ) ) geometry.release( draw );
			layers.dispose( geometry );
			images.dispose( textures );
			scenes.dispose();
			draws.clear();
			selections.clear();
			admission.index();
		}
	};
}
