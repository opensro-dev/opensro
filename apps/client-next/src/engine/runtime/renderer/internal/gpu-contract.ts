/*
===========================================================================

gpu-contract.ts - the renderer's internal device contracts

Draw handles and the command interfaces the device owners implement
(geometry, images, UI, frame) for the renderer modules.

===========================================================================
*/
import type { ActorSceneUpdate } from "@/engine/foundation/rendering/actor-scene-layout";
import type { UiAnchors, UiScene, UiUploads } from "@/engine/contracts/ui";
import type { Geometry } from "@/engine/contracts/geometry";
import type { Disposable, RuntimePhase, Viewport } from "@/engine/contracts/runtime";
import type { UiTexture } from "@/engine/contracts/texture";
import type { SocketJobs, SocketReadback } from "@/engine/foundation/rendering/socket-jobs";
import type { ClothGpuPlan } from "@/engine/foundation/animation/cloth-gpu-plan";
import type { ClothCommand } from "@/engine/foundation/animation/cloth-schedule";
// Narrow capabilities: device and queue never leave their owner.
/*
================
SocketChannel

One character renderer's GPU sockets. available: whether queue runs
jobs (the pipeline is built). queue: this frame's jobs, run at the
frame's encode; the ticket a later readback names, 0 when refused.
readback: the newest bones that landed, a frame or more old.
================
*/
export type SocketChannel = {
	available(): boolean;
	queue( jobs: SocketJobs<GeometryDraw> ): number;
	// Copies job's composed world of this frame's encode to buffer at
	// offset, on encoder; false for an invalid or unknown job.
	copyWorld?( encoder: GPUCommandEncoder, job: number, buffer: GPUBuffer, offset: number ): boolean;
	readback(): SocketReadback | null;
	dispose(): void;
};
/*
================
FrameCommands
================
*/
export interface FrameCommands {
	prepare?( encoder: GPUCommandEncoder, timing?: GpuTimingFrame ): void;
	beginTiming?( frameId?: number ): GpuTimingFrame | undefined;
	// Scene bundles execute into the frame's scene target (the HDR stage's
	// float intermediate when on); the default is the presented 8-bit frame.
	createBundleEncoder( depth?: boolean, scene?: boolean ): GPURenderBundleEncoder;
	createEncoder(): GPUCommandEncoder;
	submit( buffer: GPUCommandBuffer ): void;
}
/*
================
DepthTarget
================
*/
export interface DepthTarget extends Disposable {
	readonly view: GPUTextureView;
}
/*
================
ColorTarget
================
*/
export interface ColorTarget extends DepthTarget {
	encodePresent( encoder: GPUCommandEncoder, target: GPUTexture ): void;
}
/*
================
SurfaceCommands
================
*/
export interface SurfaceCommands {
	createColor( width: number, height: number ): ColorTarget;
	createDepth( width: number, height: number ): DepthTarget;
	configure( context: GPUCanvasContext, format: GPUTextureFormat ): void;
}
/*
================
FlareInput
================
*/
export interface FlareInput {
	readonly uniforms: Float32Array;
	readonly textures: readonly ImageDraw[];
}
/*
================
FlareDraw
================
*/
export interface FlareDraw {
	readonly compute: GPUComputePipeline;
	readonly binding: GPUBindGroup;
	readonly entries: readonly {
		readonly pipeline: GPURenderPipeline;
		readonly binding: GPUBindGroup;
		readonly index: number;
		readonly count: number;
	}[];
}
/*
================
BloomDraw
================
*/
export interface BloomDraw {
	readonly view: GPUTextureView;
	encode( encoder: GPUCommandEncoder, target: GPUTextureView ): void;
}
/*
================
HdrDraw

After resolving the scene, the frame can reuse view for a transparent
preview. Preview RGB is premultiplied by coverage alpha; encodePreview
tone-maps its unassociated color and composites over the presented UI.
================
*/
export interface HdrDraw extends BloomDraw {
	encodePreview( encoder: GPUCommandEncoder, target: GPUTextureView ): void;
}

