/*
===========================================================================

particles.ts - batched GPU particle presentation and frame input ownership

Composes the particle pass's owners and admits streams to it:

- particle-arenas.ts: the resident output, arenas of aligned slots;
- particle-pages.ts: per-pass input pages and the shared random table;
- particle-batches.ts: device-bounded dispatches over an arena;
- particle-materials.ts: resident material frames;
- particle-cpu-fallback.ts: the CPU path when the pipeline is rejected;
- particle-graphs.ts: the GPU particle graph executor, whose records the
  graph streams copy and whose ribbons it strips, before the pass.

A stream's draw reads its computed instances and palettes in place, from
its slice of the arena output (ParticleBinding): one initial copy
preserves the draw's untouched hidden fields, and nothing is copied back.
Copying every stream's output into the draw's own buffers each frame was
the GPU process's largest particle cost (#4692). A slice is bound before
the frame records its bundles, which is before encode: present allocates
and grows the output and binds the stream, and encode only copies a grown
arena's old contents across. Geometry and the device own the frame
lifecycle (beginFrame after the preceding frame has submitted).

===========================================================================
*/
import {
	ACTOR_GRAPH_COUNT,
	ACTOR_GRAPH_PAGE,
	ACTOR_GRAPH_RECORDS,
	PARTICLE_ACTOR,
	PARTICLE_RECORD
} from "@/engine/foundation/animation/particle-records";
import type { GpuWork } from "@/engine/foundation/rendering/gpu-work";
import type { GeometryDraw, GpuTimingFrame, ParticlePresentation } from "../internal/gpu-contract";
import { createParticleArenas } from "./particle-arenas";
import { createParticleBatches, type ParticleSources } from "./particle-batches";
import { createParticleGraphs } from "./particle-graphs";
import { evaluateCpuStream } from "./particle-cpu-fallback";
import {
	type Arena,
	AXES_FLOATS,
	FRAME_AXES,
	FRAME_FLOATS,
	FRAME_FPS,
	FRAME_FRAMES,
	FRAME_LIFETIME,
	FRAME_LOOP,
	GROUP_BYTES,
	INSTANCE_BYTES,
	PALETTE_BYTES,
	PARAMS_FLOATS,
	type ParticleBinding,
	RETAINED_GRAPH,
	type Stream,
	VEC4_FLOATS,
	WORD_BYTES,
	WORD_COUNT,
	WORD_GPU_TICKS,
	WORD_GRAPH,
	WORD_PROGRAM,
	WORD_SLOTS,
	WORD_STEP_SAMPLING,
	WORD_VIEW,
	WORKGROUP
} from "./particle-layout";
import { createParticleMaterials } from "./particle-materials";
import { createParticlePages } from "./particle-pages";
import { particleShader } from "./particle-shader";
import { destroyNow, type Retire } from "./retirement";

// Device limits when the adapter reports none.
const DEFAULT_STORAGE_BYTES = 128 * 1024 * 1024;
const DEFAULT_WORKGROUP_LIMIT = 65535;
// The state page a retained stream reads when no row names a live graph.
const FIRST_STATE_PAGE = 0;

export type { MatrixTarget, ParticleSources } from "./particle-batches";
export type { ParticleBinding } from "./particle-layout";

/*
================
validShape

Whether a presentation's counts and arrays agree.
================
*/
function validShape( particles: ParticlePresentation ): boolean {
	const count = particles.rows * particles.slots;
	if ( !Number.isSafeInteger( particles.rows ) || particles.rows <= 0 ) return false;
	if ( !Number.isSafeInteger( particles.slots ) || particles.slots <= 0 ) return false;
	if ( !Number.isSafeInteger( count ) || count <= 0 || particles.records.length !== count * PARTICLE_RECORD ) {
		return false;
	}
	return particles.actors.length === particles.rows * PARTICLE_ACTOR && particles.axes.length === AXES_FLOATS;
}

/*
================
sameShape

Whether a held stream still has the presentation's shape.
================
*/
function sameShape( stream: Stream, particles: ParticlePresentation ): boolean {
	return stream.rows === particles.rows && stream.slots === particles.slots && stream.frames === particles.frames &&
		stream.program === particles.program;
}

/*
================
streamFrame

A new stream's frame: parameters, actor rows, then its program block on a
vec4 boundary.
================
*/
function streamFrame( particles: ParticlePresentation ): Float32Array {
	const actorsEnd = PARAMS_FLOATS + particles.rows * PARTICLE_ACTOR;
	const programFloats = Math.ceil( (particles.program?.length ?? 0) / VEC4_FLOATS ) * VEC4_FLOATS;
	const frame = new Float32Array( actorsEnd + programFloats );
	if ( particles.program ) frame.set( particles.program, actorsEnd );
	return frame;
}

