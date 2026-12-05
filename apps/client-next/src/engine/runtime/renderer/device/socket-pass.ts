/*
===========================================================================

socket-pass.ts - GPU sockets: attached actors composed from GPU bones

The skeletal pass (animation.ts) writes each sampled pose's model-space
bone transforms. This pass reads the bones the character renderer names
(foundation/rendering/socket-jobs.ts) and, on the GPU, with no
synchronous readback:

- composes each attached actor's world matrix with the algebra
  actor-transforms.ts runs on the CPU, one dispatch a level so a parent
  job is composed before its children, and copies it into every
  instance row the actor draws in: a held item, a compound part or a
  rider follows this frame's bone exactly;
- copies the gathered bones and the composed worlds into a readback
  ring (READBACK_PARTS matrices a job). A slot is mapped at
  the next frame's encode, after the frame that wrote it was submitted
  (mapping a buffer an unsubmitted command buffer uses is invalid), and
  CPU consumers that tolerate a frame of lag (culling, emitters, cloth
  anchors, socket queries) read it instead of building CPU skeletons.

Each character renderer (the world, a portrait) owns its own channel, so
two of them in one frame never overwrite each other's jobs; the compute
pipeline is built once for all of them (createSocketPipeline).

===========================================================================
*/
import {
	SOCKET_FLAG_BASIS,
	SOCKET_FLAG_BONE,
	SOCKET_FLAG_CLEAR,
	SOCKET_FLAG_DELTA,
	SOCKET_FLAG_NORMALIZE,
	SOCKET_JOB_BASIS,
	SOCKET_JOB_DELTA,
	SOCKET_JOB_FLAGS,
	SOCKET_JOB_FLOATS,
	SOCKET_JOB_LEFT,
	SOCKET_JOB_POST,
	SOCKET_JOB_RIGHT,
	SOCKET_JOB_VEC4S,
	SOCKET_MAX_LEVELS,
	type SocketJobs,
	type SocketReadback
} from "@/engine/foundation/rendering/socket-jobs";
import type { GpuTimingFrame } from "../internal/gpu-contract";
import type { createGpuAnimationResources } from "./animation";
import { destroyNow, type Retire } from "./retirement";

// A float word and a matrix, in floats and bytes.
const WORD_BYTES = 4;
const MATRIX_FLOATS = 16;
const MATRIX_BYTES = MATRIX_FLOATS * WORD_BYTES;
// Invocations a workgroup; one a job.
const WORKGROUP = 64;
// A level's uniform (level, count) at the dynamic offset alignment every
// device guarantees (minUniformBufferOffsetAlignment).
const LEVEL_STRIDE = 256;
const LEVEL_WORDS = 2;
// Readback slots in flight: written, submitted, mapping, then free.
const READBACK_SLOTS = 4;
const SLOT_FREE = 0;
const SLOT_WRITTEN = 1;
const SLOT_MAPPING = 2;
// A readback's matrices a job: its gathered bone, then its composed world.
const READBACK_PARTS = 2;
// The smallest job capacity a buffer is made with; storage doubles past it.
const MIN_JOBS = 64;
const GROWTH = 2;
// The pass's bind group 0 (socketShader binds by these).
const BIND_JOBS = 0;
const BIND_GATHERED = 1;
const BIND_WORLDS = 2;
const BIND_LEVEL = 3;

// A record's vec4 indices (socket-jobs.ts layout, in vec4s).
const VEC4_FLOATS = 4;
const JOB_DELTA = SOCKET_JOB_DELTA / VEC4_FLOATS;
const JOB_BASIS = SOCKET_JOB_BASIS / VEC4_FLOATS;
const JOB_LEFT = SOCKET_JOB_LEFT / VEC4_FLOATS;
const JOB_RIGHT = SOCKET_JOB_RIGHT / VEC4_FLOATS;
const JOB_POST = SOCKET_JOB_POST / VEC4_FLOATS;

