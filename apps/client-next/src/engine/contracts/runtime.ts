/*
===========================================================================

runtime.ts - the runtime contracts

The interfaces the runtime owners implement and call across: the platform
(page, input, preferences, overlays), the renderer, and the runtime control
surface. Types only.

===========================================================================
*/
import type { UiTexture, WorldTexture } from "@/engine/contracts/texture";

import type { Geometry } from "./geometry";
import type { SessionCommand, SessionState } from "./session";
import type { InputBatch } from "./input";
/*
================
CharacterStatistics

Copied renderer counters. Retained poses include socket-only consumers and
shared evaluators, so eligibility is not a visible-body count or GPU admission.
================
*/
export interface CharacterStatistics {
	readonly actors: number;
	readonly draws: number;
	readonly visibleActors?: number;
	readonly poseEvaluations?: number;
	readonly liveOwnedCpuEvaluations?: number;
	/** CPU pose evaluations since the renderer began, retired evaluators included: never decreases. */
	readonly cpuEvaluations?: number;
	/**
	 * Pose work since the renderer began (held by the crowd gate, held by
	 * the native cadence, deferred by the frame budget, forced by an input,
	 * and the forced evaluations' ms),
	 * never decreasing; and the owned poses' sample age at the last frame.
	 */
	readonly poseWork?: {
		readonly held: number;
		readonly cadence: number;
		readonly deferred: number;
		readonly mandatory: number;
		readonly mandatoryMs: number;
		readonly ageMaxMs: number;
		readonly ageMeanMs: number;
	};
	readonly gpuAnimation?: {
		readonly poses: number;
		readonly dispatches: number;
		readonly cpuUploadBytes?: number;
	};
	readonly poseEligibility?: {
		readonly actors: number;
		readonly unique: number;
		readonly gpuSamples: number;
		readonly linearSamples: number;
		readonly sharedPaletteSamples: number;
		readonly clothSamples: number;
		readonly gpuPaletteSamples: number;
		/** Poses the GPU sampler refused, by its reason (layers, weight, body volume, bone rotation, ...). */
		readonly cpuSampleReasons: Readonly<Record<string, number>>;
		/** Models whose poses stay on the CPU, with how many actors and the first primitive that keeps them there. */
		readonly cpuModels: readonly { readonly model: string; readonly actors: number; readonly reason: string; }[];
	};
	/**
	 * The last main frame's admitted actors against their culling spheres:
	 * how many have their sphere centre inside the frustum, and for the rest
	 * how far outside it sits, in quarters of the radius (outsideShares[0]
	 * under 1/4 ... [3] 3/4 or more). Diagnostics only; no bound is implied safe.
	 */
	readonly cullSlack?: {
		readonly admitted: number;
		readonly bodies: number;
		readonly attachments: number;
		readonly centreInside: number;
		readonly outsideShares: readonly number[];
		readonly meanRadius: number;
		/** Lone bodies the active-clip candidate radius would reject (cloth not yet included). */
		readonly activeRejected: number;
		readonly meanActiveRadius: number;
		/**
		 * Lone bodies whose displayed skinned-pose AABB lies wholly outside every
		 * frustum: a diagnostic ceiling for tighter culling, not a safety proof. It
		 * excludes live cloth deformation, emissions and independent shadow casters.
		 */
		readonly posedHidden?: number;
		/** Lone bodies the ceiling could not judge (no resident pose or unskinned parts): counted visible. */
		readonly posedUnknown?: number;
		/** Of posedHidden, bodies with cloth, judged on its skinned rest shape. */
		readonly posedCloth?: number;
	};
}
/*
================
RuntimePhase

Every runtime owner exposes its explicit startup, running and retirement phase.
================
*/
export type RuntimePhase = "starting" | "running" | "failed" | "disposed";

/*
================
ReleaseNotice

The release-skew prompt (runtime/release/release-watch.ts releaseNotice):
none; "updating" while the server refuses this page and no newer page is
served yet; "newer" offers Refresh to a page still playing; "reload" is a
refused page whose newer release is served.
================
*/
export type ReleaseNotice = "none" | "updating" | "newer" | "reload";