/*
================
writeFrame

The presentation's parameters into the stream's frame.
================
*/
function writeFrame( stream: Stream, particles: ParticlePresentation ) {
	const words = stream.words, frame = stream.frame, frames = particles.frames;
	words[WORD_SLOTS] = particles.slots;
	words[WORD_COUNT] = particles.rows * particles.slots;
	words[WORD_GRAPH] = particles.graph ? 1 : 0;
	words[WORD_VIEW] = particles.view;
	frame[FRAME_LIFETIME] = particles.lifetime;
	frame[FRAME_LOOP] = particles.loop ? 1 : 0;
	frame[FRAME_FPS] = frames?.fps ?? 0;
	frame[FRAME_FRAMES] = frames ? frames.colors.length / FRAME_FLOATS : 0;
	words[WORD_STEP_SAMPLING] = frames?.sampling === "step" ? 1 : 0;
	// particle-shader.ts: the stream's ticks run on the GPU, or its rows name
	// their graph frames.
	words[WORD_GPU_TICKS] = stream.retained ? RETAINED_GRAPH : particles.gpuTicks ? 1 : 0;
	const programAt = (PARAMS_FLOATS + particles.rows * PARTICLE_ACTOR) / VEC4_FLOATS;
	words[WORD_PROGRAM] = particles.program ? programAt : 0;
	frame.set( particles.axes, FRAME_AXES );
	frame.set( particles.actors, PARAMS_FLOATS );
}

/*
================
sameRecord

Whether held already holds records' slot s, word for word.
================
*/
function sameRecord( held: Float32Array, records: Float32Array, s: number ): boolean {
	const at = s * PARTICLE_RECORD;
	for ( let i = at; i < at + PARTICLE_RECORD; i++ ) if ( held[i] !== records[i] ) return false;
	return true;
}

/*
================
markChanged

Takes records' slots [start, end) the stream does not already hold
(every one for a stream not yet uploaded), marking them changed.
================
*/
function markChanged( stream: Stream, records: Float32Array, start: number, end: number ) {
	for ( let s = start; s < end; s++ ) {
		if ( stream.initialized && sameRecord( stream.records, records, s ) ) continue;
		stream.records.set( records.subarray( s * PARTICLE_RECORD, (s + 1) * PARTICLE_RECORD ), s * PARTICLE_RECORD );
		stream.changed[s] = 1;
		stream.dirtyStart = Math.min( stream.dirtyStart, s );
		stream.dirtyEnd = Math.max( stream.dirtyEnd, s + 1 );
	}
}

/*
================
DrawBuffers

A draw's own instance and palette buffers, and how it binds a slice.
================
*/
type DrawBuffers = {
	instances: GPUBuffer;
	bones: GPUBuffer;
	bind: ( binding: ParticleBinding ) => void;
};

