/*
===========================================================================

instance-cull.ts - GPU visibility and compaction of character instances

Port-only, not native (Phase 5, G1). The native client tests each
character's bound against the view on the CPU every frame, and the port
did the same (character-culling.ts selectBodies): a turning camera
changed which actors were admitted, so batches lost and gained rows and
were rebuilt, their rows rewritten and their bundles re-recorded.

Here an opaque character draw keeps every row of its batch, and the GPU
chooses which ones draw. A culled draw holds:
- its own instance table (the source): every row, written as before by
  the CPU, the placement pass and the socket scatter;
- a compact table of the same capacity, and a compact row-state table for
  a rowStates draw, both its own buffers: the main pass binds these
  (DrawMeta compacted, geometry-bindings.ts);
- a slot of the indirect arguments: indexCount, firstIndex and baseVertex
  from the CPU, the instance count from this pass, firstInstance always 0
  (no indirect-first-instance feature is needed: the survivors are packed
  from row 0 of the compact table).

One workgroup a draw tests each row's sphere (the row matrix's origin,
the model's radius scaled by the row's largest axis) against the view and
the water mirror (the union, as object-cull.ts), and copies each survivor
into the next compact row. A skinned row whose palette offset came from
its row index (material skin.x > 0) takes that offset explicitly, so it
still reads its own palette from its new place. The count is the
workgroup's, written once: no reset pass.

Order: the atomic packs survivors in any order. Only opaque draws are
culled (adopt refuses a blended one), so the order changes no pixel.
Shadows and picking keep reading the source table.

===========================================================================
*/
import type { GpuTimingFrame } from "../internal/gpu-contract";
import { DeviceDraw } from "./device-draw";
import { writePlanes } from "./index-cull";
import type { GeometryBindings } from "./geometry-bindings";
import type { DrawRegistry } from "./geometry-types";
import { destroyNow, type Retire } from "./retirement";
import { INSTANCE_ROW_BYTES, ROW_STATE_FLOATS } from "@/engine/foundation/rendering/geometry-instances";

// drawIndexedIndirect's five words.
const ARG_WORDS = 5;
const ARG_BYTES = ARG_WORDS * 4;
const ARG_INSTANCES = 1;
const MIN_SLOTS = 64;
// A job: rows, the args slot, whether row states copy, the radius; one
// uniform binding apart (minUniformBufferOffsetAlignment).
const JOB_STRIDE = 256;
const JOB_BYTES = 16;
const JOB_WORDS = JOB_STRIDE / 4;
// Six view planes, six mirror planes and a flags vec4.
const PLANES = 6;
const VIEW_FLOATS = 13 * 4;
const WORKGROUP = 64;
const CULL_EPSILON = 1;
// A row's vec4s, and a row state's.
const ROW_VEC4S = INSTANCE_ROW_BYTES / 16;
const STATE_VEC4S = ROW_STATE_FLOATS / 4;
const STATE_BYTES = ROW_STATE_FLOATS * 4;
// The bindings.
const BIND_VIEW = 0;
const BIND_ARGS = 1;
const BIND_JOB = 2;
const BIND_SOURCE = 3;
const BIND_COMPACT = 4;
const BIND_MATERIAL = 5;
const BIND_SOURCE_STATES = 6;
const BIND_COMPACT_STATES = 7;
// The material's first vec4s the pass reads: skin is the third.
const MATERIAL_BYTES = 48;
// Placeholder row states for a draw without them: one read, one written.
// A pass may not bind one buffer as both (a writable usage beside another).
const DUMMY_BYTES = 256;