/*
================
RenderFrameProbe

Optional synchronous measurements supplied by the frame owner. Renderer
modules never discover diagnostic globals or require rewritten source.
================
*/
export interface RenderFrameProbe {
	renderBegin(): void;
	renderMark( stage: string ): void;
	characterBegin(): void;
	characterMark( stage: string ): void;
	characterCount( name: string, value?: number ): void;
	// Optional census of admitted batches; absent during ordinary timing runs.
	characterBatch?( variant: string, actors: number, draws: number ): void;
	// World preparation stages and detail spans (renderer/world/world.ts).
	worldBegin?(): void;
	worldMark?( stage: string ): void;
	worldCount?( name: string, value: number ): void;
	// The replay tool can time the phases inside a draw group. With no
	// stage, start a new group without charging time between groups.
	batchMark?( stage?: string ): void;
	sampleDetails?(): boolean;
	detailBegin?( name: string ): void;
	detailEnd?( name: string ): void;
}

/*
================
RuntimeDiagnostics

A read-only snapshot of runtime failures and bounded resource statistics.
================
*/
export interface RuntimeDiagnostics {
	// Each released draw records its stack, so a stale-draw report names
	// the owner that released it (renderer/frame/stale-draws.ts).
	readonly drawReleaseStacks?: boolean;
	readonly gpuAnimation?: boolean;
	readonly gpuTiming?: boolean;
	readonly hoverPicking?: boolean;
	readonly stages?: boolean;
}
/*
================
GpuTimingStats

Completed GPU timing samples; pending queries stay with the device owner.
================
*/
export interface GpuTimingStats {
	readonly attempted: number;
	readonly completed: number;
	readonly omittedPasses: number;
	readonly supported: boolean;
	readonly skipped: number;
	readonly failed: number;
	readonly samples: readonly {
		readonly sequence: number;
		readonly frameId?: number;
		readonly passes: readonly { readonly name: string; readonly ms: number; }[];
	}[];
}
/*
================
Disposable

The owner releases its resources explicitly at the end of its lifetime.
================
*/
export interface Disposable {
	dispose(): void;
}
/*
================
Viewport

Dimensions shared by surface allocation, projection and input mapping.
================
*/
export interface Viewport {
	width: number;
	height: number;
}
/** One published sample of the frame owner's own timing, for the FPS chip. */
export interface FrameTelemetry {
	readonly overload?: {
		readonly level: number;
		readonly longFrames: number;
		/** The rate RAF callbacks actually arrive at (smoothed); under overload, below displayHz. */
		readonly callbackHz: number;
		/** Display cadence; 60 until RAF spacing validates one. */
		readonly displayHz: number;
		readonly cadenceValidated: boolean;
		/** The slower of the display cadence and the player's frame limit. */
		readonly targetFps: number;
		readonly cpuBudgetMs: number;
		readonly optionalLimitMs: number;
		/** Optional work the last frame admitted. */
		readonly optionalSpentMs: number;
		readonly recent: readonly { readonly atMs: number; readonly cpuMs: number; readonly level: number; }[];
	};
	readonly frameId?: number;
	readonly stages?: Readonly<Record<string, number>>;
	readonly gpu?: GpuTimingStats & { readonly enabled: boolean; };
	/** Queue work per presented frame over the window (gpu-work counters, #4392). */
	readonly work?: {
		readonly submitsPerFrame: number;
		readonly uploadsPerFrame: number;
		readonly uploadKiBPerFrame: number;
	};
	/** Game completions per second. Chrome may combine multiple submissions. */
	readonly fps: number;
	readonly pingMs?: number | null;
	/** Wall time between visible game completions in the rolling window. */
	readonly frameMs: number;
	readonly p95FrameMs: number;
	readonly maxFrameMs: number;
	/** Time spent inside the runtime frame callback: window average and 95th percentile. */
	readonly cpuMs: number;
	readonly p95CpuMs: number;
	readonly actors: number;
	readonly draws: number;
	readonly visibleGroups: number;
	/** The client and server builds, one line each when known, and their commit subjects (build-info.ts). */
	readonly build: { readonly lines: readonly string[]; readonly detail: string; };
}
/*
================
Platform

Browser services granted to the runtime by the platform boundary.
================
*/
export interface Platform extends Disposable {
	setMovementDump( dump: () => unknown ): void;
	setAssetDump( dump: () => unknown ): void;
	saveVideoOptions( value: import("@/engine/foundation/rendering/video-options").VideoOptions ): void;
	saveQuickslotOptions( value: import("@/engine/foundation/ui/extended-quickslot").ExtendedQuickslotOptions ): void;
	saveWindowPositions( value: import("@/engine/foundation/ui/window-positions").WindowPositions ): void;
	// Port-only, not native (v1.696 interface, #5118): per-character browser quickslots.
	v1696Quickslots( scope: string ): unknown;
	saveV1696Quickslots( scope: string, value: unknown ): void;
	// Port-only, not native (v1.696 interface, #5118): reserve the second bar's Alt shortcuts.
	claimAltDigits( on: boolean ): void;
	// Port-only, custom: the skill bar options' storage and key guard.
	readonly quickbar: import("./ui").QuickbarStorage;
	saveInputOptions( value: import("@/engine/foundation/ui/input-options").InputOptions ): void;
	saveSightMode( value: import("@/engine/foundation/rendering/camera-options").SightMode ): void;
	saveAudioOptions( value: import("@/engine/foundation/audio/options").AudioOptions ): void;
	saveChatBlocks( value: readonly string[] ): void;
	// The chat lines the browser keeps per character across a reload
	// (chat-history.ts; port-only, not native - default by owner decision
	// 2026-11-26): one scope's record, and one scope's save.
	chatHistory(
		scope: string
	): readonly import("@/engine/foundation/gameplay/chat-history").StoredChatLine[];
	saveChatHistory(
		scope: string,
		lines: readonly import("@/engine/contracts/gameplay").ChatLine[]
	): void;
	// The character this tab last entered (sessionStorage, #5496):
	// read once at boot for the session's restore gate, and kept on
	// every entry. Absent when the tab never entered or cannot store.
	tabCharacter(): string | undefined;
	saveTabCharacter( name: string ): void;
	saveExperimentalOptions( value: import("@/engine/foundation/ui/experimental-options").ExperimentalOptions ): void;
	uniqueNotifyBook(): Readonly<
		Record<string, import("@/engine/foundation/gameplay/unique-status").UniqueNotifySettings>
	>;
	saveUniqueNotify(
		character: string,
		value: import("@/engine/foundation/gameplay/unique-status").UniqueNotifySettings
	): void;
	serverMissionGaugeBook(): Readonly<Record<string, true>>;
	saveServerMissionGauge( character: string, hidden: boolean ): void;
	/** /cwsave's browser form: download the waypoint store's text as cw.txt (#1716). */
	saveCameraWaypoints( text: string ): void;
	/** The crest register's image pick (#2282): the chosen file's bytes, or null on cancel. */
	pickCrestImage(): Promise<Uint8Array | null>;
	saveGameOptions( value: import("@/engine/foundation/gameplay/game-options").GameOptions ): void;
	presentWorldCursor( cursor: import("@/engine/foundation/ui/world-cursor").WorldCursor ): void;
	setCursorVisible( visible: boolean ): void;
	readonly canvas: HTMLCanvasElement;
	presentLoading(
		state: { visible: boolean; title: string; progress: import("./assets").AssetProgress | null; }
	): void;
	presentUi( state: import("./ui").UiSemantics ): void;
	// Release skew (runtime/release/release-watch.ts): the entry bundle this page
	// loaded (null outside a release build), a one-shot "tab visible again"
	// trigger, and the update prompt (ReleaseNotice).
	runningEntry(): string | null;
	visibilityReturned(): boolean;
	/** Consumes a browser online event independently of tab visibility. */
	connectionReturned(): boolean;
	presentUpdate( notice: ReleaseNotice ): void;
	presentTelemetry( sample: FrameTelemetry ): void;
	diagnosticsActive(): boolean;
	/** Holds the tab awake (no background freeze) while a world session is live. */
	setKeepAwake( active: boolean ): void;
	/** The canvas CSS size, observed rather than read (no forced layout). */
	canvasSize(): { readonly width: number; readonly height: number; };
	readViewport(): Viewport;
	/** Logical UI extent; whole physical pixels per native bitmap pixel. */
	readUiViewport(): Viewport;
	/** CSS pixels per native UI pixel, shared by DOM controls and pointer input. */
	displayScale(): number;
	report( text: string, error?: unknown ): void;
}
/*
================
Renderer

The runtime grants scene and resource commands without exposing device ownership.
================
*/
/*
================
PresentationView

The last main frame's character views: the region origin of its
coordinates, its prepared frusta (the camera's, and the water mirror's
when one reflects), and each drawn body's culling radius by gid,
undefined for a gid that frame did not hold.
================
*/
export interface PresentationView {
	readonly origin: number;
	readonly frusta: readonly Float64Array[];
	radius( gid: number ): number | undefined;
}