/*
================
createParticlePresentation
================
*/
export function createParticlePresentation( device: GPUDevice, retire: Retire = destroyNow, work?: GpuWork ) {
	let pipeline: GPUComputePipeline | undefined, failure: string | null = null, disposed = false, cpuSlots = 0;
	let cpuDispatches = 0;
	const streams = new Map<GeometryDraw, Stream>();
	// The arenas with streams this frame: a new set after each encode.
	let pending = new Set<Arena>();
	const storageLimit = Math.min(
		device.limits.maxStorageBufferBindingSize ?? DEFAULT_STORAGE_BYTES,
		device.limits.maxBufferSize ?? DEFAULT_STORAGE_BYTES
	);
	const groupLimit = device.limits.maxComputeWorkgroupsPerDimension ?? DEFAULT_WORKGROUP_LIMIT;
	const arenas = createParticleArenas( { device, retire, storageLimit, streams } );
	const graphs = createParticleGraphs( { device, retire, storageLimit, work } );
	const pages = createParticlePages( {
		device,
		retire,
		storageLimit,
		pipeline: () => pipeline!,
		graphFrames: graphs.framesBuffer,
		graphStates: graphs.stateBuffer
	} );
	const materials = createParticleMaterials( device, storageLimit, retire, work );
	const batches = createParticleBatches( {
		device,
		work,
		storageLimit,
		groupLimit,
		arenas,
		pages,
		materials,
		graphs,
		pipeline: () => pipeline!,
		retire
	} );
	const built = Promise.resolve()
		.then( () => {
			const module = device.createShaderModule( { label: "particle-presentation", code: particleShader } );
			const compute = { module, entryPoint: "main" };
			return device.createComputePipelineAsync( { label: "particle-presentation", layout: "auto", compute } );
		} )
		.then( value => {
			if ( !disposed ) pipeline = value;
		} )
		.catch( error => {
			if ( !disposed ) failure = String( error );
		} );
	// The graph passes (particle-graphs.ts) build on their own, and the
	// renderer does not wait for them: their EFP interpreter is the
	// device's slowest compile (3.2 s of a 3.8 s start, measured on a
	// desktop, 2026-12-11), and nothing needs it to start. Until both
	// passes are built, graphs() answers undefined and no graph steps;
	// a model's emitters adopt the graphs the frame they arrive
	// (character-emitters.ts particleHistory restarts a history built
	// without them).
	const ready = built;

	/*
	================
	checkLimits

	A new stream must fit one pass and its draw's buffers.
	================
	*/
	function checkLimits( particles: ParticlePresentation, buffers: DrawBuffers ) {
		const count = particles.rows * particles.slots, groups = Math.ceil( count / WORKGROUP );
		const frames = particles.frames;
		const materialBytes = frames ? frames.colors.byteLength + frames.windows.byteLength : 0;
		const frameFloats = PARAMS_FLOATS + particles.rows * PARTICLE_ACTOR + (particles.program?.length ?? 0);
		const frameBytes = frameFloats * WORD_BYTES + groups * GROUP_BYTES;
		if (
			count > arenas.slotLimit || groups > groupLimit || materialBytes > storageLimit || frameBytes > storageLimit
		) {
			throw Error( "Particle stream exceeds device storage limit" );
		}
		if ( count * INSTANCE_BYTES > buffers.instances.size || count * PALETTE_BYTES > buffers.bones.size ) {
			throw Error( "Particle presentation outside its draw" );
		}
	}

	/*
	================
	admit

	A new stream: its slots, frame and material table. Under the CPU
	fallback it writes its draw's own buffers instead of binding a slice.
	================
	*/
	function admit( draw: GeometryDraw, particles: ParticlePresentation, buffers: DrawBuffers ): Stream {
		checkLimits( particles, buffers );
		const count = particles.rows * particles.slots, frame = streamFrame( particles );
		const stream: Stream = {
			rows: particles.rows,
			slots: particles.slots,
			frames: particles.frames,
			program: particles.program,
			records: new Float32Array( count * PARTICLE_RECORD ),
			frame,
			words: new Uint32Array( frame.buffer ),
			table: particles.frames && pipeline ? materials.acquire( particles.frames ) : undefined,
			instances: buffers.instances,
			bones: buffers.bones,
			...arenas.allocate( count ),
			bind: buffers.bind,
			bound: !!pipeline,
			retained: !!particles.retained && !!pipeline,
			frameDirty: true,
			shownFrame: -1,
			statePages: [],
			initialized: false,
			dirtyStart: 0,
			dirtyEnd: count,
			changed: new Uint8Array( count ),
			gpuRows: undefined,
			graphRows: undefined,
			empty: false
		};
		streams.set( draw, stream );
		if ( stream.bound ) arenas.place( stream );
		return stream;
	}

	/*
	================
	release
	================
	*/
	function release( draw: GeometryDraw ) {
		const stream = streams.get( draw );
		if ( !stream ) return;
		batches.leave( stream );
		stream.arena.pending.delete( stream );
		if ( !stream.arena.pending.size ) pending.delete( stream.arena );
		arenas.reclaim( stream.arena, stream.outputStart, stream.outputSlots );
		if ( stream.table ) materials.release( stream.table );
		streams.delete( draw );
	}

	/*
	================
	encodeCpu

	The degraded path: every pending stream evaluated on the CPU.
	================
	*/
	function encodeCpu() {
		for ( const arena of pending ) {
			for ( const stream of arena.pending ) cpuSlots += evaluateCpuStream( device, stream, work );
			cpuDispatches += arena.pending.size;
			arena.pending = new Set();
		}
		pending = new Set();
	}

	/*
	================
	writeSources

	A retained stream's rows' record sources (particle-graphs.ts
	recordSource) into its frame's actor rows, when its rows changed: a
	row without a live graph reads no records. The stream's state pages
	are the pages its rows read; a row without a source names the first,
	so the batch of that page hides it.
	================
	*/
	function writeSources( stream: Stream ) {
		const rows = stream.graphRows!, words = stream.words, pages: number[] = [];
		for ( let r = 0; r < stream.rows; r++ ) {
			const id = rows.instances[r]!, at = PARAMS_FLOATS + r * PARTICLE_ACTOR;
			const source = id >= 0 ? graphs.recordSource( id, rows.emitter, stream.slots ) : undefined;
			words[at + ACTOR_GRAPH_RECORDS] = source?.word ?? 0;
			words[at + ACTOR_GRAPH_COUNT] = source?.records ?? 0;
			words[at + ACTOR_GRAPH_PAGE] = source?.page ?? FIRST_STATE_PAGE;
			if ( source && !pages.includes( source.page ) ) pages.push( source.page );
		}
		if ( !pages.length ) pages.push( FIRST_STATE_PAGE );
		for ( let r = 0; r < stream.rows; r++ ) {
			const at = PARAMS_FLOATS + r * PARTICLE_ACTOR;
			if ( !words[at + ACTOR_GRAPH_COUNT] ) words[at + ACTOR_GRAPH_PAGE] = pages[0]!;
		}
		stream.statePages = pages;
	}

	/*
	================
	queue

	The stream draws this frame: its frame parameters are written, unless
	it stays empty. A retained stream's frame is written only when its rows
	changed (or before its batch first took it): its clock and follow are
	its graph frames', and its records its graphs' state (writeSources).
	It presents in its retained batches (hold), not in the arena's
	pending streams.
	================
	*/
	function queue( stream: Stream, particles: ParticlePresentation ) {
		stream.gpuRows = particles.gpuRows;
		stream.graphRows = particles.graphRows;
		if ( particles.rowsChanged ) stream.frameDirty = true;
		if ( particles.live === 0 && stream.empty ) return;
		stream.empty = particles.live === 0;
		if ( particles.random ) pages.random( particles.random );
		if ( !stream.retained ) {
			writeFrame( stream, particles );
			stream.arena.pending.add( stream );
			pending.add( stream.arena );
			return;
		}
		if ( stream.frameDirty ) {
			writeFrame( stream, particles );
			writeSources( stream );
		}
		batches.hold( stream );
	}

	return {
		/*
		================
		retain

		A visible graph-only draw with the same graph instances and opacity
		continues to read its original state pages. Rejoin after absence.
		A missing, fallback or dirty stream must take the full present path.
		================
		*/
		retain( draw: GeometryDraw ) {
			const stream = streams.get( draw );
			if ( !stream?.retained || stream.frameDirty || stream.empty || disposed ) return false;
			batches.hold( stream );
			return true;
		},
		connect: ( next: ParticleSources ) => batches.connect( next ),
		repeat: () => batches.repeat(),
		ready,
		/*
		================
		graphs

		The GPU particle graph executor, once its passes and the particle
		pass are built.
		================
		*/
		graphs: () => pipeline && graphs.available() ? graphs : undefined,
		graphFacts: graphs.facts,
		graphsFailed: graphs.failed,
		noteEarlyGraph: graphs.noteEarly,
		/*
		================
		available

		Whether the GPU pass runs (and with it GPU ticks): its pipeline is
		built.
		================
		*/
		available: (): boolean => !!pipeline,
		failed: () => failure !== null,
		/*
		================
		beginFrame
		================
		*/
		beginFrame() {
			arenas.beginFrame();
			graphs.beginFrame();
			pages.beginFrame();
			materials.beginFrame();
			batches.beginFrame();
		},
		/*
		================
		present
		================
		*/
		present(
			draw: GeometryDraw,
			instances: GPUBuffer,
			bones: GPUBuffer,
			particles: ParticlePresentation,
			bind: ( binding: ParticleBinding ) => void
		) {
			if ( disposed || (!pipeline && !failure) ) throw Error( "Particle presentation is not ready" );
			if ( !validShape( particles ) ) throw Error( "Invalid particle presentation" );
			const held = streams.get( draw ), count = particles.rows * particles.slots;
			if ( held && !sameShape( held, particles ) ) throw Error( "Particle presentation changed shape" );
			const stream = held ?? admit( draw, particles, { instances, bones, bind } );
			const start = held ? particles.dirtyStart : 0, end = held ? particles.dirtyEnd : count;
			if ( start < end && (start < 0 || end > count) ) throw Error( "Invalid particle record range" );
			// A retained stream's records are its graphs' state: the CPU's
			// are never staged.
			if ( start < end && !stream.retained ) markChanged( stream, particles.records, start, end );
			queue( stream, particles );
		},
		/*
		================
		encode

		Partition independent streams by resident arena, material store and
		per-pass limits. No stream or update is dropped when a batch reaches
		a device limit.
		================
		*/
		encode( encoder: GPUCommandEncoder, timing?: GpuTimingFrame ) {
			if ( !pipeline ) return encodeCpu();
			graphs.encode( encoder, timing );
			for ( const arena of pending ) {
				batches.encode( encoder, timing, arena );
				arena.pending = new Set();
			}
			pending = new Set();
			batches.encodeRetained( encoder, timing );
		},
		release,
		stats: () => ({
			streams: streams.size,
			dispatches: batches.dispatches() + cpuDispatches,
			slots: batches.slots() + cpuSlots,
			arenaBytes: pages.bytes(),
			materials: materials.stats(),
			graphs: graphs.stats()
		}),
		/*
		================
		dispose
		================
		*/
		dispose() {
			if ( disposed ) return;
			disposed = true;
			streams.clear();
			pending.clear();
			pages.dispose();
			materials.dispose();
			graphs.dispose();
			arenas.dispose();
			batches.dispose();
			pipeline = undefined;
		}
	};
}
