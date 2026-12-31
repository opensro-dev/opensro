/*
===========================================================================

particle-graphs.ts - the GPU particle graph executor

Owns every particle graph instance on the device and the frame order of
the two passes that read them, ahead of the particle presentation:

- the plan store (particle-graph-plans.ts): each model's plan image, once;
- the state pages (particle-graph-pages.ts): each instance's state range;
- the step pass (particle-graph-steps.ts): one invocation per instance the
  CPU stepped this frame;
- the ribbon pass (particle-graph-ribbons.ts): one invocation per ribbon
  row, its strips copied into each ribbon draw's vertices;
- the graph frames (particle-graph-frames.ts): each instance's holder.

The CPU publishes lifecycle only: an instance's creation (its model's plan
image and random cursor), a step a frame and its release. The particle
presentation pass reads an instance's records where its steps write them,
read-only: a retained batch binds the page (particle-batches.ts), and each
row names its records there by word offset (recordSource), written when
the row changes owner.

===========================================================================
*/
import {
	E_SLOTS,
	EMITTER_WORDS,
	graphRecordStart,
	type ParticleGraphImage,
	PLAN_HEADER
} from "@/engine/foundation/animation/particle-graph-image";
import { particleRandomTable } from "@/engine/foundation/animation/particle-program";
import type { ParticleGraphFacts } from "@/engine/foundation/rendering/gpu-facts";
import type { GpuWork } from "@/engine/foundation/rendering/gpu-work";
import type { GpuTimingFrame, GraphRibbonRequest, ParticleGraphStep } from "../internal/gpu-contract";
import type { Retire } from "./retirement";
import { particleGraphShader } from "./particle-graph-shader";
import { particleRibbonShader } from "./particle-ribbon-shader";
import { createGraphFrames } from "./particle-graph-frames";
import { computePipeline, STORAGE_COPY } from "./particle-graph-gpu";
import { createGraphPlans, NO_PLAN } from "./particle-graph-plans";
import { createStatePages, type Instance, NO_STEP, NOT_STEPPED } from "./particle-graph-pages";
import { createGraphSteps } from "./particle-graph-steps";
import { createGraphRibbons } from "./particle-graph-ribbons";