/*
================
AmbientOcclusionDraw

The experimental occlusion stage (#2094): view is the blurred factor
the surfaces sample (their binding 15), stable between resizes;
encode totals this frame's stored depth into it for the next frame.
The view is null while the live target has no measurement yet
(creation, resize, re-enable): the surfaces then keep the white view,
so the factor is 1 and a fresh target's zero is never sampled.
================
*/
export interface AmbientOcclusionDraw {
	readonly view: GPUTextureView | null;
	encode( encoder: GPUCommandEncoder, depth: GPUTextureView ): void;
}
/*
================
MsaaDraw

The experimental 4x multisampled scene buffers (device/msaa.ts). The
renderer prepares them per frame; the frame owner names the colour view as
its scene attachment and resolves into the stage chain's own scene view.
================
*/
export interface MsaaDraw {
	// The 4x colour the scene pass renders into; its resolveTarget is the
	// stage chain's own scene view.
	readonly view: GPUTextureView;
	// The 4x depth of the scene pass.
	readonly depth: GPUTextureView;
	// The samples' minimum into the scene's single-sampled depth.
	resolveDepth( encoder: GPUCommandEncoder, target: GPUTextureView ): void;
}
/*
================
SunShadowOwner

The experimental sun cascade (device/sun-shadow.ts). The renderer prepares
it per frame and the frame owner encodes its caster pass.
================
*/
export interface SunShadowOwner {
	active(): boolean;
	cascadeView(): GPUTextureView;
	prepare( on: boolean, eye: readonly number[], light: readonly number[] ): void;
	encode( encoder: GPUCommandEncoder, casters: readonly GeometryDraw[], timing?: GpuTimingFrame ): void;
	forget( draw: GeometryDraw ): void;
	dispose(): void;
}
/*
================
ExperimentalFrame

The frame's experimental stages: the HDR float intermediate (its tone map
pass or the bloom chain's tonemapping copy-back) and the sun cascade's
caster list.
================
*/
export interface ExperimentalFrame {
	readonly sceneScale?: {
		readonly view: GPUTextureView;
		readonly frameDepth: GPUTextureView;
		resolve( encoder: GPUCommandEncoder, target: GPUTextureView ): void;
		resolveDepth( encoder: GPUCommandEncoder ): void;
	};
	readonly hdr?: HdrDraw;
	/** The video page's brightness stage (a native setting, not an
	 * experiment): the scene's gamma resolve, device/brightness.ts. */
	readonly brightness?: BloomDraw;
	readonly sunShadow?: SunShadowOwner;
	readonly casters?: readonly GeometryDraw[];
	readonly ao?: AmbientOcclusionDraw;
	readonly msaa?: MsaaDraw;
	// Port-only, custom (SRO_FIREWORKS): the standing firework show.
	readonly fireworks?: FireworksDraw;
}
/*
================
DeviceOwner
================
*/
export interface DeviceOwner extends Disposable {
	/** The adapter's features and limits once acquired (device.ts gpuFacts). */
	adapterFacts(): import("@/engine/foundation/rendering/gpu-facts").GpuFacts | null;
	// The texture compression features of this device once it exists, empty
	// when it never does (foundation/assets/texture-variants.ts).
	textureFeatures(): Promise<readonly string[]>;
	upscale(): {
		encodeUpscale(
			encoder: GPUCommandEncoder,
			source: GPUTextureView,
			target: GPUTextureView,
			antialias?: boolean
		): void;
		encodeDepthUpscale( encoder: GPUCommandEncoder, source: GPUTextureView, target: GPUTextureView ): void;
	};
	/** Bracket one frame, from its first preparation to its last submit: a GPU
	 * resource released in between outlives the command buffers that name it. */
	beginFrame(): void;
	endFrame(): void;
	/** As many frames as may wait for the GPU are waiting (frame-queue.ts). */
	frameQueueFull(): boolean;
	particleQuery(
		points: Float32Array,
		matrix: Float32Array,
		color: GPUTextureView,
		depth: GPUTextureView
	): Promise<readonly boolean[]>;
	textureOptions( filtered: boolean, detail: number ): void;
	experimentalVideo( value: import("@/engine/foundation/ui/experimental-options").ExperimentalVideo ): void;
	bloom( width: number, height: number, enabled: boolean ): BloomDraw | undefined;
	hdr( width: number, height: number, enabled: boolean ): HdrDraw | undefined;
	brightness( width: number, height: number, gamma: number ): BloomDraw | undefined;
	msaa( width: number, height: number, enabled: boolean ): MsaaDraw | undefined;
	sunShadow(): SunShadowOwner;
	ambientOcclusion(
		width: number,
		height: number,
		enabled: boolean,
		camera: import("@/engine/contracts/scene").WorldCamera
	): AmbientOcclusionDraw | undefined;
	gpuTiming(): GpuTimingStats | null;
	/** The queue-work totals counted so far (foundation/rendering/gpu-work.ts). */
	gpuWork(): import("@/engine/foundation/rendering/gpu-work").GpuWorkTotals;
	/** The live GPU allocation totals counted so far (foundation/rendering/gpu-allocations.ts). */
	gpuAllocations(): import("@/engine/foundation/rendering/gpu-allocations").GpuAllocationTotals;
	portraitTarget( id?: string, width?: number, height?: number ): GPUTextureView;
	/** A portrait target's last frame as packed RGBA (the 3D viewer's still). */
	readPortrait( id: string ): Promise<{ width: number; height: number; rgba: Uint8ClampedArray; }>;
	/** Transfer a UI image to the device; false when residency refuses it (ui.ts). */
	uiTexture( id: string, image: UiTexture | null ): boolean;
	// targetWidth: the frame's physical width, so the UI pass knows its pixels per UI unit.
	// anchors: the rows and view placed labels name (world-labels.ts).
	ui( scene: UiScene | null, targetWidth?: number, anchors?: UiAnchors ): readonly UiDraw[];
	/** What the last UI prepare wrote: quad records and anchor rows (ui.ts). */
	uiUploads?(): UiUploads;
	// directional: light along the environment's sun direction this frame
	// (the 3D viewer's studio light), whatever the Experimental stage says.
	worldView(
		transform: Float32Array,
		environment: Float32Array,
		shadowEnabled?: boolean,
		directional?: boolean
	): void;
	sky(): ImageDraw | null;
	thunder( color: readonly number[] ): ImageDraw | undefined;
	// Null between shows lets the passes' targets go.
	fireworks( frame: FireworksFrame | null, stars: () => Float32Array<ArrayBuffer> ): FireworksDraw | undefined;
	flares( input: FlareInput, depth: GPUTextureView ): FlareDraw | undefined;
	geometry(): GeometryCommands | null;
	images(): ImageCommands | null;
	recoverable(): boolean;
	/** The leg this device's start has reached (foundation/rendering/device-start.ts, #5174). */
	startStage(): import("@/engine/foundation/rendering/device-start").DeviceStartStage;
	phase(): RuntimePhase;
	error(): string | null;
	/** Record a failure the frame met on this device (device.ts fail): a
	 * memory refusal becomes recoverable, so the renderer replaces the
	 * device instead of ending on its own failure (#2866). */
	fail( error: unknown ): void;
	commands(): FrameCommands | null;
	surfaceCommands(): SurfaceCommands | null;
	format(): GPUTextureFormat;
}
/*
================
SurfaceOwner
================
*/
export interface SurfaceOwner extends Disposable {
	depth(): GPUTextureView;
	acquire( viewport: Viewport, offscreen?: boolean, scale?: number, separateScene?: boolean ): GPUTextureView;
	frameView(): GPUTextureView;
	frameDepth(): GPUTextureView;
	/** Acquire the current swapchain texture only when encoding the final
	 * presentation; a deferred query may have crossed browser frames. */
	encodePresent( encoder: GPUCommandEncoder ): void;
}
/*
================
FireworksFrame

Port-only, custom (SRO_FIREWORKS): one frame of a firework show, in the
scene's space (foundation/fireworks/shells.ts and view.ts). width and
height are the scene target's.
================
*/
export type FireworksFrame = import("@/engine/foundation/fireworks/view").FireworksView & {
	readonly matrix: Float32Array;
	readonly width: number;
	readonly height: number;
	readonly unit: number;
	readonly time: number;
	// How far the scene is darkened for the show: 0 not at all, 1 to night.
	readonly night: number;
	readonly shells: Float32Array<ArrayBuffer>;
	readonly rows: readonly import("@/engine/foundation/fireworks/shells").ShellRow[];
	readonly lights: Float32Array<ArrayBuffer>;
};
/*
================
FireworksDraw

The prepared passes: over the scene's colour, reading its finished depth.
================
*/
export interface FireworksDraw {
	encode( encoder: GPUCommandEncoder, scene: GPUTextureView, depth: GPUTextureView ): void;
}
/*
================
DeferredDraw
================
*/
export interface DeferredDraw {
	readonly asynchronous: boolean;
	prepare(): readonly GeometryDraw[] | Promise<readonly GeometryDraw[]>;
}
/*
================
FrameOwner
================
*/
export interface FrameOwner {
	// Bundles recorded so far (frame.ts): walked runs and static block.
	stats?(): { readonly geometryRecords: number; readonly persistentRecords: number; };
	draw(
		view: GPUTextureView,
		image?: ImageDraw,
		geometry?: GeometryDraw,
		depth?: GPUTextureView,
		world?: readonly GeometryDraw[],
		ui?: readonly UiDraw[],
		preview?: readonly GeometryDraw[],
		flares?: FlareDraw,
		thunder?: ImageDraw,
		portrait?: {
			readonly target: GPUTextureView;
			readonly depth: GPUTextureView;
			readonly draws: readonly GeometryDraw[];
		},
		doll?: {
			readonly target: GPUTextureView;
			readonly depth: GPUTextureView;
			readonly draws: readonly GeometryDraw[];
		},
		partyPortraits?: readonly {
			readonly target: GPUTextureView;
			readonly depth: GPUTextureView;
			readonly draws: readonly GeometryDraw[];
		}[],
		frameId?: number,
		deferred?: DeferredDraw,
		bloom?: BloomDraw,
		reflection?: { encode( encoder: GPUCommandEncoder ): void; },
		experimental?: ExperimentalFrame,
		presentation?: SurfaceOwner,
		persistent?: PersistentWorld
	): void | Promise<void>;
}

