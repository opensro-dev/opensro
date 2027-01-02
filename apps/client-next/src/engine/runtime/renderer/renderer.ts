import { createHarbour } from "@/engine/foundation/gameplay/harbour";
/*
===========================================================================

renderer.ts - GPU resource lifetime and ordered scene, character and UI passes

===========================================================================
*/
import { placement as pipaPlacement } from "@/engine/foundation/rendering/world-math";
import { scaleBasis } from "@/engine/foundation/rendering/world-math";
import { createDiningDraw } from "./dining-draw";
import { createDartDraw } from "./dart-draw";
import { tavernArt, teaSteam } from "@/engine/foundation/rendering/tavern";
import { pierAt } from "@/engine/foundation/gameplay/tavern-walk";
import { sailsObscurePier, shipArt } from "@/engine/foundation/rendering/treasure-ship";
import {
	shipTransform,
	ferryBoatGeometry,
	helmGeometry,
	gangwayGeometry,
	gangwayTransforms,
	helmTransform
} from "@/engine/foundation/rendering/ferry-boat";
import { createWake } from "@/engine/foundation/rendering/ship-wake";
import { freeNativeTexture } from "@/engine/foundation/assets/received-file";
import { pickVolumeDepth } from "@/engine/foundation/rendering/pick-volume";
import { createFireworksStage } from "./fireworks-stage";
import { shownWeather } from "@/engine/foundation/rendering/shown-weather";
import {
	backgroundDrawDistance,
	brightnessGamma,
	defaultVideoOptions,
	videoOptions
} from "@/engine/foundation/rendering/video-options";
import { browserDisplayClass, phoneDisplay, sceneRenderScale } from "@/engine/foundation/ui/experimental-display";
import { videoPreferences } from "@/engine/foundation/ui/experimental-render";
import { uiTextureResidency } from "@/engine/foundation/rendering/ui-texture-residency";
import { cameraBasis } from "@/engine/foundation/rendering/world-math";
import { createPortrait } from "./characters/portrait";
import { clearLabelPoints, createLabelPoints, createWorldLabelProjection } from "@/engine/foundation/ui/world-labels";
import { damageTextAssets } from "@/engine/foundation/ui/damage-text";
import { pickDestination } from "@/engine/foundation/rendering/pick-destination";
import type { PresentationRandom } from "@/engine/contracts/presentation-random";
import { readPickAlpha } from "./readback/readback";
import { pickRay, pickRayProjector, type PickRay } from "@/engine/foundation/rendering/picking";
import { viewProjection } from "@/engine/foundation/rendering/world-math";
import { prepareUi, createUiPreparation, DOLL2_TEXTURE, PORTRAIT_CAPACITY } from "@/engine/foundation/ui/ui";
import { dollBounds, DOLL_FRONT, viewerCamera } from "@/engine/foundation/rendering/viewer-camera";
import { createCharacters } from "./characters/characters";
import { createWorldRenderer } from "./world/world";
import { copyGeometry } from "@/engine/foundation/rendering/geometry";
import type { Geometry } from "@/engine/contracts/geometry";
import { createDeviceRecovery, newDeviceCures } from "@/engine/foundation/rendering/device-recovery";
import { createStartWatch, pictureOptions, startStallError } from "@/engine/foundation/rendering/device-start";
import { avoidsIndirectDraws } from "@/engine/foundation/rendering/gpu-facts";
import { createDevice } from "./device/device";
import { createSurface } from "./surface/surface";
import { createFrame } from "./frame/frame";
import { createStaleDrawGuard } from "./frame/stale-draws";
import type { Renderer } from "@/engine/contracts/runtime";
import type { SurfaceOwner, FrameOwner, ImageDraw, GeometryDraw, WorldPersistent } from "./internal/gpu-contract";
import { hypot3 } from "@/engine/foundation/math/hypot";
import type { UiTexture } from "@/engine/contracts/texture";
import { regionRelativeXZ, worldAudioPosition } from "@/engine/foundation/world/world-space";
// The Environment uniform's diffuse and ambient vec4s (pipelines.ts struct
// order: zenith, horizon, diffuse, ambient) and the sun-direction vec4 after
// the native 336 bytes (environment-block.ts), as worldEnvironment packs them.
const ENVIRONMENT_DIFFUSE = 8;
const ENVIRONMENT_AMBIENT = 12;
const ENVIRONMENT_SUN_DIRECTION = 84;
// A portrait or doll's character owner: it prepares on the world's
// geometry at time 0, so it leaves the GPU render clock to the world's
// owner, as it leaves the actor table (createCharacters world).
const PORTRAIT_OWNER = { world: false };
// A stale-draw report's release stack when the page runs without the
// draw-release-stacks probe (bootstrap.ts diagnosticsFromQuery).
const RELEASE_STACKS_OFF = "(release stacks are off; reload with ?draw-release-stacks=1 to record them)";
const INVENTORY_DOLL_WIDTH = 176;
const INVENTORY_DOLL_HEIGHT = 318;
// A pick casts a 3x3 grid of rays; the centre ray (row 1, column 1 of
// the grid) is index 4, and the neighbour rays sit this fraction of the
// pick surface away from it.
const PICK_GRID_SIZE = 3;
const PICK_CENTRE_RAY = 4;
const PICK_RAY_NEIGHBOUR_OFFSET = .016;

/*
================
liveRunPlaces

The static runs' places (WorldPersistent.at, indices into the scene's
draws) in the guarded world list, which lacks the stale draws the guard
dropped: each place moves back by the dropped draws before it, so a run
keeps its native place among the walked draws.
================
*/
function liveRunPlaces( at: readonly number[], draws: readonly GeometryDraw[], live: readonly GeometryDraw[] ) {
	if ( live.length === draws.length ) return at;
	const kept = new Set( live );
	return at.map( place => {
		let dropped = 0;
		for ( let i = 0; i < place; i++ ) if ( !kept.has( draws[i]! ) ) dropped++;
		return place - dropped;
	} );
}

/*
================
withStaticRuns

The world's draws with the static object runs back at their places
(WorldPersistent.at), in native draw order: for a pass that draws its own
list (the water mirror), not for the frame, which records the runs apart.
================
*/
function withStaticRuns( draws: readonly GeometryDraw[], persistent: WorldPersistent | undefined ): GeometryDraw[] {
	if ( !persistent ) return [ ...draws ];
	const merged: GeometryDraw[] = [];
	let next = 0;
	for ( let k = 0; k < persistent.blocks.length; k++ ) {
		const at = persistent.at[k]!;
		for ( ; next < at; next++ ) merged.push( draws[next]! );
		for ( let drawIndex = 0, drawList = persistent.blocks[k]!; drawIndex < drawList.length; drawIndex++ ) {
			const draw = drawList[drawIndex]!;
			merged.push( draw );
		}
	}
	for ( ; next < draws.length; next++ ) merged.push( draws[next]! );
	return merged;
}