export interface Renderer extends Disposable {
	setFrameWork?( work: FrameWork ): void;
	scenery(): import("./scenery").SceneryPresentation | null;
	gpuTiming(): GpuTimingStats & { readonly enabled: boolean; };
	/** The device owner's queue-work totals so far (gpu-work counters, #4392). */
	gpuWork(): import("@/engine/foundation/rendering/gpu-work").GpuWorkTotals;
	/** The page's live GPU allocation totals so far (#4545, bug reports). */
	gpuAllocations(): import("@/engine/foundation/rendering/gpu-allocations").GpuAllocationTotals;
	/** The current device's adapter facts for bug reports, null before one. */
	adapterFacts(): import("@/engine/foundation/rendering/gpu-facts").GpuFacts | null;
	/** The renderer's own state for bug reports: the device's phase, start leg, count and age (#5174). */
	startState(): import("@/engine/foundation/rendering/device-start").RendererStartState;
	videoOptions( value: import("@/engine/foundation/rendering/video-options").VideoOptions ): void;
	experimentalVideo( value: import("@/engine/foundation/ui/experimental-options").ExperimentalVideo ): void;
	// Port-only, not native: whether the Experimental enchant sparks are on.
	enchantSparks?(): boolean;
	// Port-only, not native: whether holding V also hides other players'
	// companions (Experimental, off by default).
	vHidesCompanions?(): boolean;
	// Port-only, not native: whether a character in dungeon room `block` is
	// hidden because the room the local player stands in (`activeBlock`, the
	// same frame's navigation block) does not draw it (owner 2026-11-21:
	// the default, no row).
	dungeonBlockHides?( block: number, activeBlock?: number ): boolean;
	setSelectionDecal(
		value: { readonly pose: import("./gameplay").Pose; readonly slot: 0 | 1 | 2 | 3; } | null
	): void;
	// One SWorld graphic option (foundation/rendering/graphic-options.ts)
	// as negated by the console's render family: the world renderer and
	// the character renderer each apply the options they own.
	setWorldRenderMode( mode: number, enabled: boolean ): void;
	setFootprints( value: readonly import("./footprint").Footprint[] ): void;
	// Port-only, not native (#1640): the ground rings under the player's
	// own admitted Seal of Sun drops (runtime/characters/sun-drop-markers.ts).
	setSunDropMarkers( value: readonly import("./sun-drop-marker").SunDropMarker[] ): void;
	// Port-only, custom: the coloured rings under living ring wearers
	// (runtime/characters/ground-rings.ts).
	setGroundRings( value: readonly import("./ground-ring").GroundRing[] ): void;
	pickGround( x: number, y: number ): import("./navigation").GroundPickQuery | null;
	presentationCamera(): import("@/engine/foundation/animation/entity-lod").LodPoint | null;
	// The last main frame's character culling, which the presentation's
	// off-view sleep reads (runtime/characters/presentation-view.ts).
	presentationView(): PresentationView | null;
	audioListener(): import("./audio").SoundListener | null;
	pickDestination( x: number, y: number ): Pick<import("./gameplay").Pose, "regionId" | "x" | "y" | "z"> | null;
	pickFrontendCharacter( x: number, y: number, ids: readonly number[] ): number | null;
	pickFrontendRace( x: number, y: number ): 0 | 1 | null;
	frontendRaceCenters(): readonly (readonly [number, number, number] | null)[];
	setCharacterPreview( camera: import("./scene").WorldCamera | null ): void;
	/** Port-only: the doll target's last frame as packed RGBA (the 3D viewer's still). */
	readDoll?(): Promise<{ readonly width: number; readonly height: number; readonly rgba: Uint8ClampedArray; }>;
	/** Port-only: an actor's scaled bind-pose bounds [minX, minY, minZ, maxX, maxY, maxZ] (the 3D viewer's framing). */
	characterBounds?( gid: number ): readonly [number, number, number, number, number, number] | null;
	/** Port-only: the 3D viewer's studio light (key, fill and direction); null keeps the environment's. */
	setViewerLight?( light: ViewerLight | null ): void;
	/** Port-only: the next particle draws from the start of the random table (the 3D viewer's stills). */
	restartParticleRandom?(): void;
	characterParticleSnapshot( gid: number ): { readonly matrix: Float32Array; readonly regionId: number; } | null;
	characterParticleTime( gid: number ): number | undefined;
	presentationNight(): boolean;
	characterLocalMatrix(
		actors: readonly import("./character").CharacterActor[],
		gid: number,
		bone: string
	): Float32Array | null;
	characterMatrix( actors: readonly import("./character").CharacterActor[], gid: number ): Float32Array | null;
	characterSocket(
		actors: readonly import("./character").CharacterActor[],
		gid: number,
		bone: string | { name: string | null; fallback: "mount-root"; },
		/** A native model-space offset, turned by the holder's root (8D6880). */
		offset: readonly [number, number, number]
	): import("./character").CharacterActor["pose"] | null;
	pickEntity( x: number, y: number, excluded: number, blindHeld?: boolean, filtered?: boolean ): number | null;
	setWeather( value: import("@/engine/foundation/gameplay/weather").WeatherOptions | null ): void;
	/** Port-only, custom (SRO_FIREWORKS): the firework show to draw, null for none. */
	setFireworks( value: import("./fireworks").FireworksShown | null ): void;
	/** The seasonal world layers to draw (foundation/world/world-layers.ts). */
	setWorldLayers( value: ReadonlySet<number> ): void;
	setWorldClock( value: { timeOfDay: number; lunarDay: number; } | null ): void;
	setUi( scene: import("./ui").UiScene | null ): void;
	/** The damage text a scene's world annotations show this frame (UiScene.damageText). */
	setDamageText( rows: readonly import("./damage-text").DamageText[] ): void;
	setUiTexture( id: string, image: UiTexture | null ): void;
	retainCharacterModels( ids: readonly string[] ): void;
	setCharacterAssembly( id: string, base: string, parts: readonly import("./character").CharacterAttachment[] ): void;
	characterStats( details?: boolean, posed?: boolean ): CharacterStatistics;
	setCharacterModel( id: string, model: import("./character").CharacterModel, images: WorldTexture[] ): void;
	setCharacterAnimation(
		id: string,
		name: string,
		clip: import("@/engine/foundation/animation/native-clip").NativeClip
	): number;
	setTeleportGates( entities: readonly import("./world").EntityState[] ): void;
	/**
	 * The release half of a frame for a tab that cannot display one: a hidden
	 * page still adopts scenes and retires actors, and without this drain
	 * their scenes, draws and texture sources wait for the next visible
	 * frame (BUG-070). Optional so test stubs stay valid.
	 */
	maintenance?(): void;
	/** clocks: the frame's clock entries of actors republished unchanged
	 * but for their clocks (contracts/character.ts ActorClocks). */
	setBoat?(
		ships: readonly (ReturnType<typeof import("@/engine/foundation/gameplay/ship-deck").shipPose> & {
			gid: number;
			wheel: number;
		})[],
		tavernRoom?: number
	): void;
	setCharacterActors(
		actors: readonly import("./character").CharacterActor[],
		portraits?: readonly import("./character").CharacterActor[],
		clocks?: import("./character").ActorClocks
	): void;
	/** The presented actors as persistent slots (contracts/character.ts
	 * CharacterSlots): present, the session publishes through it instead of
	 * setCharacterActors; absent (foreign renderers, test stubs), through
	 * setCharacterActors as before. */
	setCharacterSlots?(
		slots: import("./character").CharacterSlots,
		portraits?: readonly import("./character").CharacterActor[]
	): void;
	/** The actor snapshots the last setCharacterActors retained (read-only). */
	characterActors(): readonly import("./character").CharacterActor[];
	/**
	 * The renderer's non-fatal fault reports since the last take: a replaced
	 * device and the character snapshots' held clocks. The session owner
	 * drains them every frame.
	 */
	takeDegradations?(): import("./network").Degradation[];