/*
================
socketShader

One invocation a job of the level being composed: world = parent's world
(or I) x left x bone x right, then the flagged steps (clear, delta,
normalize, basis), then x post (actor-transforms.ts order).
================
*/
const socketShader = `
struct Level {
	level: f32,
	count: u32
}
@group(0) @binding(${BIND_JOBS}) var<storage, read> jobs: array<vec4f>;
@group(0) @binding(${BIND_GATHERED}) var<storage, read> gathered: array<mat4x4f>;
@group(0) @binding(${BIND_WORLDS}) var<storage, read_write> worlds: array<mat4x4f>;
@group(0) @binding(${BIND_LEVEL}) var<uniform> level: Level;
const IDENTITY = mat4x4f(
	vec4f( 1.0, 0.0, 0.0, 0.0 ),
	vec4f( 0.0, 1.0, 0.0, 0.0 ),
	vec4f( 0.0, 0.0, 1.0, 0.0 ),
	vec4f( 0.0, 0.0, 0.0, 1.0 )
);

fn record( b: u32 ) -> mat4x4f {
	return mat4x4f( jobs[b], jobs[b + 1u], jobs[b + 2u], jobs[b + 3u] );
}

fn unit( v: vec3f ) -> vec3f {
	let l = length( v );
	if ( l == 0.0 ) {
		return vec3f( 0.0 );
	}
	return v / l;
}

fn basis( w: mat4x4f, x: vec3f, y: vec3f, z: vec3f ) -> mat4x4f {
	return mat4x4f( vec4f( x, w[0].w ), vec4f( y, w[1].w ), vec4f( z, w[2].w ), w[3] );
}

fn holderDelta( holder: mat4x4f, d: vec4f ) -> vec3f {
	return unit( holder[0].xyz ) * d.x + unit( holder[1].xyz ) * d.y + unit( holder[2].xyz ) * d.z;
}

@compute @workgroup_size( ${WORKGROUP} )
fn main( @builtin( global_invocation_id ) id: vec3u ) {
	if ( id.x >= level.count ) {
		return;
	}
	let i = id.x;
	let b = i * ${SOCKET_JOB_VEC4S}u;
	let header = jobs[b];
	if ( header.z != level.level ) {
		return;
	}
	let flags = u32( header.y );
	var base = IDENTITY;
	if ( header.x >= 0.0 ) {
		base = worlds[u32( header.x )];
	}
	let holder = base * record( b + ${JOB_LEFT}u );
	var bone = IDENTITY;
	if ( ( flags & ${SOCKET_FLAG_BONE}u ) != 0u ) {
		bone = gathered[i];
	}
	var w = holder * bone * record( b + ${JOB_RIGHT}u );
	if ( ( flags & ${SOCKET_FLAG_CLEAR}u ) != 0u ) {
		w = basis( w, vec3f( 1.0, 0.0, 0.0 ), vec3f( 0.0, 1.0, 0.0 ), vec3f( 0.0, 0.0, 1.0 ) );
	}
	if ( ( flags & ${SOCKET_FLAG_DELTA}u ) != 0u ) {
		w[3] = vec4f( w[3].xyz + holderDelta( holder, jobs[b + ${JOB_DELTA}u] ), w[3].w );
	}
	if ( ( flags & ${SOCKET_FLAG_NORMALIZE}u ) != 0u ) {
		w = basis( w, unit( w[0].xyz ), unit( w[1].xyz ), unit( w[2].xyz ) );
	}
	if ( ( flags & ${SOCKET_FLAG_BASIS}u ) != 0u ) {
		let at = b + ${JOB_BASIS}u;
		w = basis( w, jobs[at].xyz, jobs[at + 1u].xyz, jobs[at + 2u].xyz );
	}
	worlds[i] = w * record( b + ${JOB_POST}u );
}`;

type Animation = ReturnType<typeof createGpuAnimationResources>;
/*
================
SocketPipeline

The shared compute pipeline, set once it is built, and its explicit bind
group layout: the level uniform takes a dynamic offset, which an "auto"
layout never allows.
================
*/
export type SocketPipeline = {
	pipeline: GPUComputePipeline | undefined;
	failure: string | null;
	layout: GPUBindGroupLayout;
};

