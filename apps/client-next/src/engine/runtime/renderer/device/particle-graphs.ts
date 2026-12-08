/*
===========================================================================

particle-graphs.ts - the GPU particle graph executor: plans, instances,
steps and ribbons

Owns every particle graph instance's state on the device and the two
passes that read it each frame, ahead of the particle presentation:

- graph steps (particle-graph-shader.ts): one invocation per instance the
  CPU stepped this frame, ticking it to its target at 20 Hz and writing
  its records and ribbon tick frames into its state, and its holder
  follow into its graph frame;
- graph ribbons (particle-ribbon-shader.ts): one invocation per ribbon
  row, writing its strips into a staging stream that is copied into each
  ribbon draw's vertices.

The CPU publishes lifecycle only: an instance's creation (its model's plan
image and random cursor), a step a frame (the clock, the holder transform
and a region shift) and its release. A step whose holder is a GPU socket
job takes the job's world as this frame's socket pass composed it, copied
over the CPU's transform before the steps run (encodeSteps): the CPU's
stays only for a job the pass did not compose. A model's plan image is uploaded once
into the plan store. Instances live in state pages (one storage binding
each); a page's steps are one dispatch. The particle presentation pass
reads an instance's records where its steps write them, read-only: a
retained batch binds the page (particle-batches.ts), and each row names
its records there by word offset (recordSource), written when the row
changes owner. A released instance's range is reused only after the
frame that released it has submitted (beginFrame).

===========================================================================
*/
import {
	E_SLOTS,
	EMITTER_WORDS,
	graphRecordStart,
	type ParticleGraphImage,
	PLAN_HEADER,
	ST_INDEX
} from "@/engine/foundation/animation/particle-graph-image";
import { particleRandomTable } from "@/engine/foundation/animation/particle-program";
import type { GpuTimingFrame, GraphRibbonRequest, ParticleGraphStep, SocketChannel } from "../internal/gpu-contract";
import {
	NEVER_STOPS,
	particleGraphShader,
	STEP_FRAME,
	STEP_FROM,
	STEP_KEEP,
	STEP_PLAN,
	STEP_SHIFT_X,
	STEP_SHIFT_Z,
	STEP_START,
	STEP_STATE,
	STEP_STOP,
	STEP_TARGET,
	STEP_SCALE,
	STEP_TRANSFORM,
	STEP_WORDS,
	STEPS_HEADER
} from "./particle-graph-shader";
import {
	EMPTY_RIBBON_ROW,
	particleRibbonShader,
	RD_COLOR_FPS,
	RD_COLORS,
	RD_LIFETIME,
	RD_LOOP,
	RD_TABLES,
	RD_WIDTH_FPS,
	RD_WIDTHS,
	RIBBON_DESCRIPTORS,
	RIBBON_HEADER,
	RIBBON_ROW_WORDS,
	RIBBON_VERTEX_FLOATS,
	RR_DESCRIPTOR,
	RR_EMITTER,
	RR_FRACTION,
	RR_FRAME,
	RR_OPACITY,
	RR_PLAN,
	RR_POINTS,
	RR_SPLINE,
	RR_STATE,
	RR_TIME,
	RR_VERTEX,
	RR_VIEW
} from "./particle-ribbon-shader";
import { createGraphFrames } from "./particle-graph-frames";
import type { GpuWork } from "@/engine/foundation/rendering/gpu-work";
import type { Retire } from "./retirement";

const WORD_BYTES = 4;
// The state binding of a pass with no graph page (staged batches).
const BLANK_STATE_BYTES = 16;
const MATRIX_FLOATS = 16;
// The header scale's axes.
const AXES = 3;
// A step whose holder is no socket job.
const NO_JOB = -1;
// Two vertices a ribbon point.
const POINT_VERTICES = 2;
// The largest state page, and the plan store's first size, in words.
const STATE_PAGE_WORDS = 16 << 20;
const PLAN_START_WORDS = 1 << 16;
// Buffers grow to twice what they must hold.
const GROWTH = 2;
// An instance whose image found no room in the plan store: it steps and
// draws nothing, and the renderer keeps running (live 12-06: a store that
// only grew passed the 128 MiB binding limit and failed the renderer).
const NO_PLAN = -1;
// A plan no instance uses stays in the store, so the next instance of its
// image (the same skill cast again) names it without an upload. The store
// sheds idle plans once they hold more than this many words (4 MiB), or
// half the binding limit on a small device. Party hunt 12-08: shedding every
// released plan at once rewrote the whole store (~3 MB) about every 3 s,
// and with the next upload's regrowth those bursts stalled queue writes
// 100-330 ms while a pull's skills began.
const PLAN_IDLE_WORDS = 1 << 20;
const PLAN_IDLE_LIMIT_SHARE = 0.5;
// WebGPU buffer usage bits, the specification's values: these constants are
// read at import, where a page without WebGPU has no GPUBufferUsage.
const USAGE_COPY_SRC = 0x4;
const USAGE_COPY_DST = 0x8;
const USAGE_STORAGE = 0x80;
const STORAGE_COPY = USAGE_STORAGE | USAGE_COPY_DST;
// The plan store is a copy source too: it grows by a GPU copy (growPlans).
const PLAN_USAGE = STORAGE_COPY | USAGE_COPY_SRC;
const PLAN_LABEL = "particle-graph-plans";