	/** Copies the actual post-collision projection; no GPU readback or camera approximation. */
	worldView(): WorldViewSnapshot | null;
	setWorld( scene: import("./scene").WorldScene | null ): void;
	/** terrain: the outdoor region parts this scene composes with (world-admission.ts). */
	adoptWorld(
		world: import("./world-admission").WorldSceneLease,
		detail?: import("./scene").WorldScene["terrainDetail"],
		terrain?: readonly import("./world-admission").WorldTerrainPart[]
	): void;
	cancelWorldUpdate(): void;
	// Port-only: the texture compression features of the GPU device once it
	// exists, empty when it never does (foundation/assets/texture-variants.ts).
	textureFeatures(): Promise<readonly string[]>;
	// The drawn frontend scene sceneId gives up its CPU geometry; after a
	// device loss it is reported in worldStats().lostSceneId. False when it
	// is not the drawn scene or not at full terrain detail.
	settleWorld( sceneId: string ): boolean;
	setWorldCamera( camera: import("./scene").WorldCamera ): void;
	// The GM /colon byte (+0x3CC): false keeps the requested camera
	// distance (68FAD0's no-hit arm); the follow runs either way.
	setWorldCameraCollision( enabled: boolean ): void;
	setWorldTexture(
		path: string,
		image: import("./texture").WorldTexture,
		alpha?: import("@/engine/foundation/rendering/picking").PickAlpha
	): void;
	neededWorldTextures(): readonly string[];
	worldStats(): import("./scene").WorldRenderStats;
	setGeometryInstances( instances: Float32Array ): void;
	setGeometryTransform( transform: Float32Array ): void;
	setGeometry( data: Geometry | null ): void;
	setImage( image: ImageBitmap | null ): void;
	frame(
		viewport: Viewport,
		timeSeconds?: number,
		frameId?: number,
		probe?: RenderFrameProbe,
		crowdFrame?: "refresh" | "reuse" | "stage" | "plan"
	): void | Promise<void>;
	/** The GPU still owes as many frames as may wait for it: draw no new one yet (device/frame-queue.ts). */
	frameQueueFull(): boolean;
	phase(): RuntimePhase;
	error(): string | null;
	/** The failure's stack when a frame threw it, else null (renderer_failed carries it, #4504). */
	errorStack(): string | null;
}