/*
================
createSocketPipeline
================
*/
export function createSocketPipeline( device: GPUDevice ): SocketPipeline {
	const compute = GPUShaderStage.COMPUTE;
	const layout = device.createBindGroupLayout( {
		label: "socket-composition",
		entries: [
			{ binding: BIND_JOBS, visibility: compute, buffer: { type: "read-only-storage" } },
			{ binding: BIND_GATHERED, visibility: compute, buffer: { type: "read-only-storage" } },
			{ binding: BIND_WORLDS, visibility: compute, buffer: { type: "storage" } },
			{ binding: BIND_LEVEL, visibility: compute, buffer: { type: "uniform", hasDynamicOffset: true } }
		]
	} );
	const shared: SocketPipeline = { pipeline: undefined, failure: null, layout };
	device.createComputePipelineAsync( {
		label: "socket-composition",
		layout: device.createPipelineLayout( { label: "socket-composition", bindGroupLayouts: [ layout ] } ),
		compute: { module: device.createShaderModule( { label: "socket-composition", code: socketShader } ) }
	} ).then( value => {
		shared.pipeline = value;
	} ).catch( error => {
		shared.failure = String( error );
	} );
	return shared;
}

/*
================
Target

An instance row a job's world is copied into: the draw's instance
buffer and the row's byte offset.
================
*/
type Target = { buffer: GPUBuffer; offset: number; };
/*
================
ReadbackSlot
================
*/
type ReadbackSlot = {
	buffer: GPUBuffer | undefined;
	bytes: number;
	state: number;
	ticket: number;
	count: number;
	cpu: Float32Array;
};

