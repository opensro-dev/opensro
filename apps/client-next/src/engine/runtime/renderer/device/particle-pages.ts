/*
===========================================================================

particle-pages.ts - the particle pass's input pages and random table

A frame can encode twice around deferred visibility. Each encode owns a
different input page, so queue writes cannot overwrite an earlier pass's
inputs before submission: a page is reused only from the next frame on
(beginFrame), after the preceding frame has submitted. A page grows by
retiring its buffers through the device's ordinary frame lifetime owner.

The shared random table the GPU ticks draw from (binding 5) is written
once per table the streams name.

===========================================================================
*/
import { PARTICLE_RECORD } from "@/engine/foundation/animation/particle-records";
import { particleCapacity } from "./particle-materials";
import { type Output, type Page, RANDOM_TABLE_FLOATS, RECORD_BYTES, WORD_BYTES } from "./particle-layout";
import type { Retire } from "./retirement";
// WebGPU buffer usage bits, the specification's values: these constants are
// read at import, where a page without WebGPU has no GPUBufferUsage.
const USAGE_COPY_SRC = 0x4;
const USAGE_COPY_DST = 0x8;
const USAGE_STORAGE = 0x80;

// A page's staging buffers: written, bound as storage, copied from.
const PAGE_USAGE = USAGE_STORAGE | USAGE_COPY_DST | USAGE_COPY_SRC;
// Binding order (particle-shader.ts): resident records, frame, material
// tables, instances, palettes, random table, graph frames.
const BINDING_FRAME = 1;

// The state page a staged pass binds: none (its streams have no graph).
const NO_STATE_PAGE = -1;

/*
================
PagePorts
================
*/
export type PagePorts = {
	device: GPUDevice;
	retire: Retire;
	storageLimit: number;
	pipeline: () => GPUComputePipeline;
	// The graph frames' current buffer (particle-graph-frames.ts).
	graphFrames: () => GPUBuffer;
	// A graph state page's buffer (particle-graphs.ts stateBuffer); a page
	// that does not exist gives a blank one, as a staged pass binds.
	graphStates: ( page: number ) => GPUBuffer;
};

/*
================
createParticlePages
================
*/
export function createParticlePages( ports: PagePorts ) {
	const device = ports.device, pages: Page[] = [];
	let pageIndex = 0, randomSource: Float32Array | undefined;
	const randomTable = device.createBuffer( {
		label: "particle-random-table",
		size: RANDOM_TABLE_FLOATS * WORD_BYTES,
		usage: USAGE_STORAGE | USAGE_COPY_DST
	} );

	/*
	================
	capacity
	================
	*/
	function capacity( bytes: number ): number {
		return particleCapacity( bytes, ports.storageLimit );
	}

	/*
	================
	bind
	================
	*/
	function bind( frame: GPUBuffer, output: Output, tables: GPUBuffer, statePage = NO_STATE_PAGE ): GPUBindGroup {
		const graphFrames = ports.graphFrames(), states = ports.graphStates( statePage );
		const order = [
			output.records,
			frame,
			tables,
			output.instances,
			output.bones,
			randomTable,
			graphFrames,
			states
		];
		return device.createBindGroup( {
			layout: ports.pipeline().getBindGroupLayout( 0 ),
			entries: order.map( ( buffer, binding ) => ({ binding, resource: { buffer } }) )
		} );
	}

	/*
	================
	reuse

	A held page large enough for the pass, rebound when its output,
	material store or graph frames moved.
	================
	*/
	function reuse( page: Page, output: Output, tables: GPUBuffer ): Page {
		const graphFrames = ports.graphFrames();
		if ( page.output === output && page.materials === tables && page.graphFrames === graphFrames ) return page;
		page.binding = bind( page.buffers[BINDING_FRAME]!, output, tables );
		page.output = output;
		page.materials = tables;
		page.graphFrames = graphFrames;
		return page;
	}

	/*
	================
	create

	A new page; nothing is left behind when a buffer fails.
	================
	*/
	function create( count: number, frameFloats: number, output: Output, tables: GPUBuffer ): Page {
		const records = new Float32Array( capacity( count * RECORD_BYTES ) / WORD_BYTES );
		const frame = new Float32Array( capacity( frameFloats * WORD_BYTES ) / WORD_BYTES );
		const buffers: GPUBuffer[] = [];
		try {
			for ( const size of [ records.byteLength, frame.byteLength ] ) {
				buffers.push( device.createBuffer( { label: "particle-batch", size, usage: PAGE_USAGE } ) );
			}
			const binding = bind( buffers[BINDING_FRAME]!, output, tables );
			const words = new Uint32Array( frame.buffer );
			const slots = records.length / PARTICLE_RECORD;
			const graphFrames = ports.graphFrames();
			return { records, frame, words, buffers, binding, output, materials: tables, graphFrames, count: slots };
		} catch ( error ) {
			for ( const buffer of buffers ) buffer.destroy();
			throw error;
		}
	}

	return {
		/*
		================
		next

		The frame's next page, for count dirty slots and frameFloats of frame
		words. This ordinal has not been encoded in the current frame.
		================
		*/
		next( count: number, frameFloats: number, output: Output, tables: GPUBuffer ): Page {
			const index = pageIndex++, previous = pages[index];
			if ( previous && previous.count >= count && previous.frame.length >= frameFloats ) {
				return reuse( previous, output, tables );
			}
			const page = create( count, frameFloats, output, tables );
			pages[index] = page;
			for ( const buffer of previous?.buffers ?? [] ) ports.retire( buffer );
			return page;
		},
		/*
		================
		bind

		A pass's binding over another frame buffer and a graph state page (a
		retained batch's).
		================
		*/
		bind,
		/*
		================
		random

		The streams' shared random table, written when it changed.
		================
		*/
		random( table: Float32Array ) {
			if ( table === randomSource ) return;
			if ( table.length !== RANDOM_TABLE_FLOATS ) throw Error( "Particle random table has the wrong length" );
			device.queue.writeBuffer( randomTable, 0, table.buffer, table.byteOffset, table.byteLength );
			randomSource = table;
		},
		/*
		================
		beginFrame
		================
		*/
		beginFrame() {
			pageIndex = 0;
		},
		bytes: () => pages.reduce( ( sum, page ) => sum + page.frame.byteLength, 0 ),
		/*
		================
		dispose
		================
		*/
		dispose() {
			for ( const page of pages ) for ( const buffer of page.buffers ) buffer.destroy();
			pages.length = 0;
			randomTable.destroy();
		}
	};
}

export type ParticlePages = ReturnType<typeof createParticlePages>;
