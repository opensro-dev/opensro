/*
===========================================================================

particle-layout.ts - the particle pass's shared sizes, frame words and
stream records

What the presentation owner (particles.ts), its arenas, pages, batches
and CPU fallback all read: the byte sizes of a slot's instance and
palette, the stream frame's parameter words (particle-shader.ts Params),
and the records each keeps per stream, arena output and input page.

===========================================================================
*/
import type { ParticleGpuRows, ParticleGraphRows, ParticlePresentation } from "../internal/gpu-contract";
import type { BufferSlice } from "./buffer-slabs";
import type { MaterialTable } from "./particle-materials";

// The parameter block that opens a stream's frame, before its actor rows.
export const PARAMS_FLOATS = 24;
// Params words (particle-shader.ts): slots a row, slot count, graph flag,
// view mode, lifetime, loop, material fps and frame count, step sampling,
// the material table's vec4, GPU ticks, the program block's vec4 offset,
// and the view axes (three vec4s from word 12).
export const WORD_SLOTS = 0;
export const WORD_COUNT = 1;
export const WORD_GRAPH = 2;
export const WORD_VIEW = 3;
export const FRAME_LIFETIME = 4;
export const FRAME_LOOP = 5;
export const FRAME_FPS = 6;
export const FRAME_FRAMES = 7;
export const WORD_STEP_SAMPLING = 8;
export const WORD_TABLE = 9;
export const WORD_GPU_TICKS = 10;
export const WORD_PROGRAM = 11;
export const FRAME_AXES = 12;
// The view axes' floats (three vec4s).
export const AXES_FLOATS = 12;
export const VEC4_FLOATS = 4;
// A float word's bytes.
export const WORD_BYTES = 4;
// A record's bytes (particle-records.ts PARTICLE_RECORD words).
export const RECORD_BYTES = 256;
// particle-program.ts particleRandomTable: 5000 samples.
export const RANDOM_TABLE_FLOATS = 5000;
// Slots a workgroup, and a dispatch group's words (frame vec4, input and
// output starts, slot offset).
export const WORKGROUP = 64;
export const GROUP_WORDS = 4;
export const GROUP_BYTES = 16;
// A slot's computed instance and palette.
export const INSTANCE_BYTES = 160;
export const PALETTE_BYTES = 64;
export const INSTANCE_FLOATS = 40;
export const PALETTE_FLOATS = 16;
// Material frame colours and windows: four floats a frame.
export const FRAME_FLOATS = 4;
// WORD_GPU_TICKS of a retained graph stream (particle-batches.ts retained
// batches): its rows name graph frames instead of holding their clock.
export const RETAINED_GRAPH = 2;
// The graph frames (particle-graph-frames.ts): a view header of the camera
// and y view axes (three vec4s each), then a frame a graph slot: its time,
// tick fraction and slot generation, then its holder follow
// (HOLDER_FOLLOW floats: turn and move, then pivot).
export const GRAPH_VIEW_FLOATS = 24;
export const GRAPH_VIEW_Y = 12;
// View headers, one a characters pass (the world, the HUD portrait, four
// party portraits, two dolls, with room to spare): every pass faces its
// own camera, so the portrait's view never turns the world's glows.
export const GRAPH_VIEWS = 16;
// Where the graph frames start, past the view headers.
export const GRAPH_FRAMES_START = GRAPH_VIEWS * GRAPH_VIEW_FLOATS;
export const GRAPH_FRAME_FLOATS = 24;
export const GRAPH_FRAME_TIME = 0;
export const GRAPH_FRAME_FRACTION = 1;
export const GRAPH_FRAME_GENERATION = 2;
export const GRAPH_FRAME_FOLLOW = 4;

/*
================
ParticleBinding

What a stream's draw binds for its instances and palettes: its slice of
the arena output.
================
*/
export type ParticleBinding = {
	readonly instances: BufferSlice["binding"];
	readonly bones: GPUBufferBinding;
};

