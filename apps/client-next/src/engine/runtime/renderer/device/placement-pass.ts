/*
===========================================================================

placement-pass.ts - character instance matrices from one persistent
table a batch

Port-only, not native (Phase 5 a, G1): no visible change. A character
batch draws every primitive from its own instance table (160 bytes a row:
matrix, opacity, palette offset, appearance, point lights). When rows
only moved, the CPU packed and uploaded every moved row once for each
primitive draw of the batch: a moving crowd of five-piece characters
wrote five packed rows a character a frame.

Here a batch's row matrices (its CPU instance matrices, which picking
and shadows keep reading) are a persistent GPU table. A frame uploads
only the rows that changed, once for the batch (64 bytes a row), and one
dispatch a draw copies those rows' matrices into the draw's instance
table. The other row fields are untouched: they still change through the
full instance update, which also writes the same matrices.

A table belongs to the batch's matrix array; the draws that copy from it
hold it, and it retires with the last one (forget) or when the batch
replaces its array.

A GPU-culled draw whose rows map to actor slots does not come here: the
cull pass places its rows from the actor table (instance-cull.ts), the
one upload of each actor's placement. This pass serves the draws the
cull does not take (blended, fading, a portrait).

===========================================================================
*/
import type { GeometryDraw, GpuTimingFrame } from "../internal/gpu-contract";
import { destroyNow, type Retire } from "./retirement";
import type { DrawRegistry } from "./geometry-types";

// GPUShaderStage.COMPUTE (the WebGPU flag value): read here, not from the
// global, which a module may be created without (Node fakes).
const SHADER_STAGE_COMPUTE = 0x4;
// A matrix's floats and bytes; an instance row's vec4s (INSTANCE_ROW_BYTES).
const MATRIX_FLOATS = 16;
const MATRIX_BYTES = MATRIX_FLOATS * 4;
const ROW_VEC4S = 10;
// A job's parameters: first row, end row, the row's vec4s, a zero.
const PARAM_WORDS = 4;
const PARAM_BYTES = PARAM_WORDS * 4;
const WORKGROUP = 64;
// The bindings: the table, the draw's instance table, the job.
const BIND_TABLE = 0;
const BIND_INSTANCES = 1;
const BIND_JOB = 2;

const placementShader = `
@group(0) @binding(0) var<storage, read> table: array<mat4x4f>;
@group(0) @binding(1) var<storage, read_write> instances: array<vec4f>;
@group(0) @binding(2) var<storage, read> job: vec4u;

@compute @workgroup_size(64)
fn main( @builtin(global_invocation_id) id: vec3u ) {
	let row = job.x + id.x;
	if ( row >= job.y ) {
		return;
	}
	let m = table[row];
	let at = row * job.z;
	instances[at] = m[0];
	instances[at + 1u] = m[1];
	instances[at + 2u] = m[2];
	instances[at + 3u] = m[3];
}`;

/*
================
Table

A batch matrix array's GPU copy, the frame it was last uploaded in and
the draws that copy from it.
================
*/
type Table = { buffer: GPUBuffer; capacity: number; uploaded: number; users: Set<GeometryDraw>; };

/*
================
Job

One draw's copy: its table, its parameters' buffer and words, and the
bind group over the instance binding it was made for.
================
*/
type Job = {
	table: Float32Array;
	params: GPUBuffer;
	words: Uint32Array;
	binding: GPUBindGroup | undefined;
	bound: GPUBufferBinding | undefined;
	tableBuffer: GPUBuffer | undefined;
	groups: number;
};