const shader = /* wgsl */ `
struct View { planes: array<vec4f, 12>, flags: vec4u }
struct Job { rows: u32, slot: u32, states: u32, radius: f32 }
@group(0) @binding(${BIND_VIEW}) var<uniform> view: View;
@group(0) @binding(${BIND_ARGS}) var<storage, read_write> args: array<u32>;
@group(0) @binding(${BIND_JOB}) var<uniform> job: Job;
@group(0) @binding(${BIND_SOURCE}) var<storage, read> source: array<vec4f>;
@group(0) @binding(${BIND_COMPACT}) var<storage, read_write> compact: array<vec4f>;
@group(0) @binding(${BIND_MATERIAL}) var<uniform> material: array<vec4f, 3>;
@group(0) @binding(${BIND_SOURCE_STATES}) var<storage, read> sourceStates: array<vec4f>;
@group(0) @binding(${BIND_COMPACT_STATES}) var<storage, read_write> compactStates: array<vec4f>;
var<workgroup> survivors: atomic<u32>;

// As object-cull.ts: a sum against zero (Dawn's HLSL on AMD mis-evaluates
// the negated form).
fn inside(first: u32, sphere: vec4f) -> bool {
	for (var i = 0u; i < ${PLANES}u; i++) {
		let plane = view.planes[first + i];
		if (dot(plane.xyz, sphere.xyz) + plane.w + sphere.w + ${CULL_EPSILON.toFixed( 1 )} < 0.0) { return false; }
	}
	return true;
}

fn rowSphere(at: u32) -> vec4f {
	let scale = max(length(source[at].xyz), max(length(source[at + 1u].xyz), length(source[at + 2u].xyz)));
	return vec4f(source[at + 3u].xyz, job.radius * scale);
}

fn copyRow(row: u32, to: u32) {
	let at = row * ${ROW_VEC4S}u;
	let into = to * ${ROW_VEC4S}u;
	for (var k = 0u; k < ${ROW_VEC4S}u; k++) { compact[into + k] = source[at + k]; }
	// The vertex shader's palette base: row x skin.x unless explicit (z > 0).
	let skin = material[2].x;
	if (skin > 0.0 && source[at + 4u].z <= 0.0) {
		compact[into + 4u].y = f32(row) * skin;
		compact[into + 4u].z = 1.0;
	}
	if (job.states == 0u) { return; }
	for (var k = 0u; k < ${STATE_VEC4S}u; k++) {
		compactStates[to * ${STATE_VEC4S}u + k] = sourceStates[row * ${STATE_VEC4S}u + k];
	}
}

@compute @workgroup_size(${WORKGROUP})
fn main(@builtin(local_invocation_index) lane: u32) {
	if (lane == 0u) { atomicStore(&survivors, 0u); }
	workgroupBarrier();
	for (var row = lane; row < job.rows; row += ${WORKGROUP}u) {
		let sphere = rowSphere(row * ${ROW_VEC4S}u);
		var visible = inside(0u, sphere);
		if (!visible && view.flags.x != 0u) { visible = inside(${PLANES}u, sphere); }
		if (visible) { copyRow(row, atomicAdd(&survivors, 1u)); }
	}
	workgroupBarrier();
	if (lane == 0u) { args[job.slot * ${ARG_WORDS}u + ${ARG_INSTANCES}u] = atomicLoad(&survivors); }
}
`;

/*
================
Culled

One culled draw: its slot, compact tables (their row capacity), radius,
and its cached bind group with the source buffers it was made over.
================
*/
type Culled = {
	slot: number;
	radius: number;
	capacity: number;
	compact: GPUBuffer;
	states: GPUBuffer | null;
	binding: GPUBindGroup | null;
	boundSource: GPUBufferBinding | null;
	boundStates: GPUBufferBinding | null;
	boundArgs: GPUBuffer | null;
};

/*
================
InstanceCullPorts
================
*/
export type InstanceCullPorts = {
	device: GPUDevice;
	retire?: Retire;
	registry: DrawRegistry;
	bindings: GeometryBindings;
	indirectDraws: boolean;
};