/*
================
StatePage

One storage binding of instance states: its free ranges and top, and
this frame's steps and ribbon rows.
================
*/
type PlanEntry = {
	// The plan's word offset in the store.
	at: number;
	// Live instances of the image; 0 while the plan sits idle.
	users: number;
};

type StatePage = {
	buffer: GPUBuffer;
	readonly words: number;
	// Its instance ranges (Spans): taken at create, released at release.
	readonly spans: Spans;
	steps: Uint32Array<ArrayBuffer>;
	stepCount: number;
	stepBuffer: GPUBuffer | undefined;
	rows: Uint32Array<ArrayBuffer>;
	rowCount: number;
	rowWords: number;
	rowBuffer: GPUBuffer | undefined;
	// This frame's ribbon descriptors, appended after the rows at encode.
	descriptors: Uint32Array<ArrayBuffer>;
	descriptorWords: number;
	// This frame's steps on a socket job: step index, then job, in pairs,
	// and each pair's socket channel. Every characters pass (the world, the
	// portraits, the dolls) composes its jobs in its own channel, so a job
	// number means nothing without the channel that named it.
	jobs: number[];
	jobChannels: SocketChannel[];
};

/*
================
Instance
================
*/
type Instance = {
	readonly page: StatePage;
	readonly offset: number;
	readonly words: number;
	readonly image: ParticleGraphImage;
	// Its image's plan offset (NO_PLAN: none), fixed while the plan lives.
	readonly plan: number;
	// Its graph frame slot (particle-graph-frames.ts), fixed for its life.
	readonly frame: number;
	// This frame's step, as its index in its page's steps (-1: none).
	step: number;
};

/*
================
RibbonCopy

A ribbon draw's strips this frame: where they sit in the staging stream
and where they land.
================
*/
type RibbonCopy = { vertex: number; vertices: number; target: GPUBuffer; offset: number; };

/*
================
RecordSource

Where a graph row's records sit: its instance's state page (an index of
the executor's pages, which stay until dispose), the word its emitter's
records start at in it, and how many records the row reads: the
emitter's plan slots, at most the stream's slots a row.
================
*/
export type RecordSource = { page: number; word: number; records: number; };

/*
================
ParticleGraphPorts
================
*/
export type ParticleGraphPorts = {
	device: GPUDevice;
	retire: Retire;
	storageLimit: number;
	work?: GpuWork;
};

/*
================
PlanCopy

A plan store growth: the old store's first words, copied into the new one.
================
*/
type PlanCopy = { readonly source: GPUBuffer; readonly target: GPUBuffer; readonly words: number; };

/*
================
Spans

A grow-only span allocator over a store's words, as Unreal's GPUScene
keeps its instance data (FGrowOnlySpanAllocator): a range is taken from
the first free span that fits, else from the top, and never moves; a
freed range merges with its free neighbours. A range is released into
released and only becomes free at the next frame's start (settleSpans),
once the frame that last named it has submitted.
================
*/
type Spans = { readonly free: [number, number][]; top: number; readonly released: [number, number][]; };

/*
================
newSpans
================
*/
function newSpans(): Spans {
	return { free: [], top: 0, released: [] };
}

/*
================
takeSpan

words from the first free span that fits, else from the top while it
stays within limit; -1 when neither has room.
================
*/
function takeSpan( spans: Spans, words: number, limit: number ): number {
	const free = spans.free;
	for ( let i = 0; i < free.length; i++ ) {
		const range = free[i]!, start = range[0];
		if ( range[1] < words ) continue;
		range[0] += words;
		range[1] -= words;
		if ( !range[1] ) free.splice( i, 1 );
		return start;
	}
	if ( spans.top + words > limit ) return -1;
	spans.top += words;
	return spans.top - words;
}