/*
================
FrameWork

One runtime-owned optional budget is shared by all presentation consumers.
================
*/
export interface FrameWork {
	level(): number;
	remaining(): number;
	spend( ms: number ): void;
}
/*
================
SimulationHost

The simulation worker capability owns its message channel and lifecycle.
================
*/
export interface SimulationHost extends Disposable {
	pollWorld(): import("./world").WorldBatch | null;
	/** The transport's recent frame journal, oldest first (network.ts NET_JOURNAL_FIELDS per frame). */
	netJournal(): Float64Array;
	/** Resolves on the next worker message; paces frames while the tab is hidden. */
	delivery(): Promise<void>;
	ackWorld( sequence: number ): void;
	/** The input sequence stamped on a gameplay command (#1441a), else undefined. */
	session( command: SessionCommand ): number | undefined;
	pollSession(): SessionState | null;
	sendInput( batch: InputBatch ): void;
	poll(): SimulationObservation | null;
	error(): string | null;
}
/*
================
SimulationObservation

Read-only state published by the simulation to presentation owners.
================
*/
export interface SimulationObservation {
	clock?: ClockSample;
	publishedAtMs: number;
	appliedAtMs: number;
	acceptedInputSequence: number;
	sequence: number;
	timeMs: number;
	receivedAtMs: number;
}
/** Last completed worker wake; counters never include a partially executed step. */
export interface ClockSample {
	wakes: number;
	steps: number;
	stepsInWake: number;
	wakeMs: number;
	maxStepMs: number;
	debtMs: number;
	/** Epoch milliseconds (timeOrigin + now) of simulation time zero. Each step runs
	 * for a fixed deadline, so a simulation time maps to wall time by this origin
	 * even when a late wake executes several steps at once. */
	originMs: number;
}
/*
================
Clock

The frame owner supplies time through one visible runtime clock.
================
*/
export interface Clock extends Disposable {
	sample(): ClockSample;
	start(): void;
	reanchor?(): number;
}

