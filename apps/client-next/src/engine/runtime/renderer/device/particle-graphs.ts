/*
===========================================================================

particle-graphs.ts - the GPU particle graph executor: plans, instances,
steps and ribbons

Owns every particle graph instance's state on the device and the two
passes that read it each frame, ahead of the particle presentation:

- graph steps (particle-graph-shader.ts): one invocation per instance the
  CPU stepped this frame, ticking it to its target at 20 Hz and writing
  its records and ribbon tick frames into its state;
- graph ribbons (particle-ribbon-shader.ts): one invocation per ribbon
  row, writing its strips into a staging stream that is copied into each
  ribbon draw's vertices.

The CPU publishes lifecycle only: an instance's creation (its model's plan
image and random cursor), a step a frame (the clock, the holder transform
and a region shift) and its release. A model's plan image is uploaded once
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
import { HOLDER_FOLLOW } from "@/engine/foundation/animation/particle-holder-link";
import { particleRandomTable } from "@/engine/foundation/animation/particle-program";
import type { GpuTimingFrame, GraphRibbonRequest, ParticleGraphStep } from "../internal/gpu-contract";
import {
	NEVER_STOPS,
	particleGraphShader,
	STEP_FROM,
	STEP_KEEP,
	STEP_PLAN,
	STEP_SHIFT_X,
	STEP_SHIFT_Z,
	STEP_START,
	STEP_STATE,
	STEP_STOP,
	STEP_TARGET,
	STEP_TRANSFORM,
	STEP_UNIT,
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
	RR_FOLLOW,
	RR_FRACTION,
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
// Two vertices a ribbon point.
const POINT_VERTICES = 2;
// The largest state page, and the plan store's first size, in words.
const STATE_PAGE_WORDS = 16 << 20;
const PLAN_START_WORDS = 1 << 16;
// Buffers grow to twice what they must hold.
const GROWTH = 2;
const STORAGE_COPY = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;

/*
================
StatePage

One storage binding of instance states: its free ranges and top, and
this frame's steps and ribbon rows.
================
*/
type StatePage = {
	buffer: GPUBuffer;
	readonly words: number;
	readonly free: [number, number][];
	top: number;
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
	// Ranges released this frame: free only once its dispatches are recorded.
	readonly released: [number, number][];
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
	readonly plan: number;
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
		plans = new Map<ParticleGraphImage, number>();
	const copies: RibbonCopy[] = [];
	const frames = createGraphFrames( ports );
	let graphPipeline: GPUComputePipeline | undefined, ribbonPipeline: GPUComputePipeline | undefined;
	let nextId = 1, planWords = new Uint32Array( PLAN_START_WORDS ), planUsed = 0, disposed = false;
	let planBuffer = device.createBuffer( {
		label: "particle-graph-plans",
		size: planWords.byteLength,
		usage: STORAGE_COPY
	} );
	let staging: GPUBuffer | undefined, stagingVertices = 0, blankState: GPUBuffer | undefined;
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
	} );

	/*
	================
	planOffset

	The plan store's offset of image's plan, uploaded at its first use.
	================
	*/
	function planOffset( image: ParticleGraphImage ): number {
		const known = plans.get( image );
		if ( known !== undefined ) return known;
		const at = planUsed, words = image.plan.length;
		planUsed += words;
		plans.set( image, at );
		if ( planUsed <= planWords.length ) {
			planWords.set( image.plan, at );
			device.queue.writeBuffer( planBuffer, at * WORD_BYTES, image.plan );
			return at;
		}
		planWords = grownWords( planWords, planUsed );
		planWords.set( image.plan, at );
		ports.retire( planBuffer );
		planBuffer = device.createBuffer( {
			label: "particle-graph-plans",
			size: planWords.byteLength,
			usage: STORAGE_COPY
		} );
		device.queue.writeBuffer( planBuffer, 0, planWords );
		return at;
	}

	/*
	================
	newPage
	================
	*/
	function newPage(): StatePage {
		const usage = STORAGE_COPY | GPUBufferUsage.COPY_SRC;
		const buffer = device.createBuffer( { label: "particle-graph-states", size: pageWords * WORD_BYTES, usage } );
		const page: StatePage = {
			buffer,
			words: pageWords,
			free: [],
			top: 0,
			steps: new Uint32Array( STEPS_HEADER ),
			stepCount: 0,
			stepBuffer: undefined,
			rows: new Uint32Array( RIBBON_HEADER ),
			rowCount: 0,
			rowWords: RIBBON_HEADER,
			rowBuffer: undefined,
			descriptors: new Uint32Array( RIBBON_HEADER ),
			descriptorWords: 0,
			released: []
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
		const index = page.free.findIndex( range => range[1] >= words );
		if ( index >= 0 ) {
			const range = page.free[index]!, start = range[0];
			range[0] += words;
			range[1] -= words;
			if ( !range[1] ) page.free.splice( index, 1 );
			return start;
		}
		if ( page.top + words > page.words ) return -1;
		page.top += words;
		return page.top - words;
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
		words[at + STEP_UNIT] = bits( step.unit );
		for ( let i = 0; i < MATRIX_FLOATS; i++ ) words[at + STEP_TRANSFORM + i] = bits( step.transform[i]! );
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

	Every page's steps: one dispatch a page.
	================
	*/
	function encodeSteps( encoder: GPUCommandEncoder, timing: GpuTimingFrame | undefined ) {
		const busy = pages.filter( page => page.stepCount > 0 );
		if ( !busy.length ) return;
		const label = "particle-graph";
		const pass = encoder.beginComputePass( { label, timestampWrites: timing?.pass( label ) } );
		for ( const page of busy ) {
			page.steps[0] = page.stepCount;
			page.stepBuffer = upload( page.stepBuffer, page.steps, STEPS_HEADER + page.stepCount * STEP_WORDS, label );
			// One workgroup a step (particle-graph-shader.ts).
			dispatch( pass, graphPipeline!, [ planBuffer, page.buffer, page.stepBuffer, tableBuffer ], page.stepCount );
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
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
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
			dispatch( pass, ribbonPipeline!, [ planBuffer, page.buffer, page.rowBuffer, output ], page.rowCount );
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
		if ( !instance ) {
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
		for ( let i = 0; i < HOLDER_FOLLOW; i++ ) {
			words[at + RR_FOLLOW + i] = bits( request.follows[r * HOLDER_FOLLOW + i]! );
		}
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
			const state = image.state.slice();
			state[ST_INDEX] = cursor;
			device.queue.writeBuffer( page.buffer, offset * WORD_BYTES, state );
			instances.set( id, { page, offset, words, image, plan: planOffset( image ), step: -1 } );
			frames.claim( id );
			return id;
		},
		/*
		================
		step
		================
		*/
		step( id: number, step: ParticleGraphStep ) {
			const instance = instances.get( id );
			if ( instance ) queueStep( instance, step );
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
			instance.page.released.push( [ instance.offset, instance.words ] );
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
				usage: GPUBufferUsage.STORAGE
			} );
			return blankState;
		},
		/*
		================
		beginFrame

		The previous frame has submitted: the ranges released before it
		become free.
		================
		*/
		beginFrame() {
			for ( const page of pages ) page.free.push( ...page.released.splice( 0 ) );
		},
		/*
		================
		encode

		This frame's graph frames go up, then its steps, then its ribbons
		(which read the stepped state).
		================
		*/
		encode( encoder: GPUCommandEncoder, timing?: GpuTimingFrame ) {
			ports.work?.noteUpload( frames.upload() );
			if ( graphPipeline && ribbonPipeline ) {
				encodeSteps( encoder, timing );
				encodeRibbons( encoder, timing );
			}
		},
		stats: () => ({ instances: instances.size, pages: pages.length, planWords: planUsed }),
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
			planBuffer.destroy();
			tableBuffer.destroy();
			frames.dispose();
			staging?.destroy();
			blankState?.destroy();
		}
	};
}

export type ParticleGraphDevice = ReturnType<typeof createParticleGraphs>;