/*
================
freeSpan

Returns a range to the free list, merged with the free spans before and
after it (FGrowOnlySpanAllocator::Free).
================
*/
function freeSpan( spans: Spans, start: number, words: number ) {
	const free = spans.free;
	let before = -1, after = -1;
	for ( let i = 0; i < free.length; i++ ) {
		if ( free[i]![0] === start + words ) after = i;
		if ( free[i]![0] + free[i]![1] === start ) before = i;
	}
	if ( before < 0 && after < 0 ) {
		free.push( [ start, words ] );
		return;
	}
	if ( before < 0 ) {
		free[after]![0] = start;
		free[after]![1] += words;
		return;
	}
	free[before]![1] += words + (after < 0 ? 0 : free[after]![1]);
	if ( after >= 0 ) free.splice( after, 1 );
}

/*
================
settleSpans

The ranges released before this frame become free.
================
*/
function settleSpans( spans: Spans ) {
	for ( const [start, words] of spans.released ) freeSpan( spans, start, words );
	spans.released.length = 0;
}

/*
================
grownWords

Room for words in a Uint32Array that already holds at least used.
================
*/
function grownWords( array: Uint32Array<ArrayBuffer>, words: number ): Uint32Array<ArrayBuffer> {
	if ( words <= array.length ) return array;
	const next = new Uint32Array( Math.max( words, array.length * GROWTH ) );
	next.set( array );
	return next;
}