/*
================
WorldViewSnapshot

Copied world projection used by picking, after camera collision and aspect
resolution. Coordinates are relative to originRegion; the matrix is column-major.
================
*/
export interface WorldViewSnapshot {
	readonly matrix: Float32Array;
	readonly originRegion: number;
	readonly width: number;
	readonly height: number;
}

/*
================
RuntimeControl

External controls enter through the runtime owner rather than mutating subsystems.
================
*/
export interface RuntimeControl extends Disposable {
	audioSnapshot(): import("./audio").AudioResidencySnapshot;
	/** Bounded copied diagnostics; collecting them never waits for GPU readback. */
	gpuTiming(): GpuTimingStats & { readonly enabled: boolean; };
	/** The queue-work totals so far (gpu-work counters, #4392). */
	gpuWork(): import("@/engine/foundation/rendering/gpu-work").GpuWorkTotals;
	retryWorld(): void;
	session( command: SessionCommand ): void;
	sessionState(): SessionState | null;
	entity( gid: number ): import("./world").EntityState | undefined;
	gameplay(): import("./gameplay").GameplayState | null;
	/** The presented entities, as the UI receives them each frame. */
	entities(): readonly import("./world").EntityState[];
	/** The Berserk orb gauge the UI presents. */
	berserkGauge(): import("./orb").BerserkGauge | undefined;
	/** The actors the renderer draws this frame. */
	characterActors(): readonly import("./character").CharacterActor[];
	/** Copied counters and retained-pose eligibility; does not advance animation. */
	characterStats(): CharacterStatistics;
	/** The world's counters, the weather's among them. */
	worldStats(): import("./scene").WorldRenderStats;
	/**
	 * Whether world entry is complete: the loading screen's own test (scene
	 * drawn, local player, navigation, audio and the character and UI
	 * baselines ready; runtime-world-entry.ts), as the UI receives it. A
	 * bench measures the world from here, not from the session's world phase,
	 * which starts while the entry still loads.
	 */
	worldEntered(): boolean;
	/**
	 * Whether the interface shows the world: the entry is released and the
	 * loading screen, with its Ready tail (loading-presentation.ts), is down,
	 * so the pointer reaches the world (until then ui.blocks holds the whole
	 * screen). A replay starts its clip here: the recorded world was open.
	 */
	worldShown(): boolean;
	// The native graphic options' draw switches (GRAPHIC_OPTION_*), for a bench
	// that weighs what each category costs the GPU.
	setRenderMode( mode: number, enabled: boolean ): void;
	/**
	 * characterStats plus the posed culling ceiling. Reads displayed-pose
	 * palettes, which can force CPU pose evaluation: diagnostics only, never
	 * inside a measured frame window.
	 */
	characterCullCensus(): CharacterStatistics;
	/** Read-only orbit camera the input owner holds (yaw/pitch/distance). */
	camera(): import("./input").CameraInput;
	/** Port-only, custom (#6049): the replay player holds its recorded camera (InputOwner.placeCamera). */
	placeCamera( view: import("./input").CameraInput ): void;
	/** Copied last prepared world view; null before preparation or after failure/disposal. */
	worldView(): WorldViewSnapshot | null;
	/** Drain the recent raw diagnostic tail. World replay uses lossless batch capture separately. */
	takeNative(): import("./world").WorldEvent[];
}