/*
================
createSocketPass
================
*/
export function createSocketPass(
	device: GPUDevice,
	animation: Animation,
	shared: SocketPipeline,
	retire: Retire = destroyNow
) {
	let disposed = false;
	let capacity = 0, jobBuffer: GPUBuffer | undefined, gathered: GPUBuffer | undefined, worlds: GPUBuffer | undefined;
	let binding: GPUBindGroup | undefined, ticket = 0;
	// The newest landed readback, one record rewritten in place; ticket 0
	// until one lands.
	const latest: { ticket: number; bones: Float32Array; count: number; } = {
		ticket: 0,
		bones: new Float32Array( 0 ),
		count: 0
	};
	let queued: SocketJobs | null = null, dispatches = 0, readbacks = 0;
	// The jobs this frame's encode composed: a later pass of the frame
	// copies their worlds (copyWorld); null after a frame with none.
	let encoded: SocketJobs | null = null;
	const targets: (Target | null)[] = [];
	const levelData = new Uint32Array( SOCKET_MAX_LEVELS * LEVEL_STRIDE / WORD_BYTES );
	const levelFloats = new Float32Array( levelData.buffer );
	const levels = device.createBuffer( {
		label: "socket-levels",
		size: levelData.byteLength,
		usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
	} );
	const slots: ReadbackSlot[] = Array.from( { length: READBACK_SLOTS }, () => ({
		buffer: undefined,
		bytes: 0,
		state: SLOT_FREE,
		ticket: 0,
		count: 0,
		cpu: new Float32Array( 0 )
	}) );

	/*
	================
	reserve

	Job, bone and world buffers for count jobs, and their bind group.
	================
	*/
	function reserve( count: number ) {
		if ( count <= capacity ) return;
		capacity = Math.max( MIN_JOBS, GROWTH ** Math.ceil( Math.log2( count ) ) );
		for ( const buffer of [ jobBuffer, gathered, worlds ] ) if ( buffer ) retire( buffer );
		const storage = ( label: string, size: number, usage: number ) => device.createBuffer( { label, size, usage } );
		jobBuffer = storage(
			"socket-jobs",
			capacity * SOCKET_JOB_FLOATS * WORD_BYTES,
			GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
		);
		gathered = storage(
			"socket-bones",
			capacity * MATRIX_BYTES,
			GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
		);
		worlds = storage( "socket-worlds", capacity * MATRIX_BYTES, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC );
		binding = device.createBindGroup( {
			layout: shared.layout,
			entries: [
				{ binding: BIND_JOBS, resource: { buffer: jobBuffer } },
				{ binding: BIND_GATHERED, resource: { buffer: gathered } },
				{ binding: BIND_WORLDS, resource: { buffer: worlds } },
				{ binding: BIND_LEVEL, resource: { buffer: levels, size: LEVEL_WORDS * WORD_BYTES } }
			]
		} );
	}

	/*
	================
	gatherBones

	Copies each bone job's node of its holder's skeletal sample into
	gathered[i]: the one evaluation every palette of the pose reads too. A
	sample the GPU never evaluated leaves the job's bone as it was.
	================
	*/
	function gatherBones( encoder: GPUCommandEncoder, jobs: SocketJobs ) {
		for ( let i = 0; i < jobs.count; i++ ) {
			const flags = jobs.records[i * SOCKET_JOB_FLOATS + SOCKET_JOB_FLAGS]!;
			const source = jobs.sources[i];
			if ( !(flags & SOCKET_FLAG_BONE) || !source ) continue;
			const bones = animation.skeleton( source );
			if ( !bones || jobs.nodes[i]! >= bones.nodes ) continue;
			const at = (bones.base + jobs.nodes[i]!) * MATRIX_BYTES;
			encoder.copyBufferToBuffer( bones.buffer, at, gathered!, i * MATRIX_BYTES, MATRIX_BYTES );
		}
	}

	/*
	================
	compose

	One dispatch a level present in jobs, lowest first.
	================
	*/
	function compose( encoder: GPUCommandEncoder, jobs: SocketJobs, timing?: GpuTimingFrame ) {
		let top = 0;
		for ( let i = 0; i < jobs.count; i++ ) top = Math.max( top, jobs.levels[i]! );
		for ( let l = 0; l <= top; l++ ) {
			levelFloats[l * LEVEL_STRIDE / WORD_BYTES] = l;
			levelData[l * LEVEL_STRIDE / WORD_BYTES + 1] = jobs.count;
		}
		device.queue.writeBuffer( levels, 0, levelData.buffer, 0, (top + 1) * LEVEL_STRIDE );
		const pass = encoder.beginComputePass( {
			label: "socket-composition",
			timestampWrites: timing?.pass( "socket-composition" )
		} );
		pass.setPipeline( shared.pipeline! );
		for ( let l = 0; l <= top; l++ ) {
			pass.setBindGroup( 0, binding!, [ l * LEVEL_STRIDE ] );
			pass.dispatchWorkgroups( Math.ceil( jobs.count / WORKGROUP ) );
			dispatches++;
		}
		pass.end();
	}

	/*
	================
	scatter

	Each target row's instance matrix (the first 64 bytes of its row) from
	its job's world.
	================
	*/
	function scatter( encoder: GPUCommandEncoder, jobs: SocketJobs ) {
		for ( let t = 0; t < jobs.targets; t++ ) {
			const target = targets[t];
			if ( !target ) continue;
			const from = jobs.targetJobs[t]! * MATRIX_BYTES;
			encoder.copyBufferToBuffer( worlds!, from, target.buffer, target.offset, MATRIX_BYTES );
		}
	}

	/*
	================
	mapSubmitted

	Maps every slot written by an earlier, now submitted, frame: never the
	current ticket's, whose command buffer may not be submitted yet.
	================
	*/
	function mapSubmitted() {
		for ( const slot of slots ) {
			if ( slot.state !== SLOT_WRITTEN || slot.ticket >= ticket ) continue;
			slot.state = SLOT_MAPPING;
			slot.buffer!.mapAsync( GPUMapMode.READ, 0, slot.count * READBACK_PARTS * MATRIX_BYTES ).then(
				() => land( slot ),
				() => free( slot )
			);
		}
	}

	/*
	================
	free
	================
	*/
	function free( slot: ReadbackSlot ) {
		slot.state = SLOT_FREE;
	}

	/*
	================
	freeSlot

	A free slot not written this ticket, or undefined.
	================
	*/
	function freeSlot(): ReadbackSlot | undefined {
		for ( const slot of slots ) {
			if ( slot.state === SLOT_FREE && slot.ticket !== ticket ) return slot;
		}
		return undefined;
	}

	/*
	================
	land

	A mapped slot's bones and worlds become the latest readback, unless a
	newer one landed first.
	================
	*/
	function land( slot: ReadbackSlot ) {
		if ( disposed ) {
			slot.buffer!.unmap();
			retire( slot.buffer! );
			return;
		}
		const floats = slot.count * READBACK_PARTS * MATRIX_FLOATS;
		if ( slot.cpu.length < floats ) slot.cpu = new Float32Array( floats * GROWTH );
		const bytes = slot.count * READBACK_PARTS * MATRIX_BYTES;
		slot.cpu.set( new Float32Array( slot.buffer!.getMappedRange( 0, bytes ) ) );
		slot.buffer!.unmap();
		slot.state = SLOT_FREE;
		readbacks++;
		if ( latest.ticket >= slot.ticket ) return;
		latest.ticket = slot.ticket;
		latest.bones = slot.cpu;
		latest.count = slot.count;
	}

	/*
	================
	readBack

	Copies this frame's gathered bones, then its composed worlds, into a
	free slot; none free skips the frame's readback.
	================
	*/
	function readBack( encoder: GPUCommandEncoder, count: number ) {
		const slot = freeSlot();
		if ( !slot ) return;
		const bytes = count * MATRIX_BYTES;
		if ( slot.bytes < bytes * READBACK_PARTS ) {
			if ( slot.buffer ) retire( slot.buffer );
			slot.bytes = capacity * READBACK_PARTS * MATRIX_BYTES;
			slot.buffer = device.createBuffer( {
				label: "socket-readback",
				size: slot.bytes,
				usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
			} );
		}
		encoder.copyBufferToBuffer( gathered!, 0, slot.buffer!, 0, bytes );
		encoder.copyBufferToBuffer( worlds!, 0, slot.buffer!, bytes, bytes );
		slot.state = SLOT_WRITTEN;
		slot.ticket = ticket;
		slot.count = count;
	}

	return {
		/*
		================
		available

		Whether queue accepts jobs: the pipeline is built.
		================
		*/
		available: () => !!shared.pipeline && !disposed,
		/*
		================
		queue

		This frame's jobs, run at the next encode; rows resolves each target
		draw's row to its instance buffer and byte offset. Returns the
		frame's ticket, which a later readback names.
		================
		*/
		queue( jobs: SocketJobs, rows: ( draw: unknown, row: number ) => Target | null ): number {
			if ( !shared.pipeline || disposed ) return 0;
			targets.length = jobs.targets;
			for ( let t = 0; t < jobs.targets; t++ ) targets[t] = rows( jobs.targetDraws[t], jobs.targetRows[t]! );
			queued = jobs.count ? jobs : null;
			return ++ticket;
		},
		/*
		================
		encode

		After the skeletal pass: gather, compose, scatter, read back.
		================
		*/
		encode( encoder: GPUCommandEncoder, timing?: GpuTimingFrame ) {
			if ( disposed ) return;
			mapSubmitted();
			const jobs = queued;
			queued = null;
			encoded = null;
			if ( !jobs || !shared.pipeline ) return;
			encoded = jobs;
			reserve( jobs.count );
			const words = jobs.count * SOCKET_JOB_FLOATS;
			device.queue.writeBuffer( jobBuffer!, 0, jobs.records.buffer, jobs.records.byteOffset, words * WORD_BYTES );
			gatherBones( encoder, jobs );
			compose( encoder, jobs, timing );
			scatter( encoder, jobs );
			readBack( encoder, jobs.count );
		},
		/*
		================
		readback

		The newest landed bones, or null before any landed.
		================
		*/
		readback: (): SocketReadback | null => latest.ticket ? latest : null,
		/*
		================
		copyWorld

		Job's world as this frame's encode composed it, copied to buffer at
		offset by a pass encoded after it; false for a job this frame did not
		compose exactly (unknown, or its holder not GPU-sampled).
		================
		*/
		copyWorld( encoder: GPUCommandEncoder, job: number, buffer: GPUBuffer, offset: number ): boolean {
			if ( disposed || !encoded || job < 0 || job >= encoded.count || !encoded.valid[job] ) return false;
			encoder.copyBufferToBuffer( worlds!, job * MATRIX_BYTES, buffer, offset, MATRIX_BYTES );
			return true;
		},
		stats: () => ({ ready: !!shared.pipeline, failure: shared.failure, capacity, dispatches, readbacks, ticket }),
		/*
		================
		dispose
		================
		*/
		dispose() {
			if ( disposed ) return;
			disposed = true;
			for ( const buffer of [ jobBuffer, gathered, worlds, levels ] ) if ( buffer ) retire( buffer );
			for ( const slot of slots ) if ( slot.buffer && slot.state !== SLOT_MAPPING ) retire( slot.buffer );
			latest.ticket = 0;
		}
	};
}

export type SocketPass = ReturnType<typeof createSocketPass>;