/*
================
createParticleGraphs
================
*/
export function createParticleGraphs( ports: ParticleGraphPorts ) {
	const device = ports.device;
	const pageWords = Math.min( STATE_PAGE_WORDS, Math.floor( ports.storageLimit / WORD_BYTES ) );
	const pages: StatePage[] = [],
		instances = new Map<number, Instance>(),
		plans = new Map<ParticleGraphImage, PlanEntry>();
	// The plan store is one storage binding: it never outgrows the limit.
	const planLimitWords = Math.floor( ports.storageLimit / WORD_BYTES );
	const planIdleBudget = Math.min( PLAN_IDLE_WORDS, Math.floor( planLimitWords * PLAN_IDLE_LIMIT_SHARE ) );
	const copies: RibbonCopy[] = [];
	const frames = createGraphFrames( ports );
	let graphPipeline: GPUComputePipeline | undefined, ribbonPipeline: GPUComputePipeline | undefined;
	// The plan store's ranges, and its idle plans, oldest first: a plan no
	// instance uses stays where it lies until idle plans pass the budget.
	const planSpans = newSpans(), idlePlans = new Map<ParticleGraphImage, PlanEntry>();
	// Store growths waiting for the frame's encoder (growPlans).
	const planCopies: PlanCopy[] = [];
	// The plan store starts within the device's storage limit, as a page does;
	// planInUse and planIdle are the words of plans in use and idle.
	let nextId = 1, planCapacity = Math.min( PLAN_START_WORDS, pageWords ), planInUse = 0, planIdle = 0;
	let disposed = false, failure: string | null = null;
	let planBuffer = device.createBuffer( {
		label: PLAN_LABEL,
		size: planCapacity * WORD_BYTES,
		usage: PLAN_USAGE
	} );
	let staging: GPUBuffer | undefined, stagingVertices = 0, blankState: GPUBuffer | undefined;
	// Instance creation stages the image's initial state here and patches
	// the random cursor in; writeBuffer copies the words as it is called,
	// so one array, grown to the largest state seen, serves every creation
	// instead of a fresh slice of the template per instance (thousands of
	// identical state allocations in the 2026-12-07 heap window).
	let stateUpload = new Uint32Array( 0 );
	const table = particleRandomTable();
	const tableBuffer = device.createBuffer( {
		label: "particle-graph-random",
		size: table.byteLength,
		usage: STORAGE_COPY
	} );
	device.queue.writeBuffer( tableBuffer, 0, table );
	const floats = new DataView( new ArrayBuffer( WORD_BYTES ) );

	/*
	================
	bits
	================
	*/
	function bits( value: number ): number {
		floats.setFloat32( 0, value, true );
		return floats.getUint32( 0, true );
	}

	/*
	================
	pipeline
	================
	*/
	function pipeline( label: string, code: string ): Promise<GPUComputePipeline> {
		const module = device.createShaderModule( { label, code } );
		return device.createComputePipelineAsync( { label, layout: "auto", compute: { module, entryPoint: "main" } } );
	}

	const ready = Promise.all( [
		pipeline( "particle-graph", particleGraphShader ),
		pipeline( "particle-graph-ribbon", particleRibbonShader )
	] ).then( ( [graph, ribbon] ) => {
		if ( disposed ) return;
		graphPipeline = graph;
		ribbonPipeline = ribbon;
	} ).catch( error => {
		// A pipeline that will not build leaves the graphs unavailable
		// (available), as the presentation's own pipeline does: no graph
		// draws, and the renderer still starts.
		if ( !disposed ) failure = String( error );
	} );

	/*
	================
	growPlans

	A plan store of room for words: a larger buffer that the frame's encoder
	fills with the old one's first kept words (encodePlanCopies), as Unreal
	resizes a GPUScene buffer inside the frame's render graph, so no plan is
	uploaded again.
	================
	*/
	function growPlans( words: number, kept: number ) {
		const capacity = Math.min( Math.max( words, planCapacity * GROWTH ), planLimitWords );
		const next = device.createBuffer( { label: PLAN_LABEL, size: capacity * WORD_BYTES, usage: PLAN_USAGE } );
		planCopies.push( { source: planBuffer, target: next, words: kept } );
		planBuffer = next;
		planCapacity = capacity;
	}

	/*
	================
	planTarget

	The buffer a plan at word at is written to: queue writes land before the
	frame's copies run, so a range a pending copy carries is written to that
	copy's source, and the copy brings it into the new store.
	================
	*/
	function planTarget( at: number ): GPUBuffer {
		for ( const copy of planCopies ) {
			if ( at < copy.words ) return copy.source;
		}
		return planBuffer;
	}

	/*
	================
	encodePlanCopies

	This frame's store growths, oldest first; each old store is retired once
	its copy is recorded.
	================
	*/
	function encodePlanCopies( encoder: GPUCommandEncoder ) {
		for ( const copy of planCopies ) {
			if ( copy.words > 0 ) encoder.copyBufferToBuffer( copy.source, 0, copy.target, 0, copy.words * WORD_BYTES );
			ports.retire( copy.source );
		}
		planCopies.length = 0;
	}

	/*
	================
	planOffset

	The plan store's offset of image's plan: an idle plan is named again
	where it lies; a new one takes a span (growing the store when it lies
	past it) and uploads only its own words. NO_PLAN when the binding limit
	leaves no room; the idle plans are then let go, free at the next frame.
	================
	*/
	function planOffset( image: ParticleGraphImage ): number {
		const known = plans.get( image ), words = image.plan.length;
		if ( known ) {
			if ( known.users++ === 0 ) wakePlan( image );
			return known.at;
		}
		const top = planSpans.top, at = takeSpan( planSpans, words, planLimitWords );
		if ( at < 0 ) {
			shedIdlePlans( 0 );
			return NO_PLAN;
		}
		if ( at + words > planCapacity ) growPlans( at + words, top );
		plans.set( image, { at, users: 1 } );
		planInUse += words;
		device.queue.writeBuffer( planTarget( at ), at * WORD_BYTES, image.plan );
		return at;
	}

	/*
	================
	wakePlan

	An idle plan is in use again.
	================
	*/
	function wakePlan( image: ParticleGraphImage ) {
		idlePlans.delete( image );
		planIdle -= image.plan.length;
		planInUse += image.plan.length;
	}

	/*
	================
	releasePlan

	An instance of image left; once no instance uses its plan, the plan
	idles where it lies (the same skill cast again names it with no
	upload) until idle plans pass planIdleBudget. A model replanned
	(character-models.ts) brings a new image, so without shedding the store
	only grew.
	================
	*/
	function releasePlan( instance: Instance ) {
		const entry = plans.get( instance.image );
		if ( !entry || instance.plan === NO_PLAN ) return;
		if ( --entry.users > 0 ) return;
		const words = instance.image.plan.length;
		planInUse -= words;
		planIdle += words;
		idlePlans.set( instance.image, entry );
		if ( planIdle > planIdleBudget ) shedIdlePlans( planIdleBudget );
	}

	/*
	================
	shedIdlePlans

	Lets the oldest idle plans go until idle plans hold at most budget
	words. Their spans free at the next frame (settleSpans); no other plan
	moves and nothing is uploaded.
	================
	*/
	function shedIdlePlans( budget: number ) {
		for ( const [image, entry] of idlePlans ) {
			if ( planIdle <= budget ) return;
			idlePlans.delete( image );
			plans.delete( image );
			planIdle -= image.plan.length;
			planSpans.released.push( [ entry.at, image.plan.length ] );
		}
	}

	/*
	================
	newPage
	================
	*/
	function newPage(): StatePage {
		const usage = STORAGE_COPY | USAGE_COPY_SRC;
		const buffer = device.createBuffer( { label: "particle-graph-states", size: pageWords * WORD_BYTES, usage } );
		const page: StatePage = {
			buffer,
			words: pageWords,
			spans: newSpans(),
			steps: new Uint32Array( STEPS_HEADER ),
			stepCount: 0,
			stepBuffer: undefined,
			rows: new Uint32Array( RIBBON_HEADER ),
			rowCount: 0,
			rowWords: RIBBON_HEADER,
			rowBuffer: undefined,
			descriptors: new Uint32Array( RIBBON_HEADER ),
			descriptorWords: 0,
			jobs: [],
			jobChannels: []
		};
		pages.push( page );
		return page;
	}

	/*
	================
	take

	words of page from a free range that fits, or its top; -1 when full.
	================
	*/
	function take( page: StatePage, words: number ): number {
		return takeSpan( page.spans, words, page.words );
	}

	/*
	================
	place

	A page and offset for words of state.
	================
	*/
	function place( words: number ): [StatePage, number] {
		if ( words > pageWords ) throw Error( "Particle graph state exceeds a storage binding" );
		for ( const page of pages ) {
			const at = take( page, words );
			if ( at >= 0 ) return [ page, at ];
		}
		const page = newPage();
		return [ page, take( page, words ) ];
	}

	/*
	================
	writeStep

	step's words at index of its instance's page.
	================
	*/
	function writeStep( instance: Instance, index: number, step: ParticleGraphStep ) {
		const page = instance.page, at = STEPS_HEADER + index * STEP_WORDS, words = page.steps;
		words[at + STEP_PLAN] = instance.plan;
		words[at + STEP_STATE] = instance.offset;
		words[at + STEP_TARGET] = step.target | 0;
		words[at + STEP_START] = step.start | 0;
		words[at + STEP_STOP] = bits( Number.isFinite( step.stop ) ? step.stop : NEVER_STOPS );
		words[at + STEP_KEEP] = step.keepRoots ? 1 : 0;
		for ( let i = 0; i < AXES; i++ ) words[at + STEP_SCALE + i] = bits( step.scale[i]! );
		for ( let i = 0; i < MATRIX_FLOATS; i++ ) words[at + STEP_TRANSFORM + i] = bits( step.transform[i]! );
		words[at + STEP_FRAME] = instance.frame;
	}

	/*
	================
	queueStep

	The instance's step this frame; a second step the same frame extends
	the first: its ticks continue from where the first started, and the
	shifts add.
	================
	*/
	function queueStep( instance: Instance, step: ParticleGraphStep ) {
		const page = instance.page;
		if ( instance.step < 0 ) {
			instance.step = page.stepCount++;
			page.steps = grownWords( page.steps, STEPS_HEADER + page.stepCount * STEP_WORDS );
			const at = STEPS_HEADER + instance.step * STEP_WORDS;
			page.steps[at + STEP_FROM] = step.last | 0;
			page.steps[at + STEP_SHIFT_X] = bits( 0 );
			page.steps[at + STEP_SHIFT_Z] = bits( 0 );
		}
		const at = STEPS_HEADER + instance.step * STEP_WORDS, view = new Float32Array( page.steps.buffer );
		view[at + STEP_SHIFT_X] = view[at + STEP_SHIFT_X]! + step.shiftX;
		view[at + STEP_SHIFT_Z] = view[at + STEP_SHIFT_Z]! + step.shiftZ;
		writeStep( instance, instance.step, step );
		if ( step.job === NO_JOB || !step.channel ) return;
		page.jobs.push( instance.step, step.job );
		page.jobChannels.push( step.channel );
	}

	/*
	================
	copyHolders

	page's steps on a socket job take its world as the job's own channel
	composed it, over the CPU's transform (the queue's write of the steps
	lands before the frame's commands); a job the pass did not compose keeps
	the CPU's. One shared channel was wrong: the portrait's pass queued its
	steps after the world's, and the world's weapon glows took the portrait's
	job worlds, drawing far from the sword.
	================
	*/
	function copyHolders( encoder: GPUCommandEncoder, page: StatePage ) {
		const jobs = page.jobs;
		for ( let n = 0; n < jobs.length; n += 2 ) {
			const offset = (STEPS_HEADER + jobs[n]! * STEP_WORDS + STEP_TRANSFORM) * WORD_BYTES;
			page.jobChannels[n / 2]!.copyWorld?.( encoder, jobs[n + 1]!, page.stepBuffer!, offset );
		}
	}

	/*
	================
	upload

	words into buffer, grown (and retired) when they no longer fit.
	================
	*/
	function upload(
		buffer: GPUBuffer | undefined,
		words: Uint32Array<ArrayBuffer>,
		used: number,
		label: string
	): GPUBuffer {
		let target = buffer;
		if ( !target || target.size < used * WORD_BYTES ) {
			if ( target ) ports.retire( target );
			const size = Math.max( words.byteLength, used * WORD_BYTES );
			target = device.createBuffer( { label, size, usage: STORAGE_COPY } );
		}
		device.queue.writeBuffer( target, 0, words.buffer, 0, used * WORD_BYTES );
		return target;
	}

	/*
	================
	dispatch
	================
	*/
	function dispatch(
		pass: GPUComputePassEncoder,
		pipe: GPUComputePipeline,
		buffers: readonly GPUBuffer[],
		groups: number
	) {
		const binding = device.createBindGroup( {
			layout: pipe.getBindGroupLayout( 0 ),
			entries: buffers.map( ( buffer, index ) => ({ binding: index, resource: { buffer } }) )
		} );
		pass.setPipeline( pipe );
		pass.setBindGroup( 0, binding );
		pass.dispatchWorkgroups( groups );
	}

	/*
	================
	encodeSteps

	Every page's steps: their holders, then one dispatch a page, which
	writes the graph frames' follows after the frames' upload.
	================
	*/
	function encodeSteps( encoder: GPUCommandEncoder, timing: GpuTimingFrame | undefined ) {
		const busy = pages.filter( page => page.stepCount > 0 );
		const label = "particle-graph";
		for ( const page of busy ) {
			page.steps[0] = page.stepCount;
			page.stepBuffer = upload( page.stepBuffer, page.steps, STEPS_HEADER + page.stepCount * STEP_WORDS, label );
			copyHolders( encoder, page );
			page.jobs.length = 0;
			page.jobChannels.length = 0;
		}
		if ( !busy.length ) return;
		const pass = encoder.beginComputePass( { label, timestampWrites: timing?.pass( label ) } );
		const framesBuffer = frames.buffer();
		for ( const page of busy ) {
			// One workgroup a step (particle-graph-shader.ts).
			const buffers = [ planBuffer, page.buffer, page.stepBuffer!, tableBuffer, framesBuffer ];
			dispatch( pass, graphPipeline!, buffers, page.stepCount );
			page.stepCount = 0;
		}
		pass.end();
		for ( const instance of instances.values() ) instance.step = -1;
	}

	/*
	================
	stagingFor

	The ribbon staging stream, holding at least vertices.
	================
	*/
	function stagingFor( vertices: number ): GPUBuffer {
		if ( staging && stagingVertices >= vertices ) return staging;
		if ( staging ) ports.retire( staging );
		stagingVertices = Math.max( vertices, stagingVertices * GROWTH );
		staging = device.createBuffer( {
			label: "particle-graph-ribbons",
			size: stagingVertices * RIBBON_VERTEX_FLOATS * WORD_BYTES,
			usage: USAGE_STORAGE | USAGE_COPY_SRC
		} );
		return staging;
	}

	/*
	================
	encodeRibbons

	Every page's ribbon rows into the staging stream, then each draw's
	strips copied into its vertices.
	================
	*/
	function encodeRibbons( encoder: GPUCommandEncoder, timing: GpuTimingFrame | undefined ) {
		if ( !copies.length ) return;
		const total = copies.reduce( ( sum, copy ) => Math.max( sum, copy.vertex + copy.vertices ), 0 );
		const output = stagingFor( total ), label = "particle-graph-ribbon";
		const pass = encoder.beginComputePass( { label, timestampWrites: timing?.pass( label ) } );
		for ( const page of pages ) {
			if ( !page.rowCount ) continue;
			const words = page.rowWords + page.descriptorWords;
			page.rows = grownWords( page.rows, words );
			page.rows.set( page.descriptors.subarray( 0, page.descriptorWords ), page.rowWords );
			page.rows[0] = page.rowCount;
			page.rows[RIBBON_DESCRIPTORS] = page.rowWords;
			page.rowBuffer = upload( page.rowBuffer, page.rows, words, label );
			// One workgroup a row (particle-ribbon-shader.ts).
			const buffers = [ planBuffer, page.buffer, page.rowBuffer, output, frames.buffer() ];
			dispatch( pass, ribbonPipeline!, buffers, page.rowCount );
			page.rowCount = 0;
			page.rowWords = RIBBON_HEADER;
			page.descriptorWords = 0;
		}
		pass.end();
		const bytes = RIBBON_VERTEX_FLOATS * WORD_BYTES;
		for ( const copy of copies ) {
			encoder.copyBufferToBuffer( output, copy.vertex * bytes, copy.target, copy.offset, copy.vertices * bytes );
		}
		copies.length = 0;
	}

	/*
	================
	descriptorAt

	request's ribbon descriptor (particle-ribbon-shader.ts RD_*) appended
	to page's descriptors, which follow its rows at encode; its word offset
	from the descriptor area's start.
	================
	*/
	function descriptorAt( page: StatePage, request: GraphRibbonRequest ): number {
		const at = page.descriptorWords, ribbon = request.ribbon, widths = ribbon.widths.length;
		const words = RD_TABLES + widths + ribbon.colors.length;
		page.descriptors = grownWords( page.descriptors, at + words );
		const rows = page.descriptors;
		rows[at + RD_LIFETIME] = bits( ribbon.lifetime );
		rows[at + RD_LOOP] = ribbon.loop ? 1 : 0;
		rows[at + RD_WIDTHS] = widths;
		rows[at + RD_WIDTH_FPS] = bits( ribbon.fps );
		rows[at + RD_COLORS] = ribbon.colors.length / 4;
		rows[at + RD_COLOR_FPS] = bits( ribbon.colorFps );
		for ( let i = 0; i < widths; i++ ) rows[at + RD_TABLES + i] = bits( ribbon.widths[i]! );
		for ( let i = 0; i < ribbon.colors.length; i++ ) rows[at + RD_TABLES + widths + i] = bits( ribbon.colors[i]! );
		page.descriptorWords += words;
		return at;
	}

	/*
	================
	emptyRow

	A row whose instance is gone: its run is padded with collapsed points.
	================
	*/
	function emptyRow( request: GraphRibbonRequest, vertex: number ) {
		const page = pages[0] ?? newPage(), at = page.rowWords;
		page.rows = grownWords( page.rows, at + RIBBON_ROW_WORDS );
		page.rows.fill( 0, at, at + RIBBON_ROW_WORDS );
		page.rows[at + RR_EMITTER] = EMPTY_RIBBON_ROW;
		page.rows[at + RR_VERTEX] = vertex;
		page.rows[at + RR_POINTS] = request.points;
		page.rowWords += RIBBON_ROW_WORDS;
		page.rowCount++;
	}

	/*
	================
	ribbonRow

	Row r of request as a request row of its instance's page, its strips at
	the staging stream's vertex.
	================
	*/
	function ribbonRow( request: GraphRibbonRequest, r: number, vertex: number, descriptors: Map<StatePage, number> ) {
		const instance = instances.get( request.instances[r]! );
		if ( !instance || instance.plan === NO_PLAN ) {
			emptyRow( request, vertex );
			return;
		}
		const page = instance.page;
		let descriptor = descriptors.get( page );
		if ( descriptor === undefined ) descriptors.set( page, descriptor = descriptorAt( page, request ) );
		const at = page.rowWords;
		page.rows = grownWords( page.rows, at + RIBBON_ROW_WORDS );
		page.rowWords += RIBBON_ROW_WORDS;
		page.rowCount++;
		const words = page.rows;
		words[at + RR_PLAN] = instance.plan;
		words[at + RR_STATE] = instance.offset;
		words[at + RR_EMITTER] = request.emitter;
		words[at + RR_VERTEX] = vertex;
		words[at + RR_POINTS] = request.points;
		words[at + RR_SPLINE] = request.spline ? 1 : 0;
		words[at + RR_DESCRIPTOR] = descriptor;
		words[at + RR_FRACTION] = bits( request.fractions[r]! );
		words[at + RR_TIME] = bits( request.times[r]! );
		words[at + RR_OPACITY] = bits( request.opacities[r]! );
		words[at + RR_FRAME] = instance.frame;
		for ( let i = 0; i < MATRIX_FLOATS; i++ ) words[at + RR_VIEW + i] = bits( request.view[i]! );
	}

	return {
		ready,
		/*
		================
		available

		Whether both passes are built.
		================
		*/
		available: (): boolean => !!graphPipeline && !!ribbonPipeline,
		/*
		================
		create

		A new instance of image's graph, its random cursor at cursor; its id.
		================
		*/
		create( image: ParticleGraphImage, cursor: number ): number {
			const words = image.state.length, [page, offset] = place( words ), id = nextId++;
			if ( stateUpload.length < words ) stateUpload = new Uint32Array( words );
			stateUpload.set( image.state );
			stateUpload[ST_INDEX] = cursor;
			device.queue.writeBuffer( page.buffer, offset * WORD_BYTES, stateUpload.subarray( 0, words ) );
			frames.claim( id );
			const frame = frames.slot( id );
			instances.set( id, { page, offset, words, image, plan: planOffset( image ), frame, step: -1 } );
			return id;
		},
		/*
		================
		step
		================
		*/
		step( id: number, step: ParticleGraphStep ) {
			const instance = instances.get( id );
			if ( instance && instance.plan !== NO_PLAN ) queueStep( instance, step );
		},
		/*
		================
		release

		An instance leaves. A step queued for it this frame still runs on its
		range and the presentation pass may still read its records, so the
		range returns to the free list only once the frame has submitted
		(beginFrame). Its graph frame's generation clears now: a row still
		naming it draws nothing.
		================
		*/
		release( id: number ) {
			const instance = instances.get( id );
			if ( !instance ) return;
			instances.delete( id );
			releasePlan( instance );
			instance.page.spans.released.push( [ instance.offset, instance.words ] );
			frames.release( id );
		},
		/*
		================
		publish / view / slot / generation

		The graph frames (particle-graph-frames.ts): an instance's frame,
		the frame's view axes, an instance's slot and its generation.
		================
		*/
		publish: frames.publish,
		view: frames.view,
		claimView: frames.claimView,
		releaseView: frames.releaseView,
		slot: frames.slot,
		generation: frames.generation,
		framesBuffer: frames.buffer,
		/*
		================
		ribbon

		A graph ribbon draw's rows this frame, its strips copied to target
		at offset (bytes) after the ribbon pass.
		================
		*/
		ribbon( request: GraphRibbonRequest, target: GPUBuffer, offset: number ) {
			const vertex = copies.reduce( ( sum, copy ) => Math.max( sum, copy.vertex + copy.vertices ), 0 );
			const rowVertices = request.points * POINT_VERTICES, descriptors = new Map<StatePage, number>();
			for ( let r = 0; r < request.rows; r++ ) ribbonRow( request, r, vertex + r * rowVertices, descriptors );
			copies.push( { vertex, vertices: request.rows * rowVertices, target, offset } );
		},
		/*
		================
		recordSource

		Where graph row records of instance id's emitter sit, at most slots
		of them a row (RecordSource); undefined when the instance is gone.
		Fixed for the instance's life: a row writes it when it changes owner.
		================
		*/
		recordSource( id: number, emitter: number, slots: number ): RecordSource | undefined {
			const instance = instances.get( id );
			if ( !instance ) return undefined;
			const image = instance.image, planSlots = image.plan[PLAN_HEADER + emitter * EMITTER_WORDS + E_SLOTS]!;
			return {
				page: pages.indexOf( instance.page ),
				word: instance.offset + graphRecordStart( image, emitter ),
				records: Math.min( slots, planSlots )
			};
		},
		/*
		================
		stateBuffer

		State page index's buffer, which the presentation pass binds
		read-only; a blank one for a page that does not exist.
		================
		*/
		stateBuffer( page: number ): GPUBuffer {
			const held = pages[page]?.buffer;
			if ( held ) return held;
			blankState ??= device.createBuffer( {
				label: "particle-graph-states-none",
				size: BLANK_STATE_BYTES,
				usage: USAGE_STORAGE
			} );
			return blankState;
		},
		/*
		================
		beginFrame

		The previous frame has submitted: the state and plan ranges released
		before it become free (settleSpans).
		================
		*/
		beginFrame() {
			for ( const page of pages ) settleSpans( page.spans );
			settleSpans( planSpans );
		},
		/*
		================
		encode

		This frame's plan store growths are copied, its graph frames go up,
		then its steps, then its ribbons
		(which read the stepped state).
		================
		*/
		encode( encoder: GPUCommandEncoder, timing?: GpuTimingFrame ) {
			encodePlanCopies( encoder );
			ports.work?.noteUpload( frames.upload() );
			if ( graphPipeline && ribbonPipeline ) {
				encodeSteps( encoder, timing );
				encodeRibbons( encoder, timing );
			}
		},
		stats: () => ({ instances: instances.size, pages: pages.length, planWords: planInUse, failure }),
		/*
		================
		dispose
		================
		*/
		dispose() {
			disposed = true;
			for ( const page of pages ) {
				page.buffer.destroy();
				page.stepBuffer?.destroy();
				page.rowBuffer?.destroy();
			}
			pages.length = 0;
			instances.clear();
			for ( const copy of planCopies ) copy.source.destroy();
			planCopies.length = 0;
			planBuffer.destroy();
			tableBuffer.destroy();
			frames.dispose();
			staging?.destroy();
			blankState?.destroy();
		}
	};
}

export type ParticleGraphDevice = ReturnType<typeof createParticleGraphs>;
