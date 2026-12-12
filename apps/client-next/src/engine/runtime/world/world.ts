/*
===========================================================================

world.ts - region admission and the follow camera presentation

Owns the world asset transaction: which region scene is loading, its asset
jobs, the scene's admission into the renderer, its failure and recovery,
and whether a loading screen is due. The rest has its own owner:

- world-camera.ts: the camera it draws from (follow, free-fly and track
  playback, the scripted cameras, the zoom ease);
- region-catalog.ts: which published bundle draws a region;
- future-scene.ts: the one predicted neighbouring scene;
- terrain-parts.ts: the region terrain outdoor scenes compose.

===========================================================================
*/

import { sampleFootstepSurface, type SoundTerrain } from "@/engine/foundation/audio/terrain-sounds";
import { decodeNativeTexture } from "@/engine/foundation/assets/native-texture";
import type { AssetOwner, AssetResult } from "@/engine/contracts/assets";
import type { Renderer } from "@/engine/contracts/runtime";
import type { Pose } from "@/engine/contracts/gameplay";
import type { CameraInput } from "@/engine/contracts/input";
import type { FollowCameraTarget } from "@/engine/contracts/scene";
import type { PresentationRandom } from "@/engine/contracts/presentation-random";
import type { CameraScript } from "@/engine/contracts/camera-script";
import type { CameraWaypoint } from "@/engine/foundation/ui/camera-waypoints";
import type { FreeCameraKeys } from "@/engine/foundation/rendering/free-camera";
import { assetFailure, assetFailurePath, createAssetRecovery } from "@/engine/foundation/assets/asset-recovery";
import { featuresAt } from "@/engine/foundation/world/plane";
import { sectorX, sectorY } from "@/engine/foundation/world/world-space";
import { createTerrainParts } from "./terrain-parts";
import { type CameraStep, createWorldCamera } from "./world-camera";
import {
	createRegionCatalog,
	dungeonPath,
	isPublished,
	MAX_WORLD_BYTES,
	objectsPath,
	REGION_CATALOG_PATH
} from "./region-catalog";
import { createFutureScene, type Outdoor } from "./future-scene";

// The largest texture an asset request may return.
const MAX_TEXTURE_BYTES = 16 << 20;
// Texture requests the stream keeps in flight at most.
const TEXTURE_JOBS = 3;
// A native .texture arrives as bytes; a .dds or a .png is decoded by the
// asset worker.
const NATIVE_TEXTURE_SUFFIX = ".texture";
const DDS_SUFFIX = ".dds";
// progress: requested (its objects in flight), then admitted, the rest
// shared by the resident groups.
const PROGRESS_REQUESTED = 0.25;
const PROGRESS_ADMITTED = 0.5;

type Transaction =
	| { phase: "idle"; }
	| { phase: "catalog" | "loading" | "ready"; region: number; }
	| { phase: "failed"; region: number; error: string; };
type Job = { kind: "catalog" | "world" | "texture"; path: string; outdoor?: Outdoor; };
type WorldResult = Extract<AssetResult, { kind: "world"; }>;
type Failure = { error: string; path?: string; };

/*
================
continuous

Two regions are continuous for the stream when both sit on the
outdoor plane and their sectors touch: a walk crosses one border at a
time, so it never leaves a gap the displayed scene cannot cover. The
same region counts as continuous.
================
*/
function continuous( a: number, b: number ): boolean {
	return featuresAt( a ).sectorFrames && featuresAt( b ).sectorFrames &&
		Math.abs( sectorX( a ) - sectorX( b ) ) <= 1 &&
		Math.abs( sectorY( a ) - sectorY( b ) ) <= 1;
}

/*
================
textureFormat

The asset worker's decode for a texture path: none for a native
.texture (decoded here), else DDS or PNG.
================
*/
function textureFormat( path: string ): "dds" | "png" | undefined {
	if ( path.endsWith( NATIVE_TEXTURE_SUFFIX ) ) return undefined;
	return path.toLowerCase().endsWith( DDS_SUFFIX ) ? "dds" : "png";
}

/*
================
closeImages
================
*/
function closeImages( result: WorldResult ) {
	for ( const row of result.images ?? [] ) row.image.close();
}