/*
================
PickGrid

A pick's projection: the projector for the stored pick view, the
picked point, and the pick surface's size.
================
*/
interface PickGrid {
	readonly project: ( x: number, y: number ) => PickRay | null;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

/*
================
pickRayRow

One row of the pick's ray grid, or null when the projection fails for
any of its rays: a pick with a missing ray does not count.
================
*/
function pickRayRow( grid: PickGrid, row: number ): PickRay[] | null {
	const rays: PickRay[] = [];
	for ( let col = 0; col < PICK_GRID_SIZE; col++ ) {
		const ray = grid.project(
			Math.trunc( grid.x * grid.width + (col - 1) * grid.width * PICK_RAY_NEIGHBOUR_OFFSET ) / grid.width,
			Math.trunc( grid.y * grid.height + (row - 1) * grid.height * PICK_RAY_NEIGHBOUR_OFFSET ) / grid.height
		);
		if ( !ray ) return null;
		rays.push( ray );
	}
	return rays;
}

/*
================
pickRays

The pick's whole ray grid, or null when any ray fails to project.
================
*/
function pickRays( grid: PickGrid ): PickRay[] | null {
	const rays: PickRay[] = [];
	for ( let row = 0; row < PICK_GRID_SIZE; row++ ) {
		const rowRays = pickRayRow( grid, row );
		if ( !rowRays ) return null;
		rays.push( ...rowRays );
	}
	return rays;
}

/*
================
GatePick

One teleport gate's pick scan: the gate, the pick rays and their
origin region, the scenery veto, and the running winner (its ray and
distance) the gate's rays must beat.
================
*/
interface GatePick {
	readonly gate: import("@/engine/contracts/world").EntityState;
	readonly rays: readonly PickRay[];
	readonly origin: number;
	readonly visible: ( ray: number, depth: number ) => boolean;
	readonly hitRay: number;
	readonly best: number;
}

/*
================
gatePick

The gate's winning ray, or null when no ray reaches it past the
running winner: the centre ray takes the gate from a non-centre
winner even at a longer distance, the rule pickEntity applies.
CITeleportGate 8764C0: translation-only box, independent of map meshes.
================
*/
function gatePick( pick: GatePick ): { depth: number; ray: number; distance: number; } | null {
	const b = pick.gate.teleport;
	if ( !b ) throw Error( "Missing gate pick bounds" );
	const [gx, gz] = regionRelativeXZ( pick.origin, pick.gate );
	const matrix = new Float32Array( [
		1,
		0,
		0,
		0,
		0,
		1,
		0,
		0,
		0,
		0,
		1,
		0,
		gx,
		pick.gate.y,
		gz,
		1
	] );
	let winner: { depth: number; ray: number; distance: number; } | null = null,
		hitRay = pick.hitRay,
		best = pick.best;
	for ( let r = 0; r < pick.rays.length; r++ ) {
		const depth = pickVolumeDepth( pick.rays[r]!, [
			-b.radius,
			-b.height,
			-b.radius,
			b.radius,
			b.height,
			b.radius
		], matrix );
		if ( depth === null ) continue;
		// #4125: the same scenery veto as the character pick.
		if ( !pick.visible( r, depth ) ) continue;
		const ray = pick.rays[r]!,
			distance = depth * hypot3( ray.delta[0]!, ray.delta[1]!, ray.delta[2]! );
		if ( distance < best || (hitRay !== PICK_CENTRE_RAY && r === PICK_CENTRE_RAY) ) {
			winner = { depth, ray: r, distance };
			hitRay = r;
			best = distance;
		}
	}
	return winner;
}

/*
================
DeferredQuery

One frame's deferred particle visibility query: the eligible effects'
points, the scene matrix, and the colour and depth it tests against.
================
*/
interface DeferredQuery {
	readonly points: Float32Array;
	readonly matrix: Float32Array;
	readonly color: GPUTextureView;
	readonly depth: GPUTextureView;
}

/*
================
createRenderer
================
*/
export function createRenderer(
	canvas: HTMLCanvasElement,
	random?: PresentationRandom,
	sound?: ( event: import("@/engine/contracts/audio").SoundEvent ) => void,
	diagnostics: import("@/engine/contracts/runtime").RuntimeDiagnostics = {},
	harbour = createHarbour()
): Renderer {
	let video = defaultVideoOptions();
	// Experimental > Video, all off (native) until the saved preference arrives.
	let experimental = videoPreferences();
	// #1806: a phone gets the Phone resolution cap. Read once, through the
	// one display-class reader the UI runtime also uses: the display class
	// does not change while the page lives.
	const phone = phoneDisplay( browserDisplayClass() );
	const fireworks = createFireworksStage( phone );
	const portrait = createPortrait( createCharacters( undefined, PORTRAIT_OWNER ) );
	// A released draw never reaches a submit; the report names who kept it.
	// The character owner publishes a fresh array on a rebuild. A retained
	// frame can reuse its partition, but still goes through the release guard.
	let partitioned: GeometryDraw[] | undefined;
	const characterDraws: GeometryDraw[] = [], deferredCharacterDraws: GeometryDraw[] = [];
	// frame.draw records the world synchronously before any deferred tail.
	// Keep the array capacity across frames, dropping obsolete references.
	const worldDraws: GeometryDraw[] = [];
	const staleDraws = createStaleDrawGuard(
		draw => device.geometry()?.releasedDraw?.( draw ),
		stale =>
			console.error(
				`[SRO renderer] stale draw: list "${stale.list}" still held a released draw ` +
					`(index ${stale.index} of ${stale.listLength}, released ${stale.releasedMsAgo} ms ago); ` +
					"dropped it instead of submitting destroyed storage. Released by:\n" +
					(stale.releaseStack || RELEASE_STACKS_OFF)
			)
	);
	let portraitDepth: import("./internal/gpu-contract").DepthTarget | null = null;
	// The local portrait owns its own target above.
	const partyPortraits = Array.from(
		{ length: PORTRAIT_CAPACITY - 1 },
		() => createPortrait( createCharacters( undefined, PORTRAIT_OWNER ) )
	);
	const dollCharacters = createCharacters( undefined, PORTRAIT_OWNER );
	const doll = createPortrait( dollCharacters );
	let dollWidth = 0, dollHeight = 0;
	let dollDepth: import("./internal/gpu-contract").DepthTarget | null = null;
	// The second doll (the pet window's wolf beside the bag's player).
	const doll2 = createPortrait( createCharacters( undefined, PORTRAIT_OWNER ) );
	let doll2Width = 0, doll2Height = 0;
	let doll2Depth: import("./internal/gpu-contract").DepthTarget | null = null;
	/*
	================
	dollCamera

	A doll's camera: its own, or framed from the actor's bind bounds when it
	asks to fit (undefined until the model is loaded, then the fixed camera).
	================
	*/
	function dollCamera( input: NonNullable<import("@/engine/contracts/ui").UiQuad["doll"]>, aspect: number ) {
		if ( input.camera || !input.fit ) return input.camera;
		const bounds = characters.bindBounds( input.gid );
		return bounds ? viewerCamera( dollBounds( bounds ), DOLL_FRONT, aspect ) : undefined;
	}
	/*
	================
	prepareDoll2

	The pet window's doll pass for this frame: prepare the wolf, size
	its depth target to the doll's rect, and hand back the pass the
	device draws with every other portrait.
	================
	*/
	function prepareDoll2(
		doll2Input: NonNullable<import("@/engine/contracts/ui").UiQuad["doll"]>,
		timeSeconds: number
	) {
		const r = uiProduct!.scene.quads.find( quad => quad.texture === DOLL2_TEXTURE )!.rect,
			w2 = Math.max( 1, Math.ceil( r[2] ) ),
			h2 = Math.max( 1, Math.ceil( r[3] ) ),
			draws = doll2.prepare(
				characters.portraitSource( doll2Input.gid ),
				device.geometry()!,
				device.images()!,
				{
					yaw: doll2Input.yaw,
					seconds: timeSeconds,
					aspect: w2 / h2,
					camera: dollCamera( doll2Input, w2 / h2 )
				}
			);
		if ( !doll2Depth || doll2Width !== w2 || doll2Height !== h2 ) {
			doll2Depth?.dispose();
			doll2Depth = device.surfaceCommands()!.createDepth( w2, h2 );
			doll2Width = w2;
			doll2Height = h2;
		}
		// The device draws every portrait pass alike; the wolf rides that list.
		return {
			target: device.portraitTarget( DOLL2_TEXTURE, w2, h2 ),
			depth: doll2Depth.view,
			draws: device.geometry()!.singleSampled( staleDraws.live( "doll2", draws ) )
		};
	}
	const uiPreparation = createUiPreparation();
	// World labels the UI vertex stage projects (world-labels.ts): a still
	// label keeps its packed GPU records through a camera move.
	const labelProjection = createWorldLabelProjection(), labelPoints = createLabelPoints();
	let uiProduct: ReturnType<typeof prepareUi> | null = null;
	const uiTextures = new Map<string, UiTexture>(), dirtyUi = new Set<string>();
	let residentUi = new Set<string>(), residentUiProduct: ReturnType<typeof prepareUi> | null = null;
	// The damage text a scene's world annotations show (setDamageText), drawn
	// each frame; its glyphs stay resident while such a scene is.
	let damageRows: readonly import("@/engine/contracts/damage-text").DamageText[] = [];
	const damageTextures = damageTextAssets();
	const world = createWorldRenderer( undefined, readPickAlpha, random, sound, phone ),
		characters = createCharacters( random, {}, harbour );
	// Stale-draw release stacks cost an Error per released draw: a probe only.
	const releaseStacks = diagnostics.drawReleaseStacks === true;
	// The clock of this renderer's device starts: a start that outlives
	// its leg's bound is replaced like a loss (#5174, device-start.ts).
	const startWatch = createStartWatch( performance.now() );
	let device = createDevice(
		diagnostics.gpuTiming,
		diagnostics.gpuAnimation !== false,
		false,
		false,
		releaseStacks,
		false,
		startWatch.answeredLate
	);
	// Whether this page's devices draw without indirect draws from now on: once
	// a chip hung, every replacement does (gpu-facts.ts avoidsIndirectDraws).
	let directDraws = false;
	let lastSceneWidth = 0, lastSceneHeight = 0, lastSceneScale = 0;
	// The options that scene was drawn with (experimental is replaced, never changed).
	let lastVideo = experimental, lastBloom = false;
	const deviceRecovery = createDeviceRecovery();
	// The texture features of the first device that learns them; the variant
	// is chosen once per page. A device lost before it learned them hands over
	// to its replacement (followFeatures); once no device will, they are empty,
	// so native texture reads never wait on a renderer that gave up.
	let settleFeatures: ( features: readonly string[] ) => void = () => {};
	const textureFeatures = new Promise<readonly string[]>( resolve => {
		settleFeatures = resolve;
	} );
	const followFeatures = ( owner: ReturnType<typeof createDevice> ) =>
		void owner.textureFeatures().then( settleFeatures );
	followFeatures( device );
	let surface: SurfaceOwner | null = null, frame: FrameOwner | null = null;
	let transformDirty = false, instancesDirty = false;
	const wakes = new Map<number, { wake: ReturnType<typeof createWake>; draw: GeometryDraw | null; }>();
	let boats: readonly (ReturnType<typeof import("@/engine/foundation/gameplay/ship-deck").shipPose> & {
		gid: number;
		wheel: number;
	})[] = [];
	const ship = shipArt();
	const tavern = tavernArt();
	const dartDraw = createDartDraw( harbour );
	const diningDraw = createDiningDraw( harbour );
	let steam: ReturnType<typeof teaSteam> | undefined, steamDraw: GeometryDraw | null = null;
	let pipaDraw: GeometryDraw | null = null;
	let tavernImage: ImageDraw | null = null;
	let tavernDraw: GeometryDraw | null = null, tavernRegion = 0, activeRoom = -1, drawnRoom = -1;
	let sails: GeometryDraw | null = null;
	let boatDraw: GeometryDraw | null = null;
	let helmDraw: GeometryDraw | null = null;
	let gangwayDraw: GeometryDraw | null = null;
	let mesh: Geometry | null = null, meshDraw: GeometryDraw | null = null;
	let source: ImageBitmap | null = null, draw: ImageDraw | null = null;
	let presentationCamera: import("@/engine/foundation/animation/entity-lod").LodPoint | null = null;
	let soundListener: import("@/engine/contracts/audio").SoundListener | null = null;
	let pickView: Float32Array | null = null, pickOrigin = 0, pickWidth = 1, pickHeight = 1;
	let preview: import("@/engine/contracts/scene").WorldCamera | null = null;
	let gates: readonly import("@/engine/contracts/world").EntityState[] = [];
	let disposed = false, failure: string | null = null, failureStack: string | null = null;
	// The static block revision whose draws were last checked live.
	// A memory refusal the frame met (a readback the GPU could not stage,
	// a target it could not allocate) or a readback rejected by a lost
	// device is the device's to cure: hand it down so the paced
	// replacement runs instead of ending here (#2866; the lost-device
	// readback, owner 2026-12-06).
	const frameFailed = ( error: unknown ) => {
		if ( newDeviceCures( error ) ) {
			device.fail( error );
			return;
		}
		failure = String( error );
		// The text alone left live "Invalid animation layer" and "Buffer
		// unmapped" failures with nothing to find their throw by (#4504).
		failureStack = error instanceof Error && typeof error.stack === "string" ? error.stack : null;
	};
	/*
	================
	failUnlessDisposed

	A frame failure after the renderer was disposed is not a failure:
	the disposed renderer has already settled its own state.
	================
	*/
	function failUnlessDisposed( error: unknown ): void {
		if ( !disposed ) frameFailed( error );
	}
	/*
	================
	launchDeferredQuery

	Send one frame's deferred particle visibility query: the answer
	lands between frames (deliverDeferred), so the frame never waits
	for the queue to drain (#2573).
	================
	*/
	function launchDeferredQuery( query: DeferredQuery ): void {
		device.particleQuery( query.points, query.matrix, query.color, query.depth ).then( results => {
			if ( !disposed ) characters.deliverDeferred( results );
		} ).catch( failUnlessDisposed );
	}
	/*
	================
	applyUiDemand

	Move the UI textures to the residency the prepared scene demands:
	release first, so window replacement cannot transiently exceed the
	device budget. CPU bitmaps stay warm for reopen.
	================
	*/
	function applyUiDemand() {
		const demand = uiTextureResidency(
			uiProduct?.scene ?? null,
			uiTextures,
			residentUi,
			dirtyUi,
			uiProduct?.scene.damageText ? damageTextures : []
		);
		for ( let idIndex = 0, idList = demand.release; idIndex < idList.length; idIndex++ ) {
			const id = idList[idIndex]!;
			device.uiTexture( id, null );
		}
		// A texture residency refuses stays out of the resident set: its
		// quads draw absent, and the next UI change asks for it again once
		// room may have freed, instead of the refusal ending the session.
		const resident = new Set( demand.needed );
		for ( let idIndex2 = 0, idList2 = demand.upload; idIndex2 < idList2.length; idIndex2++ ) {
			const id = idList2[idIndex2]!;
			if ( !device.uiTexture( id, uiTextures.get( id )! ) ) resident.delete( id );
		}
		residentUi = resident;
		residentUiProduct = uiProduct;
		dirtyUi.clear();
	}
	/*
	================
	restartDevice

	Replace the device with a fresh one and restart the start clock.
	Only renderer state restarts: the runtime's simulation and assets
	remain owned and live. The recovery paths (a due replacement, a
	stalled start) share this; the caller counts the attempt
	(deviceRecovery.began).
	================
	*/
	const restartDevice = () => {
		const lost = {
			error: device.error(),
			stage: device.startStage(),
			facts: device.adapterFacts(),
			drew: lastSceneScale > 0,
			bindGroups: device.gpuAllocations().bindGroups,
			directDraws
		};
		directDraws = avoidsIndirectDraws( directDraws, lost.facts, lost.error );
		lastSceneWidth = lastSceneHeight = lastSceneScale = 0;
		partitioned = undefined;
		worldDraws.length = characterDraws.length = deferredCharacterDraws.length = 0;
		portraitDepth?.dispose();
		portraitDepth = null;
		portrait.invalidate();
		for ( let childIndex = 0, childList = partyPortraits; childIndex < childList.length; childIndex++ ) {
			const child = childList[childIndex]!;
			child.invalidate();
		}
		dollDepth?.dispose();
		dollDepth = null;
		doll.invalidate();
		doll2Depth?.dispose();
		doll2Depth = null;
		doll2.invalidate();
		surface?.dispose();
		surface = null;
		frame = null;
		draw = null;
		boatDraw = null;
		gangwayDraw = null;
		tavernDraw = null;
		tavernImage = null;
		pipaDraw = null;
		diningDraw.clear();
		dartDraw.clear();
		steamDraw = null;
		wakes.clear();
		sails = null;
		helmDraw = null;
		meshDraw = null;
		characters.invalidate();
		world.invalidate();
		device.dispose();
		// Read which attempt this is before began() counts it: the
		// software attempt asks the browser for its fallback adapter.
		const fallbackAdapter = deviceRecovery.fallback();
		deviceRecovery.began();
		residentUi.clear();
		residentUiProduct = null;
		device = createDevice(
			diagnostics.gpuTiming,
			diagnostics.gpuAnimation !== false,
			true,
			fallbackAdapter,
			releaseStacks,
			directDraws,
			startWatch.answeredLate
		);
		startWatch.replaced( performance.now(), lost );
		followFeatures( device );
		device.textureOptions( video.records[video.active][8] === 1, video.records[video.active][9]! );
		device.experimentalVideo( experimental );
		for ( const id of uiTextures.keys() ) dirtyUi.add( id );
	};
	/*
	================
	endStalledStart

	A start that outlived its leg's bound: replaced like a lost device
	while the watch and the recovery budget allow, then failed for good,
	so the runtime surfaces the failure instead of playing blind.
	================
	*/
	const endStalledStart = () => {
		if ( startWatch.replaceStalled() && deviceRecovery.pending() ) {
			restartDevice();
			return;
		}
		device.fail( startStallError( device.startStage() ) );
	};
	// Port-only (the 3D viewer): the studio light written over the frame
	// environment, or null for the environment's own.
	let viewerLight: import("@/engine/contracts/runtime").ViewerLight | null = null;
	return {
		/*
		================
		worldView

		Diagnostics borrow no mutable renderer storage and perform no GPU work.
		The picking view already contains camera collision and viewport aspect.
		================
		*/
		worldView() {
			if ( disposed || failure || !pickView || device.phase() !== "running" ) return null;
			return { matrix: pickView.slice(), originRegion: pickOrigin, width: pickWidth, height: pickHeight };
		},
		/*
		================
		setFrameWork
		================
		*/
		setFrameWork( value ) {
			world.frameWork( value );
			characters.frameWork( value );
		},
		/*
		================
		setTeleportGates
		================
		*/
		setTeleportGates( entities ) {
			gates = entities.filter( e => e.kind === "teleport" ).map( e => ({
				...e,
				teleport: e.teleport ? { ...e.teleport } : undefined
			}) );
		},
		/*
		================
		maintenance

		The release half of a frame for a tab that cannot display one: a
		hidden page still adopts scenes and retires actors, and without this
		drain their scenes, draws and texture sources wait for the next
		visible frame (BUG-070). Outside a frame the device destroys at once.
		================
		*/
		maintenance() {
			if ( disposed || failure || device.phase() !== "running" ) return;
			const geometry = device.geometry(), images = device.images();
			if ( !geometry || !images ) return;
			world.releaseRetired( geometry, images );
			characters.releaseRetired( geometry );
		},
		scenery: world.scenery,
		/*
		================
		videoOptions
		================
		*/
		videoOptions( value ) {
			const next = videoOptions( value ), before = video.records[video.active], after = next.records[next.active];
			video = next;
			if ( before[8] !== after[8] || before[9] !== after[9] ) {
				device.textureOptions( after[8] === 1, after[9]! );
				frame = null;
			}
		},
		/*
		================
		enchantSparks

		Read by the character presenter when it assembles an appearance.
		================
		*/
		enchantSparks() {
			return experimental.enchantSparks;
		},
		/*
		================
		vHidesCompanions

		Read by the character presenter when V is held.
		================
		*/
		vHidesCompanions() {
			return experimental.vHidesCompanions;
		},
		/*
		================
		dungeonBlockHides

		Port-only, not native (owner 2026-11-21: the default, no row): a
		character whose navmesh room the local player's room does
		not draw is neither drawn nor picked, as that room's scenery is not
		drawn. `activeBlock` is the same frame's navigation block, so a
		character and its room switch on the frame the viewer crosses.
		================
		*/
		dungeonBlockHides( block, activeBlock ) {
			return world.blockHides( block, activeBlock );
		},
		/*
		================
		experimentalVideo
		================
		*/
		experimentalVideo( value ) {
			const sceneTargetChanged = value.hdrToneMap !== experimental.hdrToneMap ||
				value.msaa !== experimental.msaa;
			experimental = value;
			device.experimentalVideo( value );
			world.smoothCamera( value.smoothCamera );
			if ( sceneTargetChanged && draw ) {
				// The fullscreen image draw carries its pipeline; re-upload
				// it for the new scene format and sample count.
				device.images()?.release( draw );
				draw = null;
			}
			frame = null;
		},
		setFootprints: world.footprints,
		setSunDropMarkers: world.sunDropMarkers,
		setGroundRings: world.groundRings,
		setSelectionDecal: world.selectionDecal,
		/*
		================
		pickGround
		================
		*/
		pickGround( x, y ) {
			if ( disposed || failure || !pickView || device.phase() !== "running" || !pickOrigin ) return null;
			const raw = pickRay( pickView, x, y );
			if ( !raw ) return null;
			const length = hypot3( raw.delta[0]!, raw.delta[1]!, raw.delta[2]! );
			if ( !length ) return null;
			const ray = { start: raw.start, delta: raw.delta.map( v => v / length * 1000 ) };
			return { originRegion: pickOrigin, ray, terrainDepth: world.pickGround( ray ) };
		},
		/*
		================
		pickDestination
		================
		*/
		pickDestination( x, y ) {
			if ( disposed || failure || !pickView || device.phase() !== "running" ) return null;
			const ray = pickRay( pickView, x, y );
			if ( !ray ) return null;
			const depth = world.pick( ray, 1, true );
			return depth === null ? null : pickDestination( ray, depth, pickOrigin );
		},
		/*
		================
		pickFrontendCharacter
		================
		*/
		pickFrontendCharacter( x, y, ids ) {
			if ( disposed || failure || !pickView || device.phase() !== "running" ) return null;
			const ray = pickRay( pickView, x, y );
			return ray ? characters.pickFrontend( ray, ids ) : null;
		},
		frontendRaceCenters: world.interfaceCenters,
		/*
		================
		pickFrontendRace
		================
		*/
		pickFrontendRace( x, y ) {
			const ray = pickView ? pickRay( pickView, x, y ) : null;
			return ray ? world.pickInterface( ray ) : null;
		},
		/*
		================
		readDoll

		The doll target's last rendered frame (port-only: the 3D viewer's
		still). Rejects when no doll has been drawn.
		================
		*/
		readDoll() {
			return device.readPortrait( "__doll" );
		},
		/*
		================
		characterBounds

		Port-only (the 3D viewer's framing): an actor's scaled bind-pose bounds.
		================
		*/
		characterBounds( gid ) {
			return characters.bindBounds( gid );
		},
		/*
		================
		setViewerLight

		Port-only (the 3D viewer's page, which draws no world): replaces the
		environment's diffuse and ambient colours and the light's direction
		for every following frame.
		The game never calls it, so its portraits keep the native light.
		================
		*/
		setViewerLight( light ) {
			viewerLight = light ?
				{ diffuse: [ ...light.diffuse ], ambient: [ ...light.ambient ], direction: [ ...light.direction ] } :
				null;
		},
		// Port-only (character-emitters.ts restartRandom): the 3D viewer draws the doll.
		restartParticleRandom: dollCharacters.restartParticleRandom,
		/*
		================
		setCharacterPreview
		================
		*/
		setCharacterPreview( camera ) {
			preview = camera ? structuredClone( camera ) : null;
		},
		/*
		================
		pickEntity
		================
		*/
		pickEntity( x, y, excluded, blindHeld = false, filtered = false ) {
			if ( disposed || failure || !pickView || device.phase() !== "running" ) return null;
			const project = pickRayProjector( pickView );
			if ( !project ) return null;
			const rays = pickRays( { project, x, y, width: pickWidth, height: pickHeight } );
			if ( !rays ) return null;
			// #4125 (owner ruling 2026-11-23: a native bug is not copied):
			// a pick counts only where scenery does not reach the target
			// first. The occlusion-only scene pick answers that for one
			// ray at the hit's depth; water and blend-add surfaces never
			// veto (world.pick's occlusion material rules).
			// One occlusion scope for the whole pick: a skinned prop is posed
			// once for all nine rays and every candidate (world.occlusionScope).
			const occludes = world.occlusionScope(),
				visible = ( ray: number, depth: number ) => !occludes( rays[ray]!, depth );
			let hit = characters.pick( rays, excluded, blindHeld, filtered, visible ),
				best = hit ?
					hit.depth * hypot3( rays[hit.ray]!.delta[0]!, rays[hit.ray]!.delta[1]!, rays[hit.ray]!.delta[2]! ) :
					Infinity;
			for ( let gateIndex = 0, gateList = gates; gateIndex < gateList.length; gateIndex++ ) {
				const gate = gateList[gateIndex]!;
				const picked = gatePick( {
					gate,
					rays,
					origin: pickOrigin,
					visible,
					hitRay: hit ? hit.ray : -1,
					best
				} );
				if ( picked ) {
					hit = { gid: gate.gid, depth: picked.depth, ray: picked.ray };
					best = picked.distance;
				}
			}
			// Native 692680 returns the winning entity virtual pick directly -
			// map scenery is not a second veto there (698740 consumes that
			// same winner), which is the through-wall pick #4125 fixes. The
			// veto above is the deliberate deviation the issue's ruling
			// orders; the winner rule itself is unchanged.
			return hit?.gid ?? null;
		},
		setUi: scene => {
			if ( disposed ) throw new Error( "Renderer disposed" );
			uiProduct = uiPreparation.prepare( scene );
		},
		/*
		================
		setDamageText
		================
		*/
		setDamageText( rows ) {
			damageRows = rows;
		},
		/*
		================
		setUiTexture

		A replaced or dropped texture gives back its pixels: a bitmap is
		closed, a native texture's levels are freed.
		================
		*/
		setUiTexture( id, image ) {
			const old = uiTextures.get( id );
			if ( old !== image && old instanceof ImageBitmap ) old.close();
			else if ( old && old !== image && "kind" in old ) freeNativeTexture( old );
			if ( image ) uiTextures.set( id, image );
			else uiTextures.delete( id );
			dirtyUi.add( id );
		},
		characterParticleSnapshot: characters.particleSnapshot,
		characterParticleTime: characters.particleTime,
		presentationNight: () => world.night(),
		characterLocalMatrix: characters.localMatrix,
		characterMatrix: characters.matrix,
		characterSocket: characters.socket,
		retainCharacterModels: characters.retain,
		setCharacterAssembly: characters.assembly,
		characterStats: characters.stats,
		/*
		================
		takeDegradations

		A replaced device, and every character snapshot owner's held-clock
		reports since the last take: the world's rows and each portrait
		preview's.
		================
		*/
		takeDegradations() {
			return [
				...startWatch.takeDegradations(),
				...characters.takeDegradations(),
				...portrait.takeDegradations(),
				...partyPortraits.flatMap( child => child.takeDegradations() ),
				...doll.takeDegradations(),
				...doll2.takeDegradations()
			];
		},
		presentationCamera: () => presentationCamera,
		presentationView: () => characters.presentationView(),
		audioListener: () => soundListener,
		// Experimental > Hide weather draws the world clear (shown-weather.ts).
		setWeather: value => world.weather( shownWeather( value, experimental.hideWeather ) ),
		setFireworks: value => fireworks.set( value ),
		setWorldLayers: value => world.worldLayers( value ),
		setWorldClock: value => world.clock( value ),
		setCharacterModel: characters.model,
		setCharacterAnimation: characters.animation,
		/*
		================
		setBoat
		================
		*/
		setBoat( ships, room ) {
			activeRoom = room ?? -1;
			boats = ships;
		},
		setCharacterActors: characters.actors,
		setCharacterSlots: characters.slots,
		characterActors: characters.currentActors,
		cancelWorldUpdate: () => world.cancelPending(),
		textureFeatures: () => textureFeatures,
		settleWorld: sceneId => world.settle( sceneId ),
		setWorld: scene => world.scene( scene ),
		setWorldRenderMode: ( mode, enabled ) => {
			world.setRenderMode( mode, enabled );
			characters.setRenderMode( mode, enabled );
		},
		adoptWorld: ( lease, detail, terrain ) => world.adopt( lease, detail, terrain ),
		setWorldCamera: camera => world.camera( camera ),
		setWorldCameraCollision: enabled => world.setCameraCollision( enabled ),
		setWorldTexture: ( path, image, alpha ) => world.texture( path, image, alpha ),
		neededWorldTextures: () => world.neededTextures(),
		worldStats: () => ({ ...world.stats(), bundleRecords: frame?.stats?.() }),
		/*
		================
		setGeometryInstances
		================
		*/
		setGeometryInstances( instances ) {
			if ( disposed || !mesh ) throw new Error( "No owned geometry" );
			if (
				!(instances instanceof Float32Array) || instances.length % 16 || instances.length > 4096 * 16 ||
				!instances.every( Number.isFinite )
			) throw new Error( "Invalid instance matrices" );
			if (
				mesh.instances?.length === instances.length &&
				mesh.instances.every( ( value, index ) => value === instances[index] )
			) return;
			mesh = { ...mesh, instances: instances.slice() };
			instancesDirty = true;
		},
		/*
		================
		setGeometryTransform
		================
		*/
		setGeometryTransform( transform ) {
			if ( disposed || !mesh ) throw new Error( "No owned geometry" );
			if (
				!(transform instanceof Float32Array) || transform.length !== 16 || !transform.every( Number.isFinite )
			) throw new Error( "Invalid geometry transform" );
			for ( let i = 0; i < 16; i++ ) {
				if ( mesh.transform[i] !== transform[i] ) {
					mesh.transform.set( transform );
					transformDirty = true;
					break;
				}
			}
		},
		/*
		================
		setGeometry
		================
		*/
		setGeometry( data ) {
			if ( disposed ) throw new Error( "Renderer disposed" );
			const replacement = data ? copyGeometry( data ) : null;
			if ( meshDraw ) device.geometry()?.release( meshDraw );
			meshDraw = null;
			transformDirty = false;
			instancesDirty = false;
			mesh = replacement;
		},
		/*
		================
		setImage
		================
		*/
		setImage( image ) {
			if ( disposed ) {
				image?.close();
				throw new Error( "Renderer disposed" );
			}
			if ( image === source ) return;
			if ( draw ) device.images()?.release( draw );
			draw = null;
			source?.close();
			source = image;
		},
		adapterFacts: () => device.adapterFacts(),
		gpuAllocations: () => device.gpuAllocations(),
		startState: () => ({
			devicePhase: device.phase(),
			startStage: device.startStage(),
			devicesStarted: startWatch.devicesStarted(),
			deviceAgeMs: startWatch.ageMs( performance.now() ),
			...(lastSceneScale ?
				{
					sceneWidth: lastSceneWidth,
					sceneHeight: lastSceneHeight,
					sceneScalePercent: lastSceneScale,
					...pictureOptions( lastBloom, lastVideo )
				} :
				{})
		}),
		gpuTiming: () => ({
			enabled: diagnostics.gpuTiming === true,
			...(device.gpuTiming() ??
				{ supported: false, skipped: 0, failed: 0, attempted: 0, completed: 0, omittedPasses: 0, samples: [] })
		}),
		gpuWork: () => device.gpuWork(),
		// A failure with attempts left is a device still starting: the runtime
		// ends the session on "failed", and the simulation is fine (#2337).
		phase: () =>
			disposed ?
				"disposed" :
				failure ?
				"failed" :
				device.phase() === "failed" && device.recoverable() && deviceRecovery.pending() ?
				"starting" :
				device.phase(),
		error: () => failure ?? device.error(),
		// Only a running device may hold a frame back: frame() also drives a
		// lost one's replacement.
		frameQueueFull: () => !disposed && !failure && device.phase() === "running" && device.frameQueueFull(),
		errorStack: () => failure ? failureStack : null,
		/*
		================
		frame
		================
		*/
		frame( viewport, timeSeconds = 0, frameId, probe, crowdFrame ) {
			probe?.renderBegin();
			characters.profile( probe );
			world.profile( probe );
			if ( disposed || failure ) {
				return;
			}
			// The device whose frame is open. Everything below prepares, records and
			// submits inside that bracket, so a resource an owner releases on the way
			// outlives the command buffers that name it (device/retirement.ts).
			let open: ReturnType<typeof createDevice> | null = null;
			try {
				const nowMs = performance.now();
				if (
					device.phase() === "failed" && device.recoverable() && deviceRecovery.due( nowMs, device.error() )
				) {
					restartDevice();
				}
				// A start that never finishes is a loss that never reports:
				// a request the browser never answers leaves the session in
				// the world with nothing drawn and no error (#5174).
				if ( device.phase() === "starting" && startWatch.stalled( device.startStage(), nowMs ) ) {
					endStalledStart();
				}
				if ( device.phase() === "failed" && !(device.recoverable() && deviceRecovery.pending()) ) {
					settleFeatures( [] );
				}
				if ( device.phase() !== "running" ) {
					return;
				}
				deviceRecovery.running( nowMs );
				startWatch.running();
				open = device;
				open.beginFrame();
				if ( !surface ) {
					surface = createSurface( canvas, device.surfaceCommands()!, device.format() );
					frame = createFrame( device.commands()! );
				}
				if ( !frame ) frame = createFrame( device.commands()! );
				if ( residentUiProduct !== uiProduct || dirtyUi.size ) applyUiDemand();
				if ( source && !draw ) draw = device.images()!.upload( source );
				if ( mesh && !meshDraw ) {
					meshDraw = device.geometry()!.upload( mesh );
					transformDirty = false;
					instancesDirty = false;
				} else if ( mesh && meshDraw && transformDirty ) {
					device.geometry()!.updateTransform( meshDraw, mesh.transform );
					transformDirty = false;
				}
				if ( mesh?.instances && meshDraw && instancesDirty ) {
					meshDraw = device.geometry()!.updateInstances( meshDraw, mesh.instances );
					instancesDirty = false;
				}
				probe?.renderMark( "renderer-setup" );
				const scene = world.prepare(
					device.geometry()!,
					device.images()!,
					viewport.width / Math.max( 1, viewport.height ),
					timeSeconds,
					viewport.width,
					viewport.height,
					backgroundDrawDistance( video ),
					!preview && video.records[video.active][4] === 1,
					video.records[video.active][12] === 1
				);
				scene.environment[83] = video.records[video.active][6] === 1 ? 1 : 0;
				if ( viewerLight ) {
					scene.environment.set( viewerLight.diffuse, ENVIRONMENT_DIFFUSE );
					scene.environment.set( viewerLight.ambient, ENVIRONMENT_AMBIENT );
					scene.environment.set( viewerLight.direction, ENVIRONMENT_SUN_DIRECTION );
				}
				const shadowOn = experimental.sunShadow && !preview;
				// Smooth bloom temporarily supplies the base pass. Leave the saved Video bank untouched.
				const bloomOn = !preview && (experimental.floatBloom || video.records[video.active][11] === 1);
				characters.dungeonLights( preview ? undefined : world.dungeonLights() );
				device.worldView( scene.matrix, scene.environment, shadowOn, viewerLight !== null );
				presentationCamera = {
					regionId: scene.originRegion,
					x: scene.camera.eye[0],
					y: scene.camera.eye[1],
					z: scene.camera.eye[2]
				};
				probe?.renderMark( "world-prepare" );
				pickView = scene.matrix;
				pickOrigin = scene.originRegion;
				pickWidth = viewport.width;
				pickHeight = viewport.height;
				const basis = cameraBasis( scene.camera );
				soundListener = {
					position: worldAudioPosition( {
						regionId: scene.originRegion,
						x: scene.camera.eye[0],
						y: scene.camera.eye[1],
						z: scene.camera.eye[2]
					} ),
					forward: basis.forward,
					up: basis.up
				};
				const characterFrame = characters.prepare(
					device.geometry()!,
					device.images()!,
					preview ? 0 : scene.originRegion,
					preview ? viewProjection( preview, viewport.width / Math.max( 1, viewport.height ) ) : scene.matrix,
					!!preview,
					timeSeconds,
					video.records[video.active][7] === 1,
					world.night(),
					video.records[video.active][12] === 1,
					scene.reflectionMatrix,
					crowdFrame
				);
				// The light effects behind a query draw after the world, in the
				// deferred pass; the rest with the characters.
				if ( activeRoom >= 0 || boats.length || boatDraw || !crowdFrame || partitioned !== characterFrame ) {
					partitioned = crowdFrame && activeRoom < 0 && !boats.length && !boatDraw ?
						characterFrame :
						undefined;
					let ordinary = 0, deferred = 0;
					for ( let i = 0; i < characterFrame.length; i++ ) {
						const draw = characterFrame[i]!;
						if ( draw.deferredParticle ) deferredCharacterDraws[deferred++] = draw;
						else characterDraws[ordinary++] = draw;
					}
					characterDraws.length = ordinary;
					deferredCharacterDraws.length = deferred;
				}
				for ( const [gid, trail] of wakes ) {
					if ( !preview && boats.some( b => b.gid === gid ) ) continue;
					if ( trail.draw ) device.geometry()?.release( trail.draw );
					wakes.delete( gid );
				}
				const region = !preview && activeRoom >= 0 ? scene.originRegion : 0;
				if ( tavernDraw && (region !== tavernRegion || activeRoom !== drawnRoom) ) {
					device.geometry()?.release( tavernDraw );
					if ( steamDraw ) device.geometry()?.release( steamDraw );
					steamDraw = null;
					tavernDraw = null;
				}
				if ( region && (!tavernDraw || !tavernImage) ) {
					const inn = tavern( region, activeRoom );
					if ( inn && (!tavernDraw || inn.surface) ) {
						const gpu = device.geometry()!;
						if ( tavernDraw ) gpu.release( tavernDraw );
						if ( inn.surface && !tavernImage ) tavernImage = device.images()!.upload( inn.surface );
						tavernDraw = gpu.updateInstances(
							gpu.upload( inn.mesh, tavernImage ?? undefined ),
							inn.matrix
						);
						if ( !steamDraw ) {
							steam = teaSteam( activeRoom );
							steamDraw = gpu.updateInstances( gpu.upload( steam.mesh ), inn.matrix );
						}
						drawnRoom = activeRoom;
						tavernRegion = region;
					}
				}
				if ( tavernDraw ) characterDraws.push( tavernDraw );
				if ( region && tavernDraw && activeRoom === 0 ) {
					const gpu = device.geometry()!;
					gangwayDraw ??= gpu.upload( gangwayGeometry() );
					gangwayDraw = gpu.updateInstances( gangwayDraw, gangwayTransforms( boats, region ) );
					characterDraws.push( gangwayDraw );
				}
				const { match: darts, performanceStart } = harbour.scene ?? {}, { pipaMesh } = harbour.pipa;
				if ( region && activeRoom === 1 && pipaMesh && !performanceStart ) {
					const player = characters.currentActors().find( a => a.gid === 289602 && a.clip === "kali-pipa" );
					if ( player && player.opacity !== 0 ) {
						const gpu = device.geometry()!, p = player.pose;
						const matrix = pipaPlacement( p.regionId, region, p.x, p.y, p.z, p.yaw );
						scaleBasis( matrix, player.scale );
						pipaDraw = gpu.updateInstances( pipaDraw ?? gpu.upload( pipaMesh ), matrix );
						characterDraws.push( pipaDraw );
					}
				}
				diningDraw.draw(
					characters.currentActors(),
					region && !performanceStart ? region : 0,
					device.geometry()!,
					characterDraws,
					( gid, bone ) => characters.socket( characters.currentActors(), gid, bone, [ 0, 0, 0 ] )
				);
				dartDraw.draw(
					region && !performanceStart ? darts : undefined,
					region,
					device.geometry()!,
					device.images()!,
					characterDraws,
					darts ?
						characters.socket( characters.currentActors(), darts.gid, "Bip01 R Hand", [ 0, 0, 0 ] ) :
						null
				);
				if ( steamDraw && steam ) {
					device.geometry()!.updatePositions( steamDraw, steam.step( timeSeconds ) );
					characterDraws.push( steamDraw );
				}
				if ( boats.length && !preview && scene.originRegion ) {
					const gpu = device.geometry()!;
					const model = ship();
					if ( model && !sails ) {
						if ( boatDraw ) gpu.release( boatDraw );
						boatDraw = gpu.upload( model.hull );
						sails = gpu.upload( model.cloth );
					}
					boatDraw ??= gpu.upload( ferryBoatGeometry() );
					const { eye, target } = scene.camera;
					const pierView =
						pierAt( { regionId: scene.originRegion, x: target[0], y: target[1], z: target[2] } ) ?
							{
								start: eye,
								delta: [ target[0] - eye[0], target[1] - eye[1], target[2] - eye[2] ] as const
							} :
							null;
					const canvas = pierView ? new Float32Array( boats.length * 16 ) : null;
					let visible = 0;
					const transform = new Float32Array( boats.length * 16 ),
						helms = new Float32Array( boats.length * 16 );
					for ( const [i, boat] of boats.entries() ) {
						const m = shipTransform( boat, scene.originRegion );
						transform.set( m, i * 16 );
						if ( canvas && pierView && !sailsObscurePier( pierView, m ) ) {
							canvas.set( m, visible++ * 16 );
						}
						helms.set( helmTransform( m, boat.wheel ), i * 16 );
						let trail = wakes.get( boat.gid );
						if ( !trail ) {
							trail = { wake: createWake(), draw: null };
							wakes.set( boat.gid, trail );
						}
						const wake = trail.wake;
						if ( wake.step( boat, scene.originRegion ) ) {
							if ( !trail.draw ) trail.draw = gpu.upload( wake.geometry );
							else gpu.updatePositions( trail.draw, wake.geometry.positions, wake.geometry.colors );
							characterDraws.push( trail.draw );
						}
					}
					boatDraw = gpu.updateInstances( boatDraw, transform );
					helmDraw ??= gpu.upload( helmGeometry() );
					helmDraw = gpu.updateInstances( helmDraw, helms );
					characterDraws.push( boatDraw, helmDraw );
					if ( sails && model && (!canvas || visible) ) {
						gpu.updatePositions( sails, model.wind( timeSeconds ) );
						sails = gpu.updateInstances( sails, canvas ? canvas.subarray( 0, visible * 16 ) : transform );
						characterDraws.push( sails );
					}
				} else if ( boatDraw ) {
					wakes.clear();
					if ( sails ) device.geometry()?.release( sails );
					sails = null;
					if ( helmDraw ) device.geometry()?.release( helmDraw );
					helmDraw = null;
					device.geometry()?.release( boatDraw );
					boatDraw = null;
				}
				const shadowDraws = world.characterShadows(
					preview ?
						[] :
						characters.shadowCandidates(
							characterDraws,
							scene.camera.eye,
							video.records[video.active][1]!
						),
					device.geometry()!,
					device.images()!
				);
				probe?.renderMark( "character-prepare" );
				const uiScene = uiProduct?.scene ?? null, anchored = uiProduct?.anchors;
				// Damage text rises and fades with the frame's clock, the same clock
				// the interface used when it drew it into its own product.
				const damage = uiScene?.damageText && !preview ? damageRows : [];
				// Anchors use the UI scene's coordinate system, like the world
				// annotations beside them. Runtime supplies logical UI extents;
				// using that same extent keeps actor and label projections together.
				const projectedUi = uiScene && (anchored?.size || uiProduct?.worldAnchors || damage.length) ?
					labelProjection.project(
						uiScene,
						preview || !anchored?.size ?
							clearLabelPoints( labelPoints ) :
							characters.labelPoints( scene.originRegion, anchored!, labelPoints ),
						preview ? undefined : { origin: scene.originRegion, matrix: scene.matrix },
						damage,
						timeSeconds
					) :
					uiScene;
				const portraitGid = uiProduct?.portraitGid;
				const portraitSource = portraitGid === undefined ? null : characters.portraitSource( portraitGid );
				const portraitDraws = portrait.prepare(
					portraitSource,
					device.geometry()!,
					device.images()!
				);
				const portraitTarget = portraitGid === undefined ? undefined : device.portraitTarget();
				if ( portraitTarget && !portraitDepth ) {
					portraitDepth = device.surfaceCommands()!.createDepth( 128, 128 );
				}
				const partyDraws = partyPortraits.map( ( child, i ) => {
					const gid = uiProduct?.portraits[i + 1],
						draws = child.prepare(
							gid === undefined ? null : characters.portraitSource( gid ),
							device.geometry()!,
							device.images()!
						);
					// Checked before empty slots drop, so a report names the real slot.
					return gid === undefined ?
						null :
						{
							target: device.portraitTarget( "__portrait" + (i + 1) ),
							depth: portraitDepth!.view,
							draws: device.geometry()!.singleSampled(
								staleDraws.live( "party-portrait-" + (i + 1), draws )
							)
						};
				} ).filter( ( r ): r is NonNullable<typeof r> => r !== null );
				const dollInput = uiProduct?.doll;
				// A hidden doll stays borrowed and warm for the local character, so
				// the inventory's first open does not prepare a model (portrait.warm).
				if ( !dollInput ) doll.pause();
				if ( !dollInput && portraitGid !== undefined ) {
					doll.warm( portraitSource, device.geometry()!, device.images()! );
				}
				const dollRect = uiProduct?.scene.quads.find( quad => quad.doll && quad.texture !== DOLL2_TEXTURE )
					?.rect;
				const width = Math.max( 1, Math.ceil( dollRect?.[2] ?? INVENTORY_DOLL_WIDTH ) );
				const height = Math.max( 1, Math.ceil( dollRect?.[3] ?? INVENTORY_DOLL_HEIGHT ) );
				const dollDraws = dollInput ?
					doll.prepare(
						characters.portraitSource( dollInput.gid, dollInput.mount === true ),
						device.geometry()!,
						device.images()!,
						{
							yaw: dollInput.yaw,
							seconds: timeSeconds,
							aspect: width / height,
							camera: dollCamera( dollInput, width / height ),
							zoom: dollInput.zoom
						}
					) :
					[];
				const dollTarget = dollInput ? device.portraitTarget( "__doll", width, height ) : undefined;
				const doll2Input = uiProduct?.doll2;
				// The pet window's doll pauses as the inventory's does: without it,
				// reopening the window advanced its glows through the whole closed
				// interval in one frame.
				if ( !doll2Input ) doll2.pause();
				if ( doll2Input ) partyDraws.push( prepareDoll2( doll2Input, timeSeconds ) );
				if ( dollTarget && (!dollDepth || dollWidth !== width || dollHeight !== height) ) {
					dollDepth?.dispose();
					dollDepth = device.surfaceCommands()!.createDepth( width, height );
					dollWidth = width;
					dollHeight = height;
				}
				probe?.renderMark( "labels-portraits" );
				const deferredPlan = preview ?
						null :
						characters.deferredPlan( scene.camera.eye ),
					targetSurface = surface;
				// Port-only, not native. Experimental owns the opt-in; 100 keeps
				// the native surface and pass order. UI keeps its full resolution.
				const renderScale = sceneRenderScale( experimental, viewport, phone ),
					scaled = renderScale < 100,
					// Port-only, not native: Experimental > FXAA renders the scene
					// apart and resolves it through the edge walk before the UI.
					separate = scaled || experimental.sceneFxaa,
					sceneWidth = Math.max( 1, Math.round( viewport.width * renderScale / 100 ) ),
					sceneHeight = Math.max( 1, Math.round( viewport.height * renderScale / 100 ) ),
					color = surface.acquire(
						viewport,
						experimental.postProcessing || !!deferredPlan?.query,
						renderScale,
						experimental.sceneFxaa
					);
				const finishDeferred = () => {
					if ( disposed ) throw Error( "Renderer disposed during particle query" );
					// The deferred pass's draws reach the second submit: same rule.
					return device.geometry()!.singleSampled(
						staleDraws.live( "deferred-particles", deferredCharacterDraws )
					);
				};
				const deferredPass = deferredPlan ?
					{
						asynchronous: deferredPlan.query,
						prepare: () => {
							if ( deferredPlan.query ) {
								launchDeferredQuery( {
									points: deferredPlan.points,
									matrix: scene.matrix,
									color,
									depth: targetSurface.depth()
								} );
							}
							return finishDeferred();
						}
					} :
					undefined;
				// Each owner's list is checked under its own name.
				// Slices keep the scene's terrain/transparent boundaries exact.
				const terrainDraws = staleDraws.live( "world-terrain", scene.draws.slice( 0, scene.terrainEnd ?? 0 ) ),
					opaqueDraws = staleDraws.live(
						"world-opaque",
						scene.draws.slice( scene.terrainEnd ?? 0, scene.transparentStart )
					),
					transparentDraws = staleDraws.live(
						"world-transparent",
						scene.draws.slice( scene.transparentStart )
					),
					liveCharacters = staleDraws.live( "characters", characterDraws ),
					liveShadows = staleDraws.live( "character-shadows", shadowDraws );
				// Experimental > Lighting > Sun shadows: the cascade follows the
				// same light the shader shades with (the pinned diagonal, or the
				// packed arc direction under Moving sunlight), centred on the
				// eye. Opaque world objects and characters cast; terrain, water
				// and everything blended stays out, and the silhouette
				// projections stand beside it.
				const sunShadow = device.sunShadow(),
					shadowLight = experimental.dynamicSun ?
						[ scene.environment[84]!, scene.environment[85]!, scene.environment[86]! ] :
						[ 0.70710678, 0.70710678, 0 ];
				sunShadow.prepare( shadowOn, scene.camera.eye, shadowLight );
				// The static object runs (world.ts) are recorded apart among the
				// opaque objects (PersistentWorld): their draws are checked once a
				// revision, never listed or compared per frame.
				const persistent = scene.persistent, drawRevision = device.geometry()!.drawRevision();
				let drawCount = 0;
				const append = ( list: readonly GeometryDraw[], blended?: boolean ) => {
					for ( let i = 0; i < list.length; i++ ) {
						const draw = list[i]!;
						if ( blended === undefined || !!draw.blended === blended ) worldDraws[drawCount++] = draw;
					}
				};
				append( terrainDraws );
				append( staleDraws.live( "ground-decals", scene.groundDecalDraws ?? [] ) );
				append( staleDraws.live( "sun-markers", scene.sunMarkerDraws ?? [] ) );
				append( liveShadows );
				const groundLength = drawCount;
				// Only a stale world draw can move a static run.
				const liveWorld =
					terrainDraws.length + opaqueDraws.length + transparentDraws.length === scene.draws.length ?
						scene.draws :
						[ ...terrainDraws, ...opaqueDraws, ...transparentDraws ];
				const livePersistent: WorldPersistent | undefined = persistent && {
					...persistent,
					blocks: staleDraws.runs( "world-static", persistent.blocks, drawRevision ),
					at: liveRunPlaces( persistent.at, scene.draws, liveWorld )
				};
				append( opaqueDraws );
				if ( !preview ) append( liveCharacters, false );
				append( transparentDraws );
				append( staleDraws.live( "decals", scene.decalDraws ?? [] ) );
				if ( !preview ) {
					append( liveCharacters, true );
					append( staleDraws.live( "weather", scene.weatherDraws ?? [] ) );
				}
				worldDraws.length = drawCount;
				probe?.detailBegin?.( "ui-pack" );
				const interfaceDraws = device.ui(
					harbour.scene?.focused || harbour.scene?.performanceStart ? null : projectedUi,
					viewport.width,
					labelProjection.anchors()
				);
				probe?.detailEnd?.( "ui-pack" );
				probe?.detailBegin?.( "encode-frame" );
				const pending = frame!.draw(
					separate ? targetSurface.frameView() : color,
					draw ?? (scene.sky ? device.sky() ?? undefined : undefined),
					staleDraws.single( "mesh", meshDraw ?? undefined ),
					surface.depth(),
					worldDraws,
					interfaceDraws,
					preview ? device.geometry()!.hdrPreview( liveCharacters ) : [],
					scene.flares && video.records[video.active][10] === 1 ?
						device.flares( scene.flares, surface.depth() ) :
						undefined,
					scene.thunder ? device.thunder( scene.thunder ) : undefined,
					portraitTarget ?
						{
							target: portraitTarget,
							depth: portraitDepth!.view,
							draws: device.geometry()!.singleSampled( staleDraws.live( "portrait", portraitDraws ) )
						} :
						undefined,
					dollTarget ?
						{
							target: dollTarget,
							depth: dollDepth!.view,
							draws: device.geometry()!.singleSampled( staleDraws.live( "doll", dollDraws ) )
						} :
						undefined,
					partyDraws,
					frameId,
					deferredPass,
					device.bloom(
						sceneWidth,
						sceneHeight,
						bloomOn
					),
					device.geometry()!.waterReflection(
						{
							matrix: scene.reflectionMatrix,
							height: scene.waterHeight ?? 0,
							above: scene.camera.eye[1] >= (scene.waterHeight ?? 0),
							seconds: timeSeconds
						},
						scene.reflectionMatrix ?
							[ ...withStaticRuns( liveWorld, livePersistent ), ...(preview ? [] : liveCharacters) ] :
							[]
					),
					{
						hdr: device.hdr( sceneWidth, sceneHeight, experimental.hdrToneMap ),
						msaa: device.msaa( sceneWidth, sceneHeight, experimental.msaa ),
						sceneScale: separate ?
							{
								view: color,
								frameDepth: targetSurface.frameDepth(),
								resolve: ( encoder, target ) =>
									device.upscale().encodeUpscale( encoder, color, target, experimental.sceneFxaa ),
								// At full size the scene's depth is the frame's: nothing to upscale.
								resolveDepth: encoder => {
									if ( !scaled ) return;
									device.upscale().encodeDepthUpscale(
										encoder,
										targetSurface.depth(),
										targetSurface.frameDepth()
									);
								}
							} :
							undefined,
						sunShadow,
						casters: shadowOn ?
							[
								...(livePersistent?.blocks.flat() ?? []),
								...opaqueDraws,
								...(preview ? [] : liveCharacters.filter( draw => !draw.blended ))
							] :
							[],
						fireworks: device.fireworks(
							preview ? null : fireworks.frame( scene, sceneWidth, sceneHeight ),
							fireworks.stars
						),
						// Ambient occlusion (experimental, port-only; #2094):
						// prepared against the scene and camera like the
						// bloom stage; preview frames never arm it.
						ao: device.ambientOcclusion(
							sceneWidth,
							sceneHeight,
							!preview && experimental.ambientOcclusion,
							scene.camera
						),
						// The video page's brightness step (#3908): prepared
						// against the presented size, since its intermediate
						// receives the inner stages' full-size resolves.
						brightness: device.brightness(
							viewport.width,
							viewport.height,
							brightnessGamma( video.brightness )
						)
					},
					targetSurface,
					livePersistent ?
						{
							blocks: livePersistent.blocks,
							// The runs sit among the opaque objects, which begin at
							// guarded index terrainDraws.length and world index
							// ground.length.
							at: livePersistent.at.map( index => groundLength + index - terrainDraws.length ),
							revision: livePersistent.revision,
							drawRevision
						} :
						undefined
				);
				// Keep only what was encoded. Settings can change before a report is taken.
				lastSceneWidth = sceneWidth;
				lastSceneHeight = sceneHeight;
				lastSceneScale = renderScale;
				lastVideo = experimental;
				lastBloom = bloomOn;
				// Phase 7: a camera move alone should write anchor rows and the
				// view, not label records (world-labels.ts).
				probe?.detailEnd?.( "encode-frame" );
				const uiUploads = device.uiUploads?.();
				probe?.characterCount( "ui-record-bytes", uiUploads?.recordBytes ?? 0 );
				probe?.characterCount( "ui-anchor-bytes", uiUploads?.anchorBytes ?? 0 );
				probe?.renderMark( "submit" );
				if ( pending ) {
					// The deferred pass records its second command buffer after the
					// visibility query: the frame stays open until that one is submitted.
					const frameDevice = open;
					open = null;
					return pending.catch( failUnlessDisposed ).finally( () => frameDevice.endFrame() );
				}
			} catch ( error ) {
				frameFailed( error );
			} finally {
				open?.endFrame();
			}
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			if ( disposed ) {
				return;
			}
			disposed = true;
			partitioned = undefined;
			worldDraws.length = characterDraws.length = deferredCharacterDraws.length = 0;
			portraitDepth?.dispose();
			portraitDepth = null;
			portrait.invalidate();
			for ( let childIndex2 = 0, childList2 = partyPortraits; childIndex2 < childList2.length; childIndex2++ ) {
				const child = childList2[childIndex2]!;
				child.invalidate();
			}
			dollDepth?.dispose();
			dollDepth = null;
			doll.invalidate();
			doll2Depth?.dispose();
			doll2Depth = null;
			doll2.invalidate();
			surface?.dispose();
			surface = null;
			frame = null;
			for ( const image of uiTextures.values() ) if ( image instanceof ImageBitmap ) image.close();
			uiTextures.clear();
			dirtyUi.clear();
			uiProduct = null;
			uiPreparation.reset();
			source?.close();
			source = null;
			draw = null;
			mesh = null;
			meshDraw = null;
			portrait.dispose( device.geometry(), device.images() );
			for ( let childIndex3 = 0, childList3 = partyPortraits; childIndex3 < childList3.length; childIndex3++ ) {
				const child = childList3[childIndex3]!;
				child.dispose( device.geometry(), device.images() );
			}
			doll.dispose( device.geometry(), device.images() );
			doll2.dispose( device.geometry(), device.images() );
			if ( helmDraw ) device.geometry()?.release( helmDraw );
			if ( sails ) device.geometry()?.release( sails );
			for ( const trail of wakes.values() ) if ( trail.draw ) device.geometry()?.release( trail.draw );
			wakes.clear();
			if ( tavernDraw ) device.geometry()?.release( tavernDraw );
			if ( steamDraw ) device.geometry()?.release( steamDraw );
			if ( pipaDraw ) device.geometry()?.release( pipaDraw );
			if ( gangwayDraw ) device.geometry()?.release( gangwayDraw );
			if ( tavernImage ) device.images()?.release( tavernImage );
			diningDraw.clear( device.geometry() );
			dartDraw.clear( device.geometry(), device.images() );
			if ( boatDraw ) device.geometry()?.release( boatDraw );
			characters.dispose( device.geometry(), device.images() );
			world.dispose( device.geometry(), device.images() );
			device.dispose();
		}
	};
}