const GRAPH_PIPELINE_LABEL = "particle-graph";
const RIBBON_PIPELINE_LABEL = "particle-graph-ribbon";
const TABLE_LABEL = "particle-graph-random";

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
createParticleGraphs
================
*/
export function createParticleGraphs( ports: ParticleGraphPorts ) {
	const { device, storageLimit } = ports;
	const instances = new Map<number, Instance>();
	const frames = createGraphFrames( ports );
	const plans = createGraphPlans( device, ports.retire, storageLimit );
	const pages = createStatePages( device, storageLimit );
	const steps = createGraphSteps( device, ports.retire );
	const ribbons = createGraphRibbons( { device, retire: ports.retire, pages, instances } );
	const table = particleRandomTable();
	const tableBuffer = device.createBuffer( { label: TABLE_LABEL, size: table.byteLength, usage: STORAGE_COPY } );
	device.queue.writeBuffer( tableBuffer, 0, table );
	let graphPipeline: GPUComputePipeline | undefined, ribbonPipeline: GPUComputePipeline | undefined;
	let nextId = 1, disposed = false, failure: string | null = null;
	const buildStart = performance.now();
	let builtAt: number | null = null, early = 0;

	const ready = Promise.all( [
		computePipeline( device, GRAPH_PIPELINE_LABEL, particleGraphShader ),
		computePipeline( device, RIBBON_PIPELINE_LABEL, particleRibbonShader )
	] ).then( ( [graph, ribbon] ) => {
		if ( disposed ) return;
		graphPipeline = graph;
		ribbonPipeline = ribbon;
	} ).catch( error => {
		// A pipeline that will not build leaves the graphs unavailable
		// (available), as the presentation's own pipeline does: no graph
		// draws, and the renderer still starts.
		if ( !disposed ) failure = String( error );
	} ).finally( () => {
		builtAt = performance.now();
	} );

	/*
	================
	heldGraphs

	The instances behind their clock, which draw nothing (MAX_STEP_TICKS).
	================
	*/
	function heldGraphs(): number {
		let held = 0;
		for ( const instance of instances.values() ) if ( instance.held ) held++;
		return held;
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
		failed: () => failure !== null,
		/*
		================
		noteEarly

		A graph effect began while the passes still build. Once the build has
		ended, well or not, nothing more is early.
		================
		*/
		noteEarly() {
			if ( builtAt === null ) early++;
		},
		/*
		================
		facts

		The build and the work as a bug report carries them (gpu-facts.ts).
		================
		*/
		facts: (): ParticleGraphFacts => ({
			graphsReady: !!graphPipeline && !!ribbonPipeline,
			graphsBuildMs: Math.round( (builtAt ?? performance.now()) - buildStart ),
			graphsEarly: early,
			graphsAlive: instances.size,
			graphsHeld: heldGraphs(),
			graphsTicks: steps.ticks()
		}),
		/*
		================
		create

		A new instance of image's graph, its random cursor at cursor; its id.
		An image whose plan found no room steps and draws nothing (NO_PLAN).
		================
		*/
		create( image: ParticleGraphImage, cursor: number ): number {
			const [page, offset] = pages.allocate( image, cursor ), id = nextId++;
			frames.claim( id );
			instances.set( id, {
				page,
				offset,
				words: image.state.length,
				image,
				plan: plans.acquire( image ),
				frame: frames.slot( id ),
				step: NO_STEP,
				done: NOT_STEPPED,
				held: false
			} );
			return id;
		},
		/*
		================
		step
		================
		*/
		step( id: number, step: ParticleGraphStep ) {
			const instance = instances.get( id );
			if ( !instance || instance.plan === NO_PLAN ) return;
			steps.queue( instance, step );
			// A graph catching up draws nothing (particle-graph-steps.ts MAX_STEP_TICKS).
			frames.hold( id, instance.held );
		},
		/*
		================
		release

		An instance leaves: its plan and range are let go (free once the
		frame has submitted), and its graph frame's generation clears now, so
		a row still naming it draws nothing.
		================
		*/
		release( id: number ) {
			const instance = instances.get( id );
			if ( !instance ) return;
			instances.delete( id );
			if ( instance.plan !== NO_PLAN ) plans.release( instance.image );
			pages.release( instance );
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
		ribbon: ribbons.ribbon,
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
				page: pages.index( instance.page ),
				word: instance.offset + graphRecordStart( image, emitter ),
				records: Math.min( slots, planSlots )
			};
		},
		stateBuffer: pages.stateBuffer,
		/*
		================
		beginFrame

		The previous frame has submitted: the state and plan ranges released
		before it become free.
		================
		*/
		beginFrame() {
			pages.settle();
			plans.settle();
		},
		/*
		================
		encode

		This frame's plan store growths are copied, its graph frames go up,
		then its steps, then its ribbons (which read the stepped state).
		================
		*/
		encode( encoder: GPUCommandEncoder, timing?: GpuTimingFrame ) {
			plans.encodeCopies( encoder );
			ports.work?.noteUpload( frames.upload() );
			if ( !graphPipeline || !ribbonPipeline ) return;
			const planBuffer = plans.buffer(), framesBuffer = frames.buffer();
			steps.encode( encoder, timing, {
				pages: pages.pages,
				plans: planBuffer,
				table: tableBuffer,
				frames: framesBuffer,
				pipeline: graphPipeline
			} );
			ribbons.encode( encoder, timing, { plans: planBuffer, frames: framesBuffer, pipeline: ribbonPipeline } );
		},
		stats: () => ({ instances: instances.size, pages: pages.pages.length, planWords: plans.inUse(), failure }),
		/*
		================
		dispose
		================
		*/
		dispose() {
			disposed = true;
			pages.dispose();
			instances.clear();
			plans.dispose();
			tableBuffer.destroy();
			frames.dispose();
			ribbons.dispose();
		}
	};
}

export type ParticleGraphDevice = ReturnType<typeof createParticleGraphs>;