/*
================
Output

Resident slots preserve the fields an expired particle does not overwrite.
================
*/
export type Output = {
	readonly count: number;
	readonly records: GPUBuffer;
	readonly instances: GPUBuffer;
	readonly bones: GPUBuffer;
};

/*
================
Arena

Each arena fits the device's largest storage binding. Streams keep their
slot ranges until release; empty arenas are retired at the next frame.
================
*/
export type Arena = {
	top: number;
	live: number;
	readonly free: [number, number][];
	// The arena's streams this frame. encode replaces it with a new set
	// instead of clearing it (V8 puts a long-lived set's next table in the
	// old generation, where only a full collection frees it).
	pending: Set<Stream>;
	output?: Output;
	// The output a growth replaced: encode copies its contents into the new
	// one before any dispatch or pass reads it (flushGrowth).
	copyFrom?: Output;
};

/*
================
Stream

Tick records copy only admitted dirty ranges. Frame parameters snapshot at
presentation, before the caller can reuse its scratch rows.
================
*/
export type Stream = {
	readonly rows: number;
	readonly slots: number;
	readonly frames: ParticlePresentation["frames"];
	// The GPU ticks' program block, at the end of frame (particle-gpu-program.ts).
	readonly program: Float32Array | undefined;
	readonly records: Float32Array;
	readonly frame: Float32Array;
	readonly words: Uint32Array;
	// The stream's material frames in their resident store; none without
	// frames, or under the CPU fallback, which reads frames itself.
	readonly table: MaterialTable | undefined;
	readonly instances: GPUBuffer;
	readonly bones: GPUBuffer;
	readonly outputStart: number;
	// The slots reserved at outputStart: rows * slots, rounded up so every
	// slice starts on the binding offset alignment.
	readonly outputSlots: number;
	readonly arena: Arena;
	// Points the draw at its slice; called again when the arena's output grows.
	readonly bind: ( binding: ParticleBinding ) => void;
	// The draw reads the arena output (false under the CPU fallback, which
	// writes the draw's own buffers).
	bound: boolean;
	// A graph stream whose rows name their graph frames, dispatched from its
	// arena's retained batch (particle-batches.ts), and whether its frame
	// changed since that batch last took it.
	readonly retained: boolean;
	frameDirty: boolean;
	// The frame count (particle-batches.ts beginFrame) the stream last
	// presented in its retained batch, and where its frame sits in that
	// batch's resident store, in floats.
	shownFrame: number;
	retainedAt: number;
	// The graph state pages its rows read (particles.ts writeSources): it
	// is a member of its arena's retained batch of each.
	statePages: number[];
	initialized: boolean;
	dirtyStart: number;
	dirtyEnd: number;
	// Which slots' records changed since their last upload: only those go
	// up, so a GPU-advanced or GPU-rebased record a neighbour's birth
	// coalesced into the dirty range is not replaced by its CPU copy.
	readonly changed: Uint8Array;
	// The rows whose follow and palette this frame's GPU transforms give.
	gpuRows: ParticleGpuRows | undefined;
	// The rows whose records a graph instance writes (particle-graphs.ts):
	// each row's instance, read where its records sit (particles.ts
	// writeSources).
	graphRows: ParticleGraphRows | undefined;
	empty: boolean;
};

/*
================
Page

One immutable input snapshot per encoded pass in a frame: dirty records
and frame parameters. Bindings follow output arena growth and the pass's
material store without changing already encoded commands.
================
*/
export type Page = {
	readonly records: Float32Array;
	readonly frame: Float32Array;
	readonly words: Uint32Array;
	readonly buffers: readonly GPUBuffer[];
	binding: GPUBindGroup;
	output: Output;
	materials: GPUBuffer;
	graphFrames: GPUBuffer;
	readonly count: number;
};

/*
================
streamSize

A stream's slots: every row's.
================
*/
export function streamSize( stream: Stream ): number {
	return stream.rows * stream.slots;
}
