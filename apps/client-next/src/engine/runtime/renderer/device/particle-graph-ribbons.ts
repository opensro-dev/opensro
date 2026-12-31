/*
===========================================================================

particle-graph-ribbons.ts - the particle graph ribbon pass

One invocation per ribbon row (particle-ribbon-shader.ts), writing its
strips from its instance's stepped state into a staging stream; each
ribbon draw's strips are then copied from the stream into its vertices.
A draw's rows are written into its instances' state pages, each page's
rows with the draw's ribbon descriptor, so each page is one dispatch. A
row whose instance is gone is padded with collapsed points.

===========================================================================
*/
import type { GpuTimingFrame, GraphRibbonRequest } from "../internal/gpu-contract";
import type { Retire } from "./retirement";
import {
	EMPTY_RIBBON_ROW,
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
import {
	dispatchGroups,
	floatBits,
	GROWTH,
	grownWords,
	keptBinding,
	MATRIX_FLOATS,
	uploadWords,
	USAGE_COPY_SRC,
	USAGE_STORAGE,
	WORD_BYTES
} from "./particle-graph-gpu";
import { NO_PLAN } from "./particle-graph-plans";
import type { Instance, StatePage, StatePages } from "./particle-graph-pages";

// Two vertices a ribbon point.
const POINT_VERTICES = 2;
// A ribbon color is RGBA.
const COLOR_COMPONENTS = 4;
// Bytes a staged ribbon vertex.
const VERTEX_BYTES = RIBBON_VERTEX_FLOATS * WORD_BYTES;
const RIBBON_LABEL = "particle-graph-ribbon";
const STAGING_LABEL = "particle-graph-ribbons";
const STAGING_USAGE = USAGE_STORAGE | USAGE_COPY_SRC;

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
RibbonPorts

The device, its retirement, and the executor's state pages and instances
the rows are written for.
================
*/
export type RibbonPorts = {
	readonly device: GPUDevice;
	readonly retire: Retire;
	readonly pages: StatePages;
	readonly instances: ReadonlyMap<number, Instance>;
};

/*
================
RibbonBindings

What a frame's ribbon pass binds besides each page: the plan store, the
graph frames and the ribbon pipeline.
================
*/
export type RibbonBindings = {
	readonly plans: GPUBuffer;
	readonly frames: GPUBuffer;
	readonly pipeline: GPUComputePipeline;
};

/*
================
appendRow

A row's words at the end of page's rows; the word it starts at.
================
*/
function appendRow( page: StatePage ): number {
	const at = page.rowWords;
	page.rows = grownWords( page.rows, at + RIBBON_ROW_WORDS );
	page.rowWords += RIBBON_ROW_WORDS;
	page.rowCount++;
	return at;
}

/*
================
descriptorAt

request's ribbon descriptor (particle-ribbon-shader.ts RD_*) appended to
page's descriptors, which follow its rows at encode; its word offset from
the descriptor area's start.
================
*/
function descriptorAt( page: StatePage, request: GraphRibbonRequest ): number {
	const at = page.descriptorWords, ribbon = request.ribbon, widths = ribbon.widths.length;
	const words = RD_TABLES + widths + ribbon.colors.length;
	page.descriptors = grownWords( page.descriptors, at + words );
	const rows = page.descriptors;
	rows[at + RD_LIFETIME] = floatBits( ribbon.lifetime );
	rows[at + RD_LOOP] = ribbon.loop ? 1 : 0;
	rows[at + RD_WIDTHS] = widths;
	rows[at + RD_WIDTH_FPS] = floatBits( ribbon.fps );
	rows[at + RD_COLORS] = ribbon.colors.length / COLOR_COMPONENTS;
	rows[at + RD_COLOR_FPS] = floatBits( ribbon.colorFps );
	for ( let i = 0; i < widths; i++ ) rows[at + RD_TABLES + i] = floatBits( ribbon.widths[i]! );
	for ( let i = 0; i < ribbon.colors.length; i++ ) rows[at + RD_TABLES + widths + i] = floatBits( ribbon.colors[i]! );
	page.descriptorWords += words;
	return at;
}

/*
================
emptyRow

A row whose instance is gone: its run is padded with collapsed points.
================
*/
function emptyRow( page: StatePage, request: GraphRibbonRequest, vertex: number ) {
	const at = appendRow( page );
	page.rows.fill( 0, at, at + RIBBON_ROW_WORDS );
	page.rows[at + RR_EMITTER] = EMPTY_RIBBON_ROW;
	page.rows[at + RR_VERTEX] = vertex;
	page.rows[at + RR_POINTS] = request.points;
}

/*
================
writeRow

Row r of request for instance, appended to its page's rows: its strips at
the staging stream's vertex, its draw's descriptor at descriptor.
================
*/
function writeRow( instance: Instance, request: GraphRibbonRequest, r: number, vertex: number, descriptor: number ) {
	const at = appendRow( instance.page ), words = instance.page.rows;
	words[at + RR_PLAN] = instance.plan;
	words[at + RR_STATE] = instance.offset;
	words[at + RR_EMITTER] = request.emitter;
	words[at + RR_VERTEX] = vertex;
	words[at + RR_POINTS] = request.points;
	words[at + RR_SPLINE] = request.spline ? 1 : 0;
	words[at + RR_DESCRIPTOR] = descriptor;
	words[at + RR_FRACTION] = floatBits( request.fractions[r]! );
	words[at + RR_TIME] = floatBits( request.times[r]! );
	words[at + RR_OPACITY] = floatBits( request.opacities[r]! );
	words[at + RR_FRAME] = instance.frame;
	for ( let i = 0; i < MATRIX_FLOATS; i++ ) words[at + RR_VIEW + i] = floatBits( request.view[i]! );
}

/*
================
closeRows

page's descriptors appended after its rows and its header written; the
words to upload.
================
*/
function closeRows( page: StatePage ): number {
	const words = page.rowWords + page.descriptorWords;
	page.rows = grownWords( page.rows, words );
	page.rows.set( page.descriptors.subarray( 0, page.descriptorWords ), page.rowWords );
	page.rows[0] = page.rowCount;
	page.rows[RIBBON_DESCRIPTORS] = page.rowWords;
	return words;
}

/*
================
createGraphRibbons
================
*/
export function createGraphRibbons( ports: RibbonPorts ) {
	const { device, pages, instances } = ports;
	const copies: RibbonCopy[] = [];
	// A draw's descriptor word in each page it writes rows into, per call.
	const descriptors = new Map<StatePage, number>();
	// The staging stream, its room, and the vertices staged this frame.
	let staging: GPUBuffer | undefined, stagingVertices = 0, stagedVertices = 0;

	/*
	================
	stagingFor

	The staging stream, holding at least vertices.
	================
	*/
	function stagingFor( vertices: number ): GPUBuffer {
		if ( staging && stagingVertices >= vertices ) return staging;
		if ( staging ) ports.retire( staging );
		stagingVertices = Math.max( vertices, stagingVertices * GROWTH );
		staging = device.createBuffer( {
			label: STAGING_LABEL,
			size: stagingVertices * VERTEX_BYTES,
			usage: STAGING_USAGE
		} );
		return staging;
	}

	/*
	================
	ribbonRow

	Row r of request, written into its instance's page with the draw's
	descriptor there, its strips at the staging stream's vertex.
	================
	*/
	function ribbonRow( request: GraphRibbonRequest, r: number, vertex: number ) {
		const instance = instances.get( request.instances[r]! );
		if ( !instance || instance.plan === NO_PLAN || instance.held ) {
			emptyRow( pages.first(), request, vertex );
			return;
		}
		let descriptor = descriptors.get( instance.page );
		if ( descriptor === undefined ) {
			descriptors.set( instance.page, descriptor = descriptorAt( instance.page, request ) );
		}
		writeRow( instance, request, r, vertex, descriptor );
	}

	/*
	================
	dispatchPage

	page's rows up and one workgroup a row (particle-ribbon-shader.ts).
	================
	*/
	function dispatchPage( pass: GPUComputePassEncoder, page: StatePage, output: GPUBuffer, bindings: RibbonBindings ) {
		// Closing may grow the row array: upload the array it leaves, never one
		// read before it (the 2026-12-08 "too large" refusal).
		const words = closeRows( page );
		page.rowBuffer = uploadWords( device, ports.retire, page.rowBuffer, page.rows, words, RIBBON_LABEL );
		const buffers = [ bindings.plans, page.buffer, page.rowBuffer, output, bindings.frames ];
		page.rowBinding = keptBinding( device, page.rowBinding, bindings.pipeline, buffers );
		dispatchGroups( pass, page.rowBinding, page.rowCount );
		page.rowCount = 0;
		page.rowWords = RIBBON_HEADER;
		page.descriptorWords = 0;
	}

	/*
	================
	encodeRibbons

	Every page's ribbon rows into the staging stream, then each draw's
	strips copied into its vertices.
	================
	*/
	function encodeRibbons( encoder: GPUCommandEncoder, timing: GpuTimingFrame | undefined, bindings: RibbonBindings ) {
		if ( !copies.length ) return;
		const output = stagingFor( stagedVertices );
		const pass = encoder.beginComputePass( { label: RIBBON_LABEL, timestampWrites: timing?.pass( RIBBON_LABEL ) } );
		for ( const page of pages.pages ) {
			if ( page.rowCount ) dispatchPage( pass, page, output, bindings );
		}
		pass.end();
		for ( const copy of copies ) {
			encoder.copyBufferToBuffer(
				output,
				copy.vertex * VERTEX_BYTES,
				copy.target,
				copy.offset,
				copy.vertices * VERTEX_BYTES
			);
		}
		copies.length = 0;
		stagedVertices = 0;
	}

	return {
		/*
		================
		ribbon

		A graph ribbon draw's rows this frame, its strips copied to target at
		offset (bytes) after the ribbon pass.
		================
		*/
		ribbon( request: GraphRibbonRequest, target: GPUBuffer, offset: number ) {
			const vertex = stagedVertices, rowVertices = request.points * POINT_VERTICES;
			descriptors.clear();
			for ( let r = 0; r < request.rows; r++ ) ribbonRow( request, r, vertex + r * rowVertices );
			copies.push( { vertex, vertices: request.rows * rowVertices, target, offset } );
			stagedVertices += request.rows * rowVertices;
		},
		encode: encodeRibbons,
		/*
		================
		dispose
		================
		*/
		dispose() {
			staging?.destroy();
		}
	};
}

export type GraphRibbons = ReturnType<typeof createGraphRibbons>;