/*
================
ViewerMark

A stage of a viewer page's load, marked once on the page's clock
(viewer-timeline.ts VIEWER_MARKS keeps their order).
================
*/
export type ViewerMark =
	| "entry"
	| "features"
	| "renderer"
	| "catalogue"
	| "dressed"
	| "resident"
	| "framed"
	| "glowing"
	| "fitted"
	| "painted"
	| "picture";

/*
================
ViewerDownloads

The worker's downloads on the page's clock: how many, their bytes, the
first start and the last end, and the slowest few.
================
*/
export interface ViewerDownloads {
	count: number;
	bytes: number;
	firstStartMs: number | null;
	lastEndMs: number | null;
	slowest: { path: string; startMs: number; ms: number; firstByteMs: number; bytes: number; }[];
}

/*
================
ViewerLoadReport
================
*/
export interface ViewerLoadReport {
	// Each reached stage's time, in page milliseconds.
	marks: Partial<Record<ViewerMark, number>>;
	downloads: ViewerDownloads;
}

/*
================
ViewerTimeline
================
*/
export interface ViewerTimeline {
	// Notes a stage's first arrival; later calls are ignored.
	mark( stage: ViewerMark ): void;
	has( stage: ViewerMark ): boolean;
	// The report so far, with the worker's download records.
	report( requests: readonly import("./assets").AssetRequestTiming[] ): ViewerLoadReport;
}

/*
================
ViewerLight

Port-only, not native: the 3D viewer's studio light. The renderer writes it
over the frame environment's diffuse and ambient colours (linear 0..1 RGB)
and lights along direction (a unit vector toward the light, in the doll's
space) in place of the retail 45-degree light. The game never sets one, so
every in-game portrait keeps the native light.
================
*/
export interface ViewerLight {
	readonly diffuse: readonly [number, number, number];
	readonly ambient: readonly [number, number, number];
	readonly direction: readonly [number, number, number];
}