/*
================
PersistentWorld

Port-only, not native (#4692): the static object runs (world.ts
staticObjectGroup), the same GPU-culled draws every frame. Run k draws
before the world list's draw at[k], its native place in the draw order.
The recordings are kept while revision (the runs) and drawRevision
(DeviceDraw.revision: bindings, pipelines, arguments buffers) hold, so a
frame touches none of their draws.
================
*/
export interface PersistentWorld extends WorldPersistent {
	readonly drawRevision: number;
}

/*
================
WorldPersistent

The world's side of PersistentWorld, whose at indexes the world's draws.
================
*/
export interface WorldPersistent {
	readonly blocks: readonly (readonly GeometryDraw[])[];
	readonly at: readonly number[];
	readonly revision: number;
}

/*
================
ImageDraw
================
*/
export interface ImageDraw {
	readonly pipeline: GPURenderPipeline;
	readonly binding: GPUBindGroup;
}
/*
================
ImageCommands
================
*/
export interface ImageCommands {
	upload(
		image: import("@/engine/contracts/texture").WorldTexture,
		frames?: readonly import("@/engine/contracts/texture").WorldTexture[],
		mipmaps?: boolean
	): ImageDraw;
	release( draw: ImageDraw ): void;
}

/*
================
GeometryDraw
================
*/
export interface GeometryDraw {
	readonly deferredParticle?: boolean;
	readonly blended?: boolean;
	readonly pipeline: GPURenderPipeline;
	readonly binding: GPUBindGroup;
	readonly vertices: GPUBuffer;
	readonly indices: GPUBuffer;
	// Where the draw's streams start in shared slab buffers (buffer-slabs.ts),
	// in indices and in vertices; absent is 0.
	readonly firstIndex?: number;
	readonly baseVertex?: number;
	readonly count: number;
	readonly indexCount: number;
	readonly instanceCount: number;
	readonly instanceCapacity: number;
	// A GPU-culled draw (index-cull.ts) takes its counts from these five
	// words (drawIndexedIndirect) instead of indexCount and instanceCount;
	// its indexCount stays the capacity, so a bundle that records it never
	// re-records for a culling change. Null for a direct draw.
	readonly indirect: GPUBuffer | null;
	readonly indirectOffset: number;
}
// Indexed palettes share the exact source storage supplied at upload. Offsets
// are matrix indices, one per instance; updateBones requires a monotonic revision
// and returns actual uploaded bytes (zero for an already published revision).
/*
================
CharacterShadowRequest
================
*/
export interface CharacterShadowRequest {
	readonly matrix: Float32Array;
	readonly receiver: Geometry;
	readonly blob: boolean;
	readonly parts: readonly { readonly draw: GeometryDraw; readonly instance: number; }[];
}
/*
================
ParticlePresentation

One emitted primitive's particles for the GPU presentation pass
(device/particle-shader.ts): rows actors of slots particle slots each.
records and actors use the layouts of foundation/animation/
particle-records.ts. The owner rewrites records only at a tick and marks
the slots it rewrote in [dirtyStart, dirtyEnd); it writes actors and
axes every frame.
================
*/
export interface ParticlePresentation {
	readonly rows: number;
	readonly slots: number;
	// Exact CPU live count when available; omitted callers always dispatch.
	readonly live?: number;
	// The particles belong to a particle graph (one tick fraction an actor).
	readonly graph: boolean;
	// ParticleView: none, camera, y or v (effect-billboard.ts).
	readonly view: number;
	readonly lifetime: number;
	readonly loop: boolean;
	readonly frames?: import("@/engine/contracts/character").CharacterPrimitive["materialFrames"];
	readonly records: Float32Array;
	readonly actors: Float32Array;
	// The camera basis of the view mode: three columns of four floats.
	readonly axes: Float32Array;
	dirtyStart: number;
	dirtyEnd: number;
	// The pass runs the stream's ticks after each birth (particle-shader.ts
	// advanceTicks), from program's block (particle-gpu-program.ts), drawing
	// from random (the shared table, particleRandomTable).
	gpuTicks?: boolean;
	readonly program?: Float32Array;
	random?: Float32Array;
	// The rows whose follow and emitter palette the pass takes from this
	// frame's GPU transforms (ParticleGpuRows).
	readonly gpuRows?: ParticleGpuRows;
	// A graph stream's rows: each row's graph instance (ParticleGraphs), or
	// -1, whose records of emitter the pass copies on the GPU each frame.
	readonly graphRows?: ParticleGraphRows;
	// A graph stream whose rows name their graph frames instead of their
	// clock and follow (particle-streams.ts writeRetainedRow): the device
	// keeps its parameters and rows resident and takes them again only
	// when rowsChanged says the owner rewrote a row since its last
	// presentation.
	readonly retained?: boolean;
	rowsChanged?: boolean;
}
/*
================
ParticleGraphRows
================
*/
export interface ParticleGraphRows {
	readonly emitter: number;
	readonly instances: Int32Array;
}
/*
================
ParticleGraphStep

One frame's step of a graph instance (device/particle-graph-shader.ts):
the ticks after last up to target on the graph clock that starts at actor
tick start, the emission stop in actor seconds, the region shift since the
last step, the program header scale and the holder transform before it,
which the ticks run at and the holder follow is measured by. job names
the holder's GPU socket job on channel (-1: none): the step then takes the
world this frame's socket pass composes over transform, which stays the
CPU's placement of a job the pass did not compose.
================
*/
export interface ParticleGraphStep {
	last: number;
	target: number;
	start: number;
	stop: number;
	keepRoots: boolean;
	shiftX: number;
	shiftZ: number;
	scale: ArrayLike<number>;
	transform: Float32Array;
	job: number;
	channel: SocketChannel | null;
}
/*
================
ParticleGraphs

The GPU particle graph executor (device/particle-graphs.ts): instances of
a model's graph image, stepped each frame by the CPU's lifecycle only.
================
*/
export interface ParticleGraphs {
	create(
		image: import("@/engine/foundation/animation/particle-graph-image").ParticleGraphImage,
		cursor: number
	): number;
	step( id: number, step: ParticleGraphStep ): void;
	release( id: number ): void;
	// The instance's frame this display frame: its graph time and tick
	// fraction, which its retained streams' rows read beside the holder
	// follow its step writes (device/particle-graph-frames.ts).
	publish( id: number, time: number, fraction: number ): void;
	// A characters pass's view header (device/particle-graph-frames.ts) and
	// its return: each pass's retained rows face its own camera.
	claimView(): number;
	releaseView( index: number ): void;
	// Pass index's view matrix this frame, whose camera and y axes its
	// retained rows face.
	view( view: Float32Array, index: number ): void;
	// The instance's frame slot (-1: none) and that slot's generation.
	slot( id: number ): number;
	generation( id: number ): number;
}
/*
================
GraphRibbonLook

A ribbon primitive's look by element age: its emission's lifetime and
loop, its width frames and rate, its material colour frames (rgba) and
rate.
================
*/
export interface GraphRibbonLook {
	readonly lifetime: number;
	readonly loop: boolean;
	readonly widths: ArrayLike<number>;
	readonly fps: number;
	readonly colors: ArrayLike<number>;
	readonly colorFps: number;
}
/*
================
GraphRibbonRequest

A graph ribbon draw's rows this frame (device/particle-ribbon-shader.ts):
per row its instance, tick fraction, graph time and opacity (its holder
follow is its instance's graph frame); the primitive's look; the view its
strips face.
================
*/
export interface GraphRibbonRequest {
	readonly emitter: number;
	readonly spline: boolean;
	readonly points: number;
	readonly ribbon: GraphRibbonLook;
	rows: number;
	readonly instances: Int32Array;
	readonly fractions: Float32Array;
	readonly times: Float32Array;
	readonly opacities: Float32Array;
	readonly view: Float32Array;
}
/*
================
ParticleGpuRows

Per row: follows[r], the socket job (channel's) whose composed world is
the row's follow this frame, and palettes[r], the matrix of palette's GPU
skin palette that is its emitter palette; -1 keeps the CPU's words. Read
at the frame's encode, after the skeletal and socket passes wrote them.
================
*/
export interface ParticleGpuRows {
	readonly follows: Int32Array;
	readonly palettes: Int32Array;
	channel: SocketChannel | null;
	palette: Float32Array | null;
}
/*
================
DrawRelease

When and from where a draw was released. A released draw's buffers are
retired at the end of the releasing frame, so any later frame that still
lists it would submit destroyed storage ("used in submit while destroyed").
================
*/
export interface DrawRelease {
	readonly atMs: number;
	readonly stack: string;
}
/*
================
GpuBonesRequest

One palette stream's GPU sampling. source is the stream's palette words,
a slot a pose; a null sample is a CPU-owned slot already written there.
owners[i] names slot i's skeletal sample (its pose) and versions[i] that
pose's revision: a sample is evaluated once a revision, however many
streams, primitives or consumers read it (device/animation.ts).
================
*/
export type GpuBonesRequest = {
	// Output for this submission only. Cleared before every reuse.
	refusal?: string;
	source: Float32Array;
	model: import("@/engine/contracts/character").CharacterModel;
	primitive: import("@/engine/contracts/character").CharacterPrimitive;
	samples: readonly (import("@/engine/contracts/character").CharacterGpuSample | null)[];
	owners: readonly object[];
	versions: ArrayLike<number>;
	revision: number;
};