/*
================
createWorldStream
================
*/
export function createWorldStream(
	assets: AssetOwner,
	renderer: Renderer,
	origin: string,
	random: PresentationRandom
) {
	const camera = createWorldCamera( renderer, random );
	const recovery = createAssetRecovery();
	const catalog = createRegionCatalog();
	// The latest failure's facts for the incident its terminal state
	// files (#2337): the error text and the asset it was loading.
	// terminalFailure hands each terminal episode out exactly once.
	let lastFailure: Failure | undefined, reportedFailure: Failure | undefined;
	let displayedRegion: number | null = null;
	// A discontinuous region change the displayed scene has not caught
	// up with. Walking keeps the scene; only a jump asks for a screen.
	let jumped = false;
	let soundTerrain: readonly SoundTerrain[] = [];
	// Port-only, not native (#5802): the dungeon floor grid is sampled
	// only while the Experimental row is on.
	let dungeonFootsteps = false;
	let transaction: Transaction = { phase: "idle" }, disposed = false;
	// Region terrain composed into outdoor scenes (terrain-parts.ts). The
	// worker resolves a neighbour only when it has an outdoor bundle.
	const terrain = createTerrainParts(
		assets,
		origin,
		region => catalog.missionRegion( region )?.bundlePublicPath,
		region => catalog.hasOutdoor( region )
	);
	const future = createFutureScene( { assets, terrain, catalog, origin } );
	// The outdoor scene loading now, and its objects once decoded: it is
	// admitted when every region of its terrain is resident.
	let outdoor: Outdoor | null = null, waiting: WorldResult | null = null;
	let previous: Pose | null = null;
	const jobs = new Map<number, Job>();
	// The camera's step, refilled every step rather than allocated.
	const cameraStep: CameraStep = { pose: null, nowMs: 0, events: [] };

	/*
	================
	cancelTransaction
	================
	*/
	function cancelTransaction() {
		for ( const id of jobs.keys() ) assets.cancel( id );
		jobs.clear();
		if ( waiting ) closeImages( waiting );
		waiting = null;
		outdoor = null;
		renderer.cancelWorldUpdate();
	}

	/*
	================
	admit

	A decoded scene into the renderer, its images handed over; the images
	not handed over when it throws are closed.
	================
	*/
	function admit( result: WorldResult, scene?: Outdoor ) {
		let transferred = 0;
		try {
			renderer.adoptWorld( result.world, undefined, scene ? terrain.parts( scene.regions ) : undefined );
			if ( scene ) terrain.keepAround( scene.region );
			soundTerrain = result.soundTerrain ?? [];
			for ( const row of result.images ?? [] ) {
				transferred++;
				renderer.setWorldTexture( row.path, row.image );
			}
		} catch ( error ) {
			for ( const row of (result.images ?? []).slice( transferred ) ) row.image.close();
			throw error;
		}
	}

	/*
	================
	load

	One asset job. The worker returns a DDS texture's picking mask with it
	(pick-alpha.ts).
	================
	*/
	function load( path: string, kind: Job["kind"], scene?: Outdoor ) {
		if ( !isPublished( path ) ) throw new Error( "World asset path is not published" );
		const texture = kind === "texture";
		const id = assets.request(
			new URL( path, origin ).href,
			kind === "world" ? MAX_WORLD_BYTES : MAX_TEXTURE_BYTES,
			kind === "world" ? "world" : texture ? textureFormat( path ) : undefined,
			texture ? { pickAlpha: true } : undefined
		);
		jobs.set( id, { kind, path, ...(scene ? { outdoor: scene } : {}) } );
	}

	/*
	================
	startOutdoor
	================
	*/
	function startOutdoor( region: number, bundle: string ) {
		const anchor = terrain.begin( region );
		outdoor = { region, regions: terrain.neighbourhood( region ) };
		load( objectsPath( bundle, anchor ), "world", outdoor );
		terrain.request( outdoor.regions );
	}

	/*
	================
	settleFailure

	A failed transaction is forgotten when the pose leaves its region or
	its recovery is due. Teleports and rapid crossings must not wait for
	obsolete transactions.
	================
	*/
	function settleFailure( pose: Pose, nowMs: number ) {
		if ( transaction.phase === "failed" && transaction.region !== pose.regionId ) {
			recovery.reset();
			transaction = { phase: "idle" };
		}
		if ( transaction.phase === "failed" && recovery.due( nowMs ) ) transaction = { phase: "idle" };
		if ( transaction.phase !== "loading" || transaction.region === pose.regionId ) return;
		cancelTransaction();
		recovery.reset();
		transaction = { phase: "idle" };
	}

	/*
	================
	receiveTexture

	A texture job's result: a native .texture's bytes decoded here, or the
	worker's image.
	================
	*/
	function receiveTexture( job: Job, result: AssetResult ): boolean {
		if ( result.kind === "bytes" && job.path.endsWith( NATIVE_TEXTURE_SUFFIX ) ) {
			renderer.setWorldTexture( job.path, decodeNativeTexture( new Uint8Array( result.buffer ) ) );
			return true;
		}
		if ( result.kind !== "image" ) return false;
		renderer.setWorldTexture( job.path, result.image, result.alpha );
		return true;
	}

	/*
	================
	receive

	One finished job's result: the catalog, a scene (an outdoor one waits
	for its terrain), or a texture. A failure or a result of the wrong
	kind throws.
	================
	*/
	function receive( job: Job, result: AssetResult ) {
		if ( result.kind === "error" ) throw assetFailure( `${job.path}: ${result.error}`, result.transient, job.path );
		if ( job.kind === "catalog" && result.kind === "bytes" ) {
			catalog.adopt( result.buffer );
			transaction = { phase: "idle" };
			return;
		}
		if ( job.kind === "world" && result.kind === "world" ) {
			if ( job.outdoor ) waiting = result;
			else admit( result );
			return;
		}
		if ( job.kind === "texture" && receiveTexture( job, result ) ) return;
		if ( result.kind === "image" ) result.image.close();
		throw new Error( "World asset result type mismatch" );
	}

	/*
	================
	receiveJobs
	================
	*/
	function receiveJobs() {
		for ( const [id, job] of jobs ) {
			const result = assets.take( id );
			if ( !result ) continue;
			jobs.delete( id );
			receive( job, result );
		}
	}

	/*
	================
	stepOutdoor

	The loading outdoor scene, admitted once its terrain is resident. No
	pose means the player has left this scene (the dock, the title): the
	retained scene takes what already landed but issues no new work. The
	incoming scene's stage may only ask for an asset slot at its own step,
	ahead of this one in the frame, and a stream that refills behind it
	every frame leaves it none until the whole queue drains (#1975). The
	stream resumes with the next world pose.
	================
	*/
	function stepOutdoor( pose: Pose | null ) {
		if ( !outdoor || transaction.phase !== "loading" ) return;
		if ( pose ) terrain.request( outdoor.regions );
		if ( !waiting || !terrain.ready( outdoor.regions ) ) return;
		const result = waiting;
		waiting = null;
		admit( result, outdoor );
	}

	/*
	================
	requestTextures

	The textures the renderer needs, at most TEXTURE_JOBS in flight.
	================
	*/
	function requestTextures( needed: readonly string[] ) {
		for ( const path of needed ) {
			if ( jobs.size >= TEXTURE_JOBS || assets.available() === 0 ) break;
			if ( ![ ...jobs.values() ].some( job => job.path === path ) ) load( path, "texture" );
		}
	}

	/*
	================
	settleScene

	A loading or ready scene's textures requested (with a pose), and the
	transaction ready once nothing is left to load or admit.
	================
	*/
	function settleScene( pose: Pose | null ) {
		if ( transaction.phase !== "loading" && transaction.phase !== "ready" ) return;
		const needed = renderer.neededWorldTextures();
		if ( pose ) requestTextures( needed );
		const stats = renderer.worldStats();
		if ( jobs.size || waiting || needed.length || stats.pendingTextures !== 0 || stats.pendingGroups !== 0 ) return;
		displayedRegion = transaction.region;
		transaction = { phase: "ready", region: transaction.region };
	}

	/*
	================
	trackPose

	The pose followed: a discontinuous region change marks a jump, and a
	pose back within the displayed scene's reach clears it. Returns the
	prior pose.
	================
	*/
	function trackPose( pose: Pose ): Pose | null {
		const prior = previous;
		previous = { ...pose };
		const from = prior?.regionId ?? displayedRegion;
		if ( from !== null && from !== pose.regionId && !continuous( from, pose.regionId ) ) jumped = true;
		if ( displayedRegion !== null && continuous( displayedRegion, pose.regionId ) ) jumped = false;
		return prior;
	}

	/*
	================
	reuseDisplayed

	A failed neighbour transaction leaves the displayed scene intact:
	returning to its region needs no duplicate admission. Weather or
	selection textures can be demanded after scene admission; reusing the
	scene must not renew a failed texture's recovery budget.
	================
	*/
	function reuseDisplayed( region: number ) {
		const stats = renderer.worldStats();
		const loading = stats.pendingTextures || stats.pendingGroups || renderer.neededWorldTextures().length;
		transaction = { phase: loading ? "loading" : "ready", region };
	}

	/*
	================
	adoptFuture

	The predicted scene becomes the transaction, when one was prepared for
	region.
	================
	*/
	function adoptFuture( region: number ): boolean {
		const prepared = future.take( region );
		if ( !prepared ) return false;
		transaction = { phase: "loading", region };
		terrain.begin( region );
		outdoor = prepared.outdoor;
		if ( prepared.result ) waiting = prepared.result;
		else jobs.set( prepared.job, { kind: "world", path: prepared.path, outdoor } );
		terrain.request( outdoor.regions );
		return true;
	}

	/*
	================
	loadRegion

	A new transaction for region: a dungeon's own scene (outdoor terrain is
	not kept meanwhile), the catalog first, or the region's outdoor scene.
	================
	*/
	function loadRegion( region: number ) {
		if ( !featuresAt( region ).regionCatalog ) {
			transaction = { phase: "loading", region };
			terrain.clear();
			load( dungeonPath( region ), "world" );
			return;
		}
		if ( !catalog.loaded() ) {
			transaction = { phase: "catalog", region };
			load( REGION_CATALOG_PATH, "catalog" );
			return;
		}
		transaction = { phase: "loading", region };
		const entry = catalog.missionRegion( region );
		if ( !entry ) throw new Error( `No published region ${region}` );
		startOutdoor( region, entry.bundlePublicPath );
	}

	/*
	================
	begin

	The transaction for the pose's region, when none runs: the displayed
	scene reused, the prediction adopted, or the region loaded.
	================
	*/
	function begin( pose: Pose ) {
		const busy = transaction.phase !== "idle";
		if ( busy && !(transaction.phase === "ready" && transaction.region !== pose.regionId) ) return;
		if ( displayedRegion === pose.regionId ) {
			reuseDisplayed( pose.regionId );
			return;
		}
		if ( adoptFuture( pose.regionId ) ) return;
		future.dropOther( pose.regionId );
		if ( assets.available() === 0 ) return;
		loadRegion( pose.regionId );
	}

	/*
	================
	advance
	================
	*/
	function advance( pose: Pose | null, nowMs: number ) {
		if ( pose ) settleFailure( pose, nowMs );
		future.poll();
		receiveJobs();
		terrain.poll();
		stepOutdoor( pose );
		if ( pose ) future.requestTerrain();
		settleScene( pose );
		if ( !pose ) {
			future.forget();
			previous = null;
			return;
		}
		const prior = trackPose( pose );
		const displayed = transaction.phase === "ready" && transaction.region === pose.regionId;
		if ( displayed && catalog.loaded() ) future.predict( pose, prior );
		begin( pose );
	}

	/*
	================
	fail

	A step's failure: the transaction and every load stop, and the failure
	is recorded for its recovery and its incident.
	================
	*/
	function fail( pose: Pose | null, error: unknown, nowMs: number ) {
		const region = transaction.phase === "idle" ? pose?.regionId ?? 0 : transaction.region;
		cancelTransaction();
		future.clear();
		terrain.cancelPending();
		transaction = { phase: "failed", region, error: String( error ) };
		lastFailure = { error: String( error ), path: assetFailurePath( error ) };
		recovery.failed( error, nowMs );
	}

	/*
	================
	forgetScene

	Every load, the terrain and the followed pose dropped.
	================
	*/
	function forgetScene() {
		recovery.reset();
		cancelTransaction();
		future.forget();
		terrain.clear();
		previous = null;
		soundTerrain = [];
		displayedRegion = null;
		jumped = false;
	}

	/*
	================
	step
	================
	*/
	function step(
		pose: Pose | null,
		input?: CameraInput,
		target?: FollowCameraTarget | null,
		block?: number,
		nowMs = 0,
		events: readonly CameraScript[] = []
	) {
		if ( disposed ) return;
		cameraStep.pose = pose;
		cameraStep.camera = input;
		cameraStep.target = target;
		cameraStep.block = block;
		cameraStep.nowMs = nowMs;
		cameraStep.events = events;
		camera.step( cameraStep );
		try {
			advance( pose, nowMs );
			if ( transaction.phase === "ready" ) recovery.reset();
		} catch ( error ) {
			fail( pose, error, nowMs );
		}
	}

	/*
	================
	progress
	================
	*/
	function progress(): number {
		if ( transaction.phase !== "loading" && transaction.phase !== "ready" ) return 0;
		if ( waiting || [ ...jobs.values() ].some( job => job.kind === "world" ) ) return PROGRESS_REQUESTED;
		const stats = renderer.worldStats();
		const total = Math.max( 1, stats.residentGroups + stats.pendingGroups + stats.pendingTextures );
		return PROGRESS_ADMITTED + (1 - PROGRESS_ADMITTED) * stats.residentGroups / total;
	}

	/*
	================
	loadingRegion

	Only a discontinuous pose asks for a loading screen: native 0x7292E0
	builds it for world entry and the server's region reset alone (a
	teleport already brings its own screen through travel). A walk crosses
	one border at a time, so a stream that lags behind keeps the displayed
	scene until the region it needs is admitted.
	================
	*/
	function loadingRegion(): number | undefined {
		if ( !jumped || !previous || displayedRegion === null || displayedRegion === previous.regionId ) {
			return undefined;
		}
		if ( transaction.phase === "ready" || transaction.phase === "failed" ) return undefined;
		return continuous( displayedRegion, previous.regionId ) ? undefined : previous.regionId;
	}

	/*
	================
	terminalFailure

	The failure that ended this stream's retries, once per episode: a
	permanent failure at once, a transient one only when its automatic
	retries are used up. The runtime files it as a client incident
	(#2337); a later failure is a new episode and reports again under its
	own facts.
	================
	*/
	function terminalFailure() {
		if ( transaction.phase !== "failed" || recovery.reconnecting() ) return undefined;
		const failure = lastFailure;
		if ( !failure || failure === reportedFailure ) return undefined;
		reportedFailure = failure;
		return {
			error: failure.error,
			path: failure.path,
			transient: recovery.transient(),
			attempts: recovery.attempts()
		};
	}

	/*
	================
	retry

	A failed transaction starts over, when transientOnly allows it.
	================
	*/
	function retry( transientOnly: boolean ) {
		if ( disposed || transaction.phase !== "failed" ) return;
		if ( transientOnly && !recovery.transient() ) return;
		recovery.reset();
		transaction = { phase: "idle" };
	}

	return {
		setFieldOfView( degrees: number ) {
			if ( !disposed ) camera.setFieldOfView( degrees );
		},
		setFreeCamera( free: boolean ) {
			if ( !disposed ) camera.setFree( free );
		},
		setSpectatorCamera( on: boolean ) {
			if ( !disposed ) camera.setSpectator( on );
		},
		spectatorFocus() {
			return disposed ? null : camera.spectatorFocus();
		},
		setFreeCameraSpeed( speed: number ) {
			if ( !disposed ) camera.setFreeSpeed( speed );
		},
		setFreeCameraKeys( keys: FreeCameraKeys | null ) {
			if ( !disposed ) camera.setFreeKeys( keys );
		},
		setCameraWaypoints( keyframes: readonly CameraWaypoint[] ) {
			if ( !disposed ) camera.setWaypoints( keyframes );
		},
		setCameraPlaying( playing: boolean ) {
			if ( !disposed ) camera.setPlaying( playing );
		},
		setCameraCollision( collision: boolean ) {
			if ( !disposed ) camera.setCollision( collision );
		},
		pumpCameraScripts( nowMs: number ) {
			if ( !disposed ) camera.pumpScripts( nowMs );
		},
		step,
		soundSurface: ( pose: Pose ) => sampleFootstepSurface( soundTerrain, pose, dungeonFootsteps ),
		dungeonFootsteps: ( value: boolean ) => {
			dungeonFootsteps = value;
		},
		ready: () => transaction.phase === "ready" && previous?.regionId === transaction.region,
		progress,
		loadingRegion,
		error: () => transaction.phase === "failed" ? transaction.error : null,
		reconnecting: () => transaction.phase === "failed" && recovery.reconnecting(),
		terminalFailure,
		retryTransient: () => retry( true ),
		retry: () => retry( false ),
		/*
		================
		reset
		================
		*/
		reset() {
			if ( disposed ) return;
			camera.reset();
			forgetScene();
			transaction = { phase: "idle" };
			renderer.setWorld( null );
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			if ( disposed ) return;
			disposed = true;
			camera.dispose();
			forgetScene();
			catalog.clear();
		}
	};
}