/*
================
createPlacementPass
================
*/
export function createPlacementPass( device: GPUDevice, registry: DrawRegistry, retire: Retire = destroyNow ) {
	const compute = SHADER_STAGE_COMPUTE;
	let layout: GPUBindGroupLayout | undefined, pipeline: GPUComputePipeline | undefined;
	let failure: string | null = null;
	const tables = new Map<Float32Array, Table>(), jobs = new Map<GeometryDraw, Job>();
	const queued: GeometryDraw[] = [];
	let frame = 0, dispatches = 0, uploadBytes = 0;

	/*
	================
	build

	The pass's layout and pipeline, started on its first use, as the
	other compute passes do: a scene that never asks compiles nothing.
	================
	*/
	function build() {
		if ( layout ) return;
		layout = device.createBindGroupLayout( {
			label: "character-placement",
			entries: [
				{ binding: BIND_TABLE, visibility: compute, buffer: { type: "read-only-storage" } },
				{ binding: BIND_INSTANCES, visibility: compute, buffer: { type: "storage" } },
				{ binding: BIND_JOB, visibility: compute, buffer: { type: "read-only-storage" } }
			]
		} );
		device.createComputePipelineAsync( {
			label: "character-placement",
			layout: device.createPipelineLayout( { label: "character-placement", bindGroupLayouts: [ layout ] } ),
			compute: { module: device.createShaderModule( { label: "character-placement", code: placementShader } ) }
		} ).then( value => {
			pipeline = value;
		} ).catch( error => {
			failure = String( error );
		} );
	}

	/*
	================
	tableOf

	matrices' GPU table, grown to hold it; uploads rows [first, end) once
	a frame.
	================
	*/
	function tableOf( matrices: Float32Array, first: number, end: number ): Table {
		let table = tables.get( matrices );
		if ( !table || table.capacity < matrices.byteLength ) {
			if ( table ) retire( table.buffer );
			const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
			const size = matrices.byteLength;
			const buffer = device.createBuffer( { label: "character-placement-table", size, usage } );
			device.queue.writeBuffer( buffer, 0, matrices.buffer, matrices.byteOffset, matrices.byteLength );
			table = { buffer, capacity: matrices.byteLength, uploaded: frame, users: table?.users ?? new Set() };
			tables.set( matrices, table );
			return table;
		}
		if ( table.uploaded === frame || end <= first ) return table;
		table.uploaded = frame;
		const offset = first * MATRIX_BYTES, bytes = (end - first) * MATRIX_BYTES;
		device.queue.writeBuffer( table.buffer, offset, matrices.buffer, matrices.byteOffset + offset, bytes );
		uploadBytes += bytes;
		return table;
	}

	/*
	================
	leave

	draw stops copying from its job's table; the table retires with its
	last draw.
	================
	*/
	function leave( draw: GeometryDraw, job: Job ) {
		const table = tables.get( job.table );
		if ( !table ) return;
		table.users.delete( draw );
		if ( table.users.size ) return;
		retire( table.buffer );
		tables.delete( job.table );
	}

	/*
	================
	bindingOf

	job's bind group over draw's current instance binding and table.
	================
	*/
	function bindingOf( job: Job, draw: GeometryDraw, table: Table ): GPUBindGroup | undefined {
		if ( !layout ) return undefined;
		const meta = registry.metadata.get( draw );
		if ( !meta ) return undefined;
		const instances = meta.drawn.instances;
		if ( job.binding && job.bound === instances && job.tableBuffer === table.buffer ) return job.binding;
		job.bound = instances;
		job.tableBuffer = table.buffer;
		job.binding = device.createBindGroup( {
			label: "character-placement",
			layout,
			entries: [
				{ binding: BIND_TABLE, resource: { buffer: table.buffer } },
				{ binding: BIND_INSTANCES, resource: instances },
				{ binding: BIND_JOB, resource: { buffer: job.params } }
			]
		} );
		return job.binding;
	}

	/*
	================
	jobOf

	draw's job on matrices, made on first use or anew for another array.
	================
	*/
	function jobOf( draw: GeometryDraw, matrices: Float32Array ): Job {
		let job = jobs.get( draw );
		if ( job && job.table === matrices ) return job;
		if ( job ) leave( draw, job );
		const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
		const params = device.createBuffer( { label: "character-placement-job", size: PARAM_BYTES, usage } );
		if ( job ) retire( job.params );
		job = {
			table: matrices,
			params,
			words: new Uint32Array( PARAM_WORDS ),
			binding: undefined,
			bound: undefined,
			tableBuffer: undefined,
			groups: 0
		};
		jobs.set( draw, job );
		return job;
	}

	return {
		/*
		================
		available

		Whether the pass runs: its pipeline is built.
		================
		*/
		available(): boolean {
			build();
			return !!pipeline;
		},
		/*
		================
		place

		draw's rows [first, end) take their matrices from matrices (the
		batch's instance matrices) this frame. False when draw is not live
		or the pass does not run: the caller updates the instances itself.
		================
		*/
		place( draw: GeometryDraw, matrices: Float32Array, first: number, end: number ): boolean {
			build();
			if ( !pipeline || !registry.metadata.has( draw ) || end * MATRIX_FLOATS > matrices.length ) return false;
			const job = jobOf( draw, matrices ), table = tableOf( matrices, first, end );
			table.users.add( draw );
			job.words[0] = first;
			job.words[1] = end;
			job.words[2] = ROW_VEC4S;
			device.queue.writeBuffer( job.params, 0, job.words.buffer, 0, PARAM_BYTES );
			job.groups = Math.ceil( Math.max( 0, end - first ) / WORKGROUP );
			if ( job.groups ) queued.push( draw );
			return true;
		},
		/*
		================
		encode

		Every queued copy, before the passes that read instances.
		================
		*/
		encode( encoder: GPUCommandEncoder, timing?: GpuTimingFrame ) {
			frame++;
			if ( !pipeline || !queued.length ) return;
			const pass = encoder.beginComputePass( {
				label: "character-placement",
				timestampWrites: timing?.pass( "character-placement" )
			} );
			pass.setPipeline( pipeline );
			for ( const draw of queued ) {
				const job = jobs.get( draw ), table = job && tables.get( job.table );
				const binding = job && table && bindingOf( job, draw, table );
				if ( !binding ) continue;
				pass.setBindGroup( 0, binding );
				pass.dispatchWorkgroups( job!.groups );
				dispatches++;
			}
			pass.end();
			queued.length = 0;
		},
		/*
		================
		forget

		draw was released: its job goes, and its table with its last draw.
		================
		*/
		forget( draw: GeometryDraw ) {
			const job = jobs.get( draw );
			if ( !job ) return;
			leave( draw, job );
			retire( job.params );
			jobs.delete( draw );
		},
		stats: () => ({ ready: !!pipeline, failure, tables: tables.size, draws: jobs.size, dispatches, uploadBytes }),
		/*
		================
		dispose
		================
		*/
		dispose() {
			for ( const table of tables.values() ) table.buffer.destroy();
			for ( const job of jobs.values() ) job.params.destroy();
			tables.clear();
			jobs.clear();
			queued.length = 0;
			pipeline = undefined;
		}
	};
}