/*
================
GeometryCommands
================
*/
// A coalesced range of instance rows, [first, end).
export interface InstanceRows {
	first: number;
	end: number;
}
export interface GeometryCommands {
	// Port-only, not native: coverage-alpha siblings for the fullscreen HDR
	// scratch target consumed by HdrDraw.encodePreview. Portraits use the
	// original draws because their UI consumer retains native alpha blending.
	hdrPreview( draws: readonly GeometryDraw[] ): readonly GeometryDraw[];
	// Port-only, not native: the MSAA stage's draws for single-sampled passes.
	singleSampled( draws: readonly GeometryDraw[] ): readonly GeometryDraw[];
	waterReflection(
		input: { matrix?: Float32Array; height: number; above: boolean; seconds: number; },
		draws: readonly GeometryDraw[]
	): { encode( encoder: GPUCommandEncoder ): void; } | undefined;
	// The release record of a draw no owner may draw any more; undefined
	// while the draw is live.
	releasedDraw?( draw: GeometryDraw ): DrawRelease | undefined;
	characterShadows?( requests: readonly CharacterShadowRequest[], blob?: ImageDraw ): readonly GeometryDraw[];
	// A character renderer's own GPU socket channel (device/socket-pass.ts):
	// attached actors composed from GPU bones, and bones read back a frame
	// later. Absent without GPU animation.
	socketChannel?(): SocketChannel;
	// The GPU cloth solver (device/cloth-pass.ts): whether it runs, and a
	// cloth draw's command for this frame on plan's state (false: draw is
	// not a live cloth draw, nothing queued).
	clothAvailable?(): boolean;
	// Rows [first, end) of a character draw take their instance matrices
	// from matrices, the batch's table, on the GPU (device/placement-pass.ts);
	// the other row fields and the count stay. False: update the instances.
	placeInstances?( draw: GeometryDraw, matrices: Float32Array, first: number, end: number ): boolean;
	// Whether the particle pass runs emitted particles' ticks on the GPU
	// (device/particle-shader.ts advanceTicks): its pipeline is built.
	particleTicks?(): boolean;
	// The GPU particle graph executor, once its pipelines are built; a new
	// device has a new one, whose instances are its own.
	particleGraphs?(): ParticleGraphs | undefined;
	// A graph effect began while the executor is absent (gpu-facts.ts
	// graphsEarly).
	noteEarlyGraph?(): void;
	// A graph ribbon draw's strips written on the GPU this frame.
	graphRibbon?( draw: GeometryDraw, request: GraphRibbonRequest ): void;
	clothStep?( draw: GeometryDraw, plan: ClothGpuPlan, command: ClothCommand ): boolean;
	// Queues request's palette (GpuBonesRequest); false leaves it to the CPU.
	prepareGpuBones?( request: GpuBonesRequest ): boolean;
	// The frame's render clock, in presentation seconds, before any
	// prepareGpuBones: clocked layers (LayerClock) are evaluated from it.
	clockGpuBones?( seconds: number ): void;
	// Stop sampling an idle batch. The next preparation republishes its rows.
	parkGpuBones?( source: Float32Array ): void;
	// Reuse the last particle output on a repeated character frame.
	repeatParticles?(): void;
	retainParticleDraw?( draw: GeometryDraw ): boolean;
	// The persistent actor records' changes this frame (actor-scene-layout.ts)
	// and the GPU table every subsystem reads them from.
	publishActors?( update: ActorSceneUpdate ): void;
	// GPU visibility and compaction of an opaque character draw's rows
	// (instance-cull.ts): every row stays drawn-eligible, the GPU counts.
	cullInstances?( draw: GeometryDraw, radius: number ): boolean;
	// A culled draw's rows' actor slots (NO_ACTOR_SLOT: placed from its own
	// instances) at the batch's revision of them; true when the cull pass
	// places every row from the actor table (instance-cull.ts actors), so
	// the draw needs no placeInstances.
	mapActors?( draw: GeometryDraw, slots: Int32Array, revision: number ): boolean;
	instanceCullAvailable?(): boolean;
	actorTable?(): GPUBuffer | null;
	gpuAnimationStats?(): {
		enabled: boolean;
		ready: boolean;
		models: number;
		streams: number;
		staticBytes: number;
		streamBytes: number;
		dispatches: number;
		poses: number;
		// GPU-culled character draws and their cull dispatches so far
		// (instance-cull.ts), and the actor table's slot capacity.
		culledDraws?: number;
		cullDispatches?: number;
		actorSlots?: number;
		// The GPU cloth solver (cloth-pass.ts): its pipeline built, why it
		// failed to build (cloth then stays on the CPU solver), the draws
		// holding solver state and its dispatches so far.
		cloth?: { ready: boolean; failure: string | null; cloths: number; dispatches: number; };
	};
	updateMaterialColors( draw: GeometryDraw, rgb: Float32Array, flags: number ): void;
	updateTextureFactor( draw: GeometryDraw, rgba: Float32Array ): void;
	updateEquipmentGlow(
		draw: GeometryDraw,
		color: Float32Array,
		uv: Float32Array,
		gain: number,
		alphaTest: boolean,
		enabled: boolean
	): void;
	// A rowStates draw's per-row equipment glow, ROW_STATE_FLOATS a row from
	// row 0: (r, g, b, 0), (u, v, 0, 0). The shader reads them in place of
	// the uniform's colour and UV; gain, alpha test and enabled stay there.
	updateRowStates( draw: GeometryDraw, states: Float32Array ): void;
	updateTextureTransform( draw: GeometryDraw, matrix: Float32Array ): void;
	updateBones( draw: GeometryDraw, bones: Float32Array, revision?: number ): number;
	// The draw's instances and palettes come from the particle pass this
	// frame; the draw has one instance and one joint a slot.
	presentParticles( draw: GeometryDraw, particles: ParticlePresentation ): void;
	updateIndices( draw: GeometryDraw, indices: Uint32Array ): void;
	// GPU-driven terrain culling (index-cull.ts), port-only, not native.
	// cullDraw makes a draw GPU-culled with room for capacity source indices;
	// cullSource writes source indices (already offset by their vertex slot)
	// at index at; cullRanges replaces its candidate ranges (RANGE_WORDS a
	// range: centre xyz and radius as float bits, source start, count);
	// cullView gives the frame's frustum and the water mirror's
	// (prepareViewFrustum planes).
	cullDraw( draw: GeometryDraw, capacity: number ): void;
	cullSource( draw: GeometryDraw, at: number, indices: Uint32Array ): void;
	cullRanges( draw: GeometryDraw, table: Uint32Array, count: number ): void;
	cullView( main: Float64Array, mirror: Float64Array | null ): void;
	// An opaque world object draw the GPU culls against sphere (object-cull.ts).
	cullObject( draw: GeometryDraw, sphere: readonly number[] ): void;
	// DeviceDraw.revision (PersistentWorld.drawRevision).
	drawRevision(): number;
	// ranges are vertex start/count pairs within positions. Without a slot the
	// positions cover the whole draw; with one (0 included) they are a terrain
	// layer member's vertices at that vertex offset of the draw.
	updatePositions(
		draw: GeometryDraw,
		positions: Float32Array,
		colors?: Float32Array,
		uvs?: Float32Array,
		ranges?: readonly (readonly [number, number])[],
		slot?: number
	): void;
	// Writes a packed vertex stream (14 floats a vertex) at vertex base of a
	// dynamicVertices draw: a terrain layer member taking its slot.
	writeVertices( draw: GeometryDraw, base: number, vertices: Float32Array ): void;
	// Writes cloth stream entries (cloth-stream.ts) from slot first on, into
	// a draw uploaded with clothStream.
	writeClothStream( draw: GeometryDraw, first: number, entries: Uint32Array ): void;
	// Writes a packed vertex stream at vertex base of any draw, keeping no CPU
	// copy: the caller owns the stream (a terrain layer member's vertices).
	streamVertices( draw: GeometryDraw, base: number, vertices: Float32Array ): void;
	// Forgets a dynamicVertices draw's CPU mirror once its positions are final
	// (a settled frontend scene); a later position or vertex write throws.
	dropMirror( draw: GeometryDraw ): void;
	// rows, when given, names the only rows whose values changed since the
	// last update (a coalesced range); the other rows keep their packed bytes.
	updateInstances(
		draw: GeometryDraw,
		instances: Float32Array,
		opacity?: Float32Array,
		appearance?: Float32Array,
		pointLights?: Float32Array,
		paletteOffsets?: Uint32Array,
		rows?: InstanceRows
	): GeometryDraw;
	updateTransform( draw: GeometryDraw, transform: Float32Array ): void;
	// The resident weather drops (weather-particles.ts): records of new drops
	// at a region's slots, a region's billboard corners (written only when
	// they change) and the frame's one simulation step.
	weatherSpawn( region: number, slot: number, records: Uint32Array ): void;
	weatherCorners( region: number, corners: Float32Array ): void;
	// false: the step was refused (too many unsubmitted), and the caller
	// must forget its drops (weather-particles.ts step).
	weatherStep( step: WeatherStep ): boolean;
	upload(
		data: Geometry,
		texture?: ImageDraw,
		paletteOffsets?: Uint32Array,
		environmentImage?: ImageDraw
	): GeometryDraw;
	release( draw: GeometryDraw ): void;
}
/*
================
WeatherStep

One weather simulation step (weather.ts, device/weather-particles.ts):
the view (the native visibility test), the reference and the eye's death
height, dt with the region rebase (x, z), elapsed whole ms, the fixed
ticks the drops' frame counters advance, the drift hash seed, the step's
serial (the birth stamp of the drops spawned for it) and each region's
live window: its oldest live slot and how many slots from there may hold
a live drop.
================
*/
export interface WeatherStep {
	readonly matrix: Float32Array;
	readonly reference: readonly [number, number, number, number];
	readonly motion: readonly [number, number, number];
	readonly elapsedMs: number;
	readonly ticks: number;
	readonly seed: number;
	readonly serial: number;
	readonly windows: readonly { readonly tail: number; readonly live: number; }[];
}