/*
================
createInstanceCull
================
*/
export function createInstanceCull( ports: InstanceCullPorts ) {
	const device = ports.device, retire = ports.retire ?? destroyNow, registry = ports.registry;
	const bindings = ports.bindings;
	let pipeline: GPUComputePipeline | undefined, failure: string | null = null, disposed = false;
	const culled = new Map<DeviceDraw, Culled>(), freeSlots: number[] = [];
	let capacity = 0, top = 0, args: GPUBuffer | null = null, jobs: GPUBuffer | null = null;
	let argWords = new Uint32Array( 0 ), jobWords = new Uint32Array( 0 ), jobFloats = new Float32Array( 0 );
	let viewBuffer: GPUBuffer | null = null, dummy: GPUBuffer | null = null, writtenDummy: GPUBuffer | null = null;
	const view = new Float32Array( VIEW_FLOATS ), viewWords = new Uint32Array( view.buffer );
	let viewSet = false, dispatches = 0;
	// As object-cull.ts: compiled inside the chain, so a device that cannot
	// compile it records a failure instead of throwing from the constructor;
	// adapters without indirect draws (gpu-facts.ts) compile nothing.
	const ready = Promise.resolve().then( () => {
		if ( !ports.indirectDraws ) return undefined;
		const module = device.createShaderModule( { label: "instance-cull", code: shader } );
		return device.createComputePipelineAsync( {
			label: "instance-cull",
			layout: "auto",
			compute: { module, entryPoint: "main" }
		} );
	} ).then( created => {
		if ( !disposed && created ) pipeline = created;
	} ).catch( error => {
		if ( !disposed ) failure = String( error );
	} );

	/*
	================
	grow

	Arguments and jobs for need slots; every culled draw re-points at the
	new arguments (its bundles re-record once).
	================
	*/
	function grow( need: number ) {
		let next = Math.max( MIN_SLOTS, capacity );
		while ( next < need ) next *= 2;
		const nextArgs = new Uint32Array( next * ARG_WORDS ), nextJobs = new Uint32Array( next * JOB_WORDS );
		nextArgs.set( argWords );
		nextJobs.set( jobWords );
		if ( args ) retire( args );
		if ( jobs ) retire( jobs );
		args = device.createBuffer( {
			label: "instance-cull-arguments",
			size: next * ARG_BYTES,
			usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
		} );
		jobs = device.createBuffer( {
			label: "instance-cull-jobs",
			size: next * JOB_STRIDE,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
		} );
		device.queue.writeBuffer( args, 0, nextArgs );
		device.queue.writeBuffer( jobs, 0, nextJobs );
		argWords = nextArgs;
		jobWords = nextJobs;
		jobFloats = new Float32Array( jobWords.buffer );
		capacity = next;
		for ( const [draw, entry] of culled ) DeviceDraw.drawIndirect( draw, args, entry.slot * ARG_BYTES );
	}

	/*
	================
	compactTables

	entry's compact tables for its draw's capacity; the draw rebinds to
	them (its bundles re-record once).
	================
	*/
	function compactTables( draw: DeviceDraw, entry: Culled ) {
		const meta = registry.metadata.get( draw )!;
		const rows = draw.instanceCapacity;
		if ( entry.capacity >= rows && entry.capacity ) return;
		retire( entry.compact );
		if ( entry.states ) retire( entry.states );
		entry.capacity = rows;
		entry.compact = table( "instance-cull-compact", rows * INSTANCE_ROW_BYTES );
		entry.states = meta.rowStates ? table( "instance-cull-states", rows * STATE_BYTES ) : null;
		entry.binding = null;
		meta.compacted = {
			instances: Object.freeze( { buffer: entry.compact, offset: 0, size: rows * INSTANCE_ROW_BYTES } ),
			rowStates: entry.states ?
				Object.freeze( { buffer: entry.states, offset: 0, size: rows * STATE_BYTES } ) :
				undefined
		};
		DeviceDraw.rebind( meta.selection, bindings.drawBinding( meta, draw.pipeline ) );
	}

	/*
	================
	table
	================
	*/
	function table( label: string, bytes: number ): GPUBuffer {
		return device.createBuffer( { label, size: Math.max( bytes, DUMMY_BYTES ), usage: GPUBufferUsage.STORAGE } );
	}

	/*
	================
	writeSlot

	The draw's counts into its arguments (all but the pass's instance
	count, which a draw with no rows sets to 0) and its job.
	================
	*/
	function writeSlot( draw: DeviceDraw, entry: Culled ) {
		const at = entry.slot * ARG_WORDS;
		argWords[at] = draw.indexCount;
		argWords[at + 2] = draw.firstIndex;
		argWords[at + 3] = draw.baseVertex;
		argWords[at + 4] = 0;
		device.queue.writeBuffer( args!, at * 4, argWords, at, 1 );
		device.queue.writeBuffer( args!, (at + 2) * 4, argWords, at + 2, ARG_WORDS - 2 );
		if ( !draw.instanceCount ) {
			argWords[at + ARG_INSTANCES] = 0;
			device.queue.writeBuffer( args!, (at + ARG_INSTANCES) * 4, argWords, at + ARG_INSTANCES, 1 );
		}
		const job = entry.slot * JOB_WORDS;
		jobWords[job] = draw.instanceCount;
		jobWords[job + 1] = entry.slot;
		jobWords[job + 2] = entry.states ? 1 : 0;
		jobFloats[job + 3] = entry.radius;
		device.queue.writeBuffer( jobs!, entry.slot * JOB_STRIDE, jobWords, job, JOB_BYTES / 4 );
	}

	/*
	================
	bindingOf

	entry's bind group, made again when its source tables or the arguments
	moved.
	================
	*/
	function bindingOf( draw: DeviceDraw, entry: Culled ): GPUBindGroup {
		const meta = registry.metadata.get( draw )!;
		const fresh = entry.binding && entry.boundSource === meta.instances &&
			entry.boundStates === (meta.rowStates ?? null) && entry.boundArgs === args;
		if ( fresh ) return entry.binding!;
		dummy ??= table( "instance-cull-dummy", DUMMY_BYTES );
		writtenDummy ??= table( "instance-cull-written-dummy", DUMMY_BYTES );
		entry.boundSource = meta.instances;
		entry.boundStates = meta.rowStates ?? null;
		entry.boundArgs = args;
		entry.binding = device.createBindGroup( {
			label: "instance-cull",
			layout: pipeline!.getBindGroupLayout( 0 ),
			entries: [
				{ binding: BIND_VIEW, resource: { buffer: viewBuffer! } },
				{ binding: BIND_ARGS, resource: { buffer: args! } },
				{ binding: BIND_JOB, resource: { buffer: jobs!, offset: entry.slot * JOB_STRIDE, size: JOB_BYTES } },
				{ binding: BIND_SOURCE, resource: meta.instances },
				{ binding: BIND_COMPACT, resource: { buffer: entry.compact } },
				{ binding: BIND_MATERIAL, resource: { ...meta.material, size: MATERIAL_BYTES } },
				{ binding: BIND_SOURCE_STATES, resource: meta.rowStates ?? { buffer: dummy } },
				{ binding: BIND_COMPACT_STATES, resource: { buffer: entry.states ?? writtenDummy } }
			]
		} );
		return entry.binding;
	}

	return {
		ready,
		/*
		================
		available

		Whether draws can be adopted: indirect draws and a ready pipeline.
		================
		*/
		available: () => ports.indirectDraws && !!pipeline && !failure && !disposed,
		/*
		================
		adopt

		Makes an opaque character draw GPU-culled: every row stays in its
		source table, and the main pass draws the survivors (radius: the
		model's bound at unit scale). False when it cannot be culled.
		================
		*/
		adopt( draw: DeviceDraw, radius: number ): boolean {
			if ( !pipeline || failure || disposed || draw.blended || culled.has( draw ) ) return culled.has( draw );
			if ( !Number.isFinite( radius ) || radius <= 0 ) return false;
			const slot = freeSlots.pop() ?? top++;
			if ( slot >= capacity ) grow( slot + 1 );
			const entry: Culled = {
				slot,
				radius,
				capacity: 0,
				compact: table( "instance-cull-compact", 0 ),
				states: null,
				binding: null,
				boundSource: null,
				boundStates: null,
				boundArgs: null
			};
			culled.set( draw, entry );
			compactTables( draw, entry );
			DeviceDraw.drawIndirect( draw, args, slot * ARG_BYTES );
			writeSlot( draw, entry );
			return true;
		},
		/*
		================
		refresh

		A culled draw's counts or capacity changed (updateInstances,
		updateIndices, a grown table): its compact tables and slot follow.
		================
		*/
		refresh( draw: DeviceDraw ) {
			const entry = culled.get( draw );
			if ( !entry ) return;
			compactTables( draw, entry );
			writeSlot( draw, entry );
		},
		culled: ( draw: DeviceDraw ) => culled.has( draw ),
		/*
		================
		view

		The frame's frustum and the water mirror's (or null).
		================
		*/
		view( main: Float64Array, mirror: Float64Array | null ) {
			writePlanes( view, 0, main );
			if ( mirror ) writePlanes( view, PLANES * 4, mirror );
			else view.fill( 0, PLANES * 4, PLANES * 8 );
			viewWords[PLANES * 8] = mirror ? 1 : 0;
			viewSet = true;
		},
		/*
		================
		encode

		One workgroup a culled draw with rows, every frame: the rows move
		on the GPU (placement and socket passes) as well as with the view.
		Runs after those passes.
		================
		*/
		encode( encoder: GPUCommandEncoder, timing?: GpuTimingFrame ) {
			if ( disposed || !viewSet || !culled.size || !pipeline ) return;
			viewBuffer ??= device.createBuffer( {
				label: "instance-cull-view",
				size: VIEW_FLOATS * 4,
				usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
			} );
			device.queue.writeBuffer( viewBuffer, 0, view );
			const pass = encoder.beginComputePass( {
				label: "instance-cull",
				timestampWrites: timing?.pass( "instance-cull" )
			} );
			pass.setPipeline( pipeline );
			for ( const [draw, entry] of culled ) {
				if ( !draw.instanceCount ) continue;
				pass.setBindGroup( 0, bindingOf( draw, entry ) );
				pass.dispatchWorkgroups( 1 );
				dispatches++;
			}
			pass.end();
		},
		/*
		================
		forget

		A released draw gives back its slot and compact tables.
		================
		*/
		forget( draw: DeviceDraw ) {
			const entry = culled.get( draw );
			if ( !entry ) return;
			culled.delete( draw );
			retire( entry.compact );
			if ( entry.states ) retire( entry.states );
			const meta = registry.metadata.get( draw );
			if ( meta ) meta.compacted = undefined;
			freeSlots.push( entry.slot );
		},
		stats: () => ({ draws: culled.size, slots: capacity, dispatches, failure }),
		/*
		================
		dispose
		================
		*/
		dispose() {
			disposed = true;
			for ( const entry of culled.values() ) {
				entry.compact.destroy();
				entry.states?.destroy();
			}
			culled.clear();
			for ( const buffer of [ args, jobs, viewBuffer, dummy, writtenDummy ] ) buffer?.destroy();
			args =
				jobs =
				viewBuffer =
				dummy =
				writtenDummy =
					null;
		}
	};
}

export type InstanceCull = ReturnType<typeof createInstanceCull>;