/*
================
PreparedWorld
================
*/
export interface PreparedWorld {
	readonly waterHeight?: number;
	readonly reflectionMatrix?: Float32Array;
	readonly camera: import("@/engine/contracts/scene").WorldCamera;
	readonly groundDecalDraws?: readonly GeometryDraw[];
	/** Port-only (#1640): the admitted Seal of Sun drop rings. */
	readonly sunMarkerDraws?: readonly GeometryDraw[];
	readonly terrainEnd?: number;
	readonly decalDraws?: readonly GeometryDraw[];
	readonly weatherDraws?: readonly GeometryDraw[];
	/** Character insertion boundary; preserve world pass order on both sides. */
	readonly thunder?: readonly number[] | null;
	readonly flares?: FlareInput;
	readonly transparentStart: number;
	readonly originRegion: number;
	readonly matrix: Float32Array;
	readonly draws: readonly GeometryDraw[];
	// Port-only (#4692): the static object runs (WorldPersistent), not among draws.
	readonly persistent?: WorldPersistent;
	readonly environment: Float32Array;
	readonly sky: boolean;
}

/*
================
UiDraw
================
*/
export interface UiDraw {
	readonly layer?: "background" | "world";
	readonly pipeline: GPURenderPipeline;
	readonly binding: GPUBindGroup;
	readonly first: number;
	count: number;
}

/*
================
GpuTimingStats
================
*/
export type GpuTimingStats = import("@/engine/contracts/runtime").GpuTimingStats;
/*
================
GpuTimingFrame
================
*/
export interface GpuTimingFrame {
	pass( name: string ): GPURenderPassTimestampWrites | undefined;
	resolve(): { query: GPUQuerySet; count: number; resolve: GPUBuffer; read: GPUBuffer; } | undefined;
	submitted(): void;
}
