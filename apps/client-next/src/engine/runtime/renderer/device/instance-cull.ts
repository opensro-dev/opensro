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
- its instance table (the source): every row, written as before by the
  CPU, the placement pass and the socket scatter, in the geometry's
  instance slabs (or a buffer of its own);
- a compact table of the same capacity, and a compact row-state table for
  a rowStates draw, ranges of this owner's compact slabs: the main pass
  binds these (DrawMeta compacted, geometry-bindings.ts);
- a slot of the indirect arguments: indexCount, firstIndex and baseVertex
  from the CPU, the instance count from this pass, firstInstance always 0
  (no indirect-first-instance feature is needed: the survivors are packed
  from the compact table's first row);
- a job descriptor: its row count, slot, radius, palette stride and the
  vec4 offsets of its four tables inside their buffers.

Draws whose tables share the same four buffers form an arena: one bind
group over the whole buffers, and one dispatch of one workgroup a job.
Each workgroup tests its job's rows' spheres (the row matrix's origin,
the model's radius scaled by the row's largest axis) against the view and
the water mirror (the union, as object-cull.ts), and copies each survivor
into the next compact row. A skinned row whose palette offset came from
its row index (material skin.x > 0) takes that offset explicitly, so it
still reads its own palette from its new place. The count is the
workgroup's, written once: no reset pass.

The descriptors persist: they are written again only when a draw comes,
goes, changes its count or its tables move, so a frame costs the view
upload and one dispatch an arena. A dispatch's workgroups write disjoint
rows and argument slots, so nothing orders them; one dispatch a frame per
arena, not one a draw, is what keeps the pass from serializing on the
shared arguments buffer (2.3 ms for about 400 draws in a busy crowd).

Order: the atomic packs survivors in any order. Only opaque draws are
culled (adopt refuses a blended one), so the order changes no pixel.
Shadows and picking keep reading the source table.

Placement from the actor table: a culled draw whose rows map to actor
slots (actors, written only when the batch's rows change) takes each
row's world matrix from the persistent actor records (actor-table.ts,
ACTOR_WORLD) inside this pass, into its source row (which shadows read)
and its compact row. The character renderer then sends no per-draw
placement (placement-pass.ts) for it: the actor's record, uploaded once
for every system that reads it, is the one copy of its placement. A row
whose actor has a socket job (ACTOR_JOB) keeps the matrix the socket
pass scattered into it this frame.

===========================================================================
*/
import type { GpuTimingFrame } from "../internal/gpu-contract";
import { bindingOffsetAlignment, createBufferSlabs, type BufferSlice } from "./buffer-slabs";
import { DeviceDraw } from "./device-draw";
import { writePlanes } from "./index-cull";
import type { GeometryBindings } from "./geometry-bindings";
import type { Binding, DrawRegistry } from "./geometry-types";
import { destroyNow, type Retire } from "./retirement";
import { INSTANCE_ROW_BYTES, ROW_STATE_FLOATS } from "@/engine/foundation/rendering/geometry-instances";
import {
	ACTOR_JOB,
	ACTOR_RECORD_VEC4S,
	ACTOR_WORLD,
	NO_ACTOR_SLOT
} from "@/engine/foundation/rendering/actor-scene-layout";

// drawIndexedIndirect's five words.
const ARG_WORDS = 5;
const ARG_BYTES = ARG_WORDS * 4;
const ARG_INSTANCES = 1;
const MIN_SLOTS = 64;
// A job descriptor's words (the shader's Job) and where each field sits.
const JOB_WORDS = 16;
const JOB_BYTES = JOB_WORDS * 4;
const JOB_ROWS = 0;
const JOB_SLOT = 1;
const JOB_STATES = 2;
const JOB_RADIUS = 3;
const JOB_SOURCE = 4;
const JOB_COMPACT = 5;
const JOB_SOURCE_STATES = 6;
const JOB_COMPACT_STATES = 7;
const JOB_SKIN = 8;
// The first word of the draw's row-to-actor-slot table, and 1 when the
// table holds this frame's rows (placement from the actor table).
const JOB_ACTORS = 9;
const JOB_PLACED = 10;
const MIN_JOBS = 64;
// Table offsets travel in vec4s.
const VEC4_BYTES = 16;
// Six view planes, six mirror planes and a flags vec4.
const PLANES = 6;
const VIEW_FLOATS = 13 * 4;
const WORKGROUP = 64;
const CULL_EPSILON = 1;
// A row's matrix vec4s; a record's world vec4 and its job word's vec4
// and lane; a slot word's bytes.
const MATRIX_VEC4S = 4;
const WORLD_VEC4 = ACTOR_WORLD / 4;
const JOB_VEC4 = Math.floor( ACTOR_JOB / 4 );
const JOB_LANE = ACTOR_JOB % 4;
const SLOT_BYTES = 4;
// A row's vec4s, and a row state's.
const ROW_VEC4S = INSTANCE_ROW_BYTES / VEC4_BYTES;
const STATE_VEC4S = ROW_STATE_FLOATS / 4;
const STATE_BYTES = ROW_STATE_FLOATS * 4;
// The bindings.
const BIND_VIEW = 0;
const BIND_ARGS = 1;
const BIND_JOBS = 2;
const BIND_SOURCE = 3;
const BIND_COMPACT = 4;
const BIND_SOURCE_STATES = 5;
const BIND_COMPACT_STATES = 6;
const BIND_ACTORS = 7;
const BIND_ROW_ACTORS = 8;
// Placeholder row states for an arena without them: one read, one written.
// A pass may not bind one buffer as both (a writable usage beside another).
const DUMMY_BYTES = 256;

const shader = /* wgsl */ `
struct View { planes: array<vec4f, 12>, flags: vec4u }
struct Job {
	rows: u32, slot: u32, states: u32, radius: f32,
	source: u32, compact: u32, sourceStates: u32, compactStates: u32,
	skin: f32, actors: u32, placed: u32, reserved: array<u32, 5>,
}
@group(0) @binding(${BIND_VIEW}) var<uniform> view: View;
@group(0) @binding(${BIND_ARGS}) var<storage, read_write> args: array<u32>;
@group(0) @binding(${BIND_JOBS}) var<storage, read> jobs: array<Job>;
@group(0) @binding(${BIND_SOURCE}) var<storage, read_write> source: array<vec4f>;
@group(0) @binding(${BIND_COMPACT}) var<storage, read_write> compact: array<vec4f>;
@group(0) @binding(${BIND_SOURCE_STATES}) var<storage, read> sourceStates: array<vec4f>;
@group(0) @binding(${BIND_COMPACT_STATES}) var<storage, read_write> compactStates: array<vec4f>;
@group(0) @binding(${BIND_ACTORS}) var<storage, read> actors: array<vec4f>;
@group(0) @binding(${BIND_ROW_ACTORS}) var<storage, read> rowActors: array<u32>;
var<workgroup> survivors: atomic<u32>;

// The row's world from its actor's record (unless a socket job placed it).
fn place(job: Job, row: u32) {
	if (job.placed == 0u) { return; }
	let slot = rowActors[job.actors + row];
	if (slot == ${NO_ACTOR_SLOT >>> 0}u) { return; }
	let record = slot * ${ACTOR_RECORD_VEC4S}u;
	if (actors[record + ${JOB_VEC4}u][${JOB_LANE}] >= 0.0) { return; }
	let at = job.source + row * ${ROW_VEC4S}u;
	for (var k = 0u; k < ${MATRIX_VEC4S}u; k++) { source[at + k] = actors[record + ${WORLD_VEC4}u + k]; }
}

// As object-cull.ts: a sum against zero (Dawn's HLSL on AMD mis-evaluates
// the negated form).
fn inside(first: u32, sphere: vec4f) -> bool {
	for (var i = 0u; i < ${PLANES}u; i++) {
		let plane = view.planes[first + i];
		if (dot(plane.xyz, sphere.xyz) + plane.w + sphere.w + ${CULL_EPSILON.toFixed( 1 )} < 0.0) { return false; }
	}
	return true;
}

fn rowSphere(job: Job, row: u32) -> vec4f {
	let at = job.source + row * ${ROW_VEC4S}u;
	let scale = max(length(source[at].xyz), max(length(source[at + 1u].xyz), length(source[at + 2u].xyz)));
	return vec4f(source[at + 3u].xyz, job.radius * scale);
}

fn copyRow(job: Job, row: u32, to: u32) {
	let at = job.source + row * ${ROW_VEC4S}u;
	let into = job.compact + to * ${ROW_VEC4S}u;
	for (var k = 0u; k < ${ROW_VEC4S}u; k++) { compact[into + k] = source[at + k]; }
	// The vertex shader's palette base: row x skin.x unless explicit (z > 0).
	if (job.skin > 0.0 && source[at + 4u].z <= 0.0) {
		compact[into + 4u].y = f32(row) * job.skin;
		compact[into + 4u].z = 1.0;
	}
	if (job.states == 0u) { return; }
	let readAt = job.sourceStates + row * ${STATE_VEC4S}u;
	let intoStates = job.compactStates + to * ${STATE_VEC4S}u;
	for (var k = 0u; k < ${STATE_VEC4S}u; k++) { compactStates[intoStates + k] = sourceStates[readAt + k]; }
}

@compute @workgroup_size(${WORKGROUP})
fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
	let job = jobs[group.x];
	if (lane == 0u) { atomicStore(&survivors, 0u); }
	workgroupBarrier();
	for (var row = lane; row < job.rows; row += ${WORKGROUP}u) {
		place(job, row);
		let sphere = rowSphere(job, row);
		var visible = inside(0u, sphere);
		if (!visible && view.flags.x != 0u) { visible = inside(${PLANES}u, sphere); }
		if (visible) { copyRow(job, row, atomicAdd(&survivors, 1u)); }
	}
	workgroupBarrier();
	if (lane == 0u) { args[job.slot * ${ARG_WORDS}u + ${ARG_INSTANCES}u] = atomicLoad(&survivors); }
}
`;

/*
================
Culled

One culled draw: its slot, radius and palette stride, its compact
ranges (their row capacity), the source tables its job last named, and
its row-to-actor-slot table: the rows' slots as last written (mapped,
the batch's revision of them), and whether every row has one (placed).
================
*/
type Culled = {
	draw: DeviceDraw;
	slot: number;
	radius: number;
	skin: number;
	capacity: number;
	compact: BufferSlice | null;
	states: BufferSlice | null;
	source: Binding | null;
	sourceStates: Binding | null;
	actors: BufferSlice | null;
	mapped: Int32Array | null;
	revision: number;
	placed: boolean;
};

/*
================
Arena

Culled draws whose four tables share buffers: their jobs sit from base,
and one bind group and one dispatch serve them all.
================
*/
type Arena = {
	members: Culled[];
	base: number;
	binding: GPUBindGroup;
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
	const compactSlabs = createBufferSlabs( device, "instance-cull-compact", GPUBufferUsage.STORAGE, retire );
	const stateSlabs = createBufferSlabs( device, "instance-cull-states", GPUBufferUsage.STORAGE, retire );
	const actorSlabs = createBufferSlabs(
		device,
		"instance-cull-actors",
		GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
		retire
	);
	// The actor table the arenas were bound over (the device's, regrown).
	let actorTable: GPUBuffer | null = null;
	const bufferIds = new WeakMap<GPUBuffer, number>();
	let capacity = 0, top = 0, args: GPUBuffer | null = null, argWords = new Uint32Array( 0 );
	let jobs: GPUBuffer | null = null, jobCapacity = 0, jobWords = new Uint32Array( 0 );
	let jobFloats = new Float32Array( 0 ), arenas: Arena[] = [], jobTop = 0;
	let arenasDirty = true, jobsDirty = true, nextBufferId = 1;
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

	Arguments for need slots; every culled draw re-points at the new
	arguments (its bundles re-record once), and the arenas rebind.
	================
	*/
	function grow( need: number ) {
		let next = Math.max( MIN_SLOTS, capacity );
		while ( next < need ) next *= 2;
		const nextArgs = new Uint32Array( next * ARG_WORDS );
		nextArgs.set( argWords );
		if ( args ) retire( args );
		args = device.createBuffer( {
			label: "instance-cull-arguments",
			size: next * ARG_BYTES,
			usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
		} );
		device.queue.writeBuffer( args, 0, nextArgs );
		argWords = nextArgs;
		capacity = next;
		arenasDirty = true;
		for ( const [draw, entry] of culled ) DeviceDraw.drawIndirect( draw, args, entry.slot * ARG_BYTES );
	}

	/*
	================
	compactTables

	entry's compact ranges for its draw's capacity; the draw rebinds to
	them (its bundles re-record once) and the arenas regroup.
	================
	*/
	function compactTables( draw: DeviceDraw, entry: Culled ) {
		const meta = registry.metadata.get( draw )!;
		const rows = Math.max( 1, draw.instanceCapacity );
		if ( entry.compact && entry.capacity >= rows ) return;
		if ( entry.compact ) retire( entry.compact );
		if ( entry.states ) retire( entry.states );
		if ( entry.actors ) retire( entry.actors );
		entry.capacity = rows;
		entry.compact = compactSlabs.allocate( rows * INSTANCE_ROW_BYTES );
		entry.states = meta.rowStates ? stateSlabs.allocate( rows * STATE_BYTES ) : null;
		entry.actors = actorSlabs.allocate( rows * SLOT_BYTES );
		unmap( entry );
		meta.compacted = { instances: entry.compact.binding, rowStates: entry.states?.binding };
		DeviceDraw.rebind( meta.selection, bindings.drawBinding( meta, draw.pipeline ) );
		arenasDirty = true;
	}

	/*
	================
	writeSlot

	The draw's counts into its arguments (all but the pass's instance
	count, which a draw with no rows sets to 0); its job follows.
	================
	*/
	function writeSlot( draw: DeviceDraw, entry: Culled ) {
		const at = entry.slot * ARG_WORDS;
		const indexChanged = argWords[at] !== draw.indexCount;
		const rangeChanged = argWords[at + 2] !== draw.firstIndex || argWords[at + 3] !== (draw.baseVertex >>> 0);
		argWords[at] = draw.indexCount;
		argWords[at + 2] = draw.firstIndex;
		argWords[at + 3] = draw.baseVertex;
		argWords[at + 4] = 0;
		if ( indexChanged ) device.queue.writeBuffer( args!, at * 4, argWords, at, 1 );
		if ( rangeChanged ) device.queue.writeBuffer( args!, (at + 2) * 4, argWords, at + 2, ARG_WORDS - 2 );
		if ( !draw.instanceCount ) {
			argWords[at + ARG_INSTANCES] = 0;
			device.queue.writeBuffer( args!, (at + ARG_INSTANCES) * 4, argWords, at + ARG_INSTANCES, 1 );
		}
		jobsDirty = true;
	}

	/*
	================
	bufferId

	A stable number for buffer, the arenas' grouping key.
	================
	*/
	function bufferId( buffer: GPUBuffer | undefined ): number {
		if ( !buffer ) return 0;
		let id = bufferIds.get( buffer );
		if ( id === undefined ) bufferIds.set( buffer, id = nextBufferId++ );
		return id;
	}

	/*
	================
	noteMoves

	Whether a culled draw's source tables moved since its job named them
	(a grown table, a new slab range): its arena changes.
	================
	*/
	function noteMoves() {
		for ( const entry of culled.values() ) {
			const meta = registry.metadata.get( entry.draw )!;
			if ( entry.source === meta.instances && entry.sourceStates === (meta.rowStates ?? null) ) continue;
			arenasDirty = true;
			return;
		}
	}

	/*
	================
	arenaKey

	entry's four buffers as one key; entry's job takes its current sources.
	================
	*/
	function arenaKey( entry: Culled ): string {
		const meta = registry.metadata.get( entry.draw )!;
		entry.source = meta.instances;
		entry.sourceStates = meta.rowStates ?? null;
		const states = entry.states ? entry.sourceStates?.buffer : undefined;
		return `${bufferId( entry.source.buffer )}:${bufferId( states )}:` +
			`${bufferId( entry.compact!.binding.buffer )}:${bufferId( entry.states?.binding.buffer )}:` +
			`${bufferId( entry.actors!.binding.buffer )}`;
	}

	/*
	================
	arenaBinding

	One bind group over an arena's whole buffers and its jobs' range.
	================
	*/
	function arenaBinding( first: Culled, base: number, count: number ): GPUBindGroup {
		dummy ??= table( "instance-cull-dummy" );
		writtenDummy ??= table( "instance-cull-written-dummy" );
		const sourceStates = first.states ? first.sourceStates?.buffer : undefined;
		return device.createBindGroup( {
			label: "instance-cull",
			layout: pipeline!.getBindGroupLayout( 0 ),
			entries: [
				{ binding: BIND_VIEW, resource: { buffer: viewBuffer! } },
				{ binding: BIND_ARGS, resource: { buffer: args! } },
				{ binding: BIND_JOBS, resource: { buffer: jobs!, offset: base * JOB_BYTES, size: count * JOB_BYTES } },
				{ binding: BIND_SOURCE, resource: { buffer: first.source!.buffer } },
				{ binding: BIND_COMPACT, resource: { buffer: first.compact!.binding.buffer } },
				{ binding: BIND_SOURCE_STATES, resource: { buffer: sourceStates ?? dummy } },
				{ binding: BIND_COMPACT_STATES, resource: { buffer: first.states?.binding.buffer ?? writtenDummy } },
				{ binding: BIND_ACTORS, resource: { buffer: actorTable ?? dummy } },
				{ binding: BIND_ROW_ACTORS, resource: { buffer: first.actors!.binding.buffer } }
			]
		} );
	}

	/*
	================
	table
	================
	*/
	function table( label: string ): GPUBuffer {
		return device.createBuffer( { label, size: DUMMY_BYTES, usage: GPUBufferUsage.STORAGE } );
	}

	/*
	================
	growJobs

	The descriptor buffer for need jobs; the arenas rebind after.
	================
	*/
	function growJobs( need: number ) {
		if ( jobs && jobCapacity >= need ) return;
		let next = Math.max( MIN_JOBS, jobCapacity );
		while ( next < need ) next *= 2;
		if ( jobs ) retire( jobs );
		jobs = device.createBuffer( {
			label: "instance-cull-jobs",
			size: next * JOB_BYTES,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
		} );
		jobWords = new Uint32Array( next * JOB_WORDS );
		jobFloats = new Float32Array( jobWords.buffer );
		jobCapacity = next;
	}

	/*
	================
	arrange

	Groups the culled draws into arenas, lays their jobs out (each arena's
	first job on a binding offset) and binds each arena once.
	================
	*/
	function arrange() {
		const groups = new Map<string, Culled[]>();
		for ( const entry of culled.values() ) {
			const key = arenaKey( entry ), members = groups.get( key );
			if ( members ) members.push( entry );
			else groups.set( key, [ entry ] );
		}
		const align = bindingOffsetAlignment( device ) / JOB_BYTES, bases: number[] = [];
		jobTop = 0;
		for ( const members of groups.values() ) {
			bases.push( jobTop );
			jobTop = Math.ceil( (jobTop + members.length) / align ) * align;
		}
		growJobs( jobTop );
		arenas = [ ...groups.values() ].map( ( members, i ) => ({
			members,
			base: bases[i]!,
			binding: arenaBinding( members[0]!, bases[i]!, members.length )
		}) );
		arenasDirty = false;
		jobsDirty = true;
	}

	/*
	================
	writeJob

	entry's descriptor at job: its rows, slot, radius, palette stride and
	its tables' vec4 offsets.
	================
	*/
	function writeJob( job: number, entry: Culled ) {
		const at = job * JOB_WORDS;
		jobWords[at + JOB_ROWS] = entry.draw.instanceCount;
		jobWords[at + JOB_SLOT] = entry.slot;
		jobWords[at + JOB_STATES] = entry.states && entry.sourceStates ? 1 : 0;
		jobFloats[at + JOB_RADIUS] = entry.radius;
		jobWords[at + JOB_SOURCE] = entry.source!.offset / VEC4_BYTES;
		jobWords[at + JOB_COMPACT] = entry.compact!.binding.offset / VEC4_BYTES;
		jobWords[at + JOB_SOURCE_STATES] = (entry.sourceStates?.offset ?? 0) / VEC4_BYTES;
		jobWords[at + JOB_COMPACT_STATES] = (entry.states?.binding.offset ?? 0) / VEC4_BYTES;
		jobFloats[at + JOB_SKIN] = entry.skin;
		jobWords[at + JOB_ACTORS] = entry.actors!.binding.offset / SLOT_BYTES;
		jobWords[at + JOB_PLACED] = entry.mapped && actorTable ? 1 : 0;
	}

	/*
	================
	unmap

	entry's row-to-actor table holds nothing: its rows keep their source
	matrices until the renderer maps them again.
	================
	*/
	function unmap( entry: Culled ) {
		entry.mapped = null;
		entry.revision = -1;
		entry.placed = false;
		jobsDirty = true;
	}

	/*
	================
	writeActors

	entry's rows' actor slots into its table, and whether every row has
	one.
	================
	*/
	function writeActors( entry: Culled, slots: Int32Array, revision: number ) {
		const binding = entry.actors!.binding;
		device.queue.writeBuffer( binding.buffer, binding.offset, slots.buffer, slots.byteOffset, slots.byteLength );
		entry.mapped = slots;
		entry.revision = revision;
		entry.placed = slots.every( slot => slot !== NO_ACTOR_SLOT );
		jobsDirty = true;
	}

	/*
	================
	writeJobs

	Every arena's descriptors, one upload.
	================
	*/
	function writeJobs() {
		for ( const arena of arenas ) arena.members.forEach( ( entry, i ) => writeJob( arena.base + i, entry ) );
		device.queue.writeBuffer( jobs!, 0, jobWords, 0, jobTop * JOB_WORDS );
		jobsDirty = false;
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
				draw,
				slot,
				radius,
				skin: registry.metadata.get( draw )!.paletteStride,
				capacity: 0,
				compact: null,
				states: null,
				source: null,
				sourceStates: null,
				actors: null,
				mapped: null,
				revision: -1,
				placed: false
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
		updateIndices, a grown table): its compact ranges and slot follow.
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
		actors

		The culled draw's rows' actor slots (NO_ACTOR_SLOT: a row placed
		from its source table), at the batch's revision of them: written
		only when the revision or the rows' storage changes. True when this
		pass places every row from the actor table, so the renderer sends
		no placement of its own.
		================
		*/
		actors( draw: DeviceDraw, slots: Int32Array, revision: number ): boolean {
			const entry = culled.get( draw );
			if ( !entry || !entry.actors || slots.length > entry.capacity ) return false;
			if ( entry.mapped !== slots || entry.revision !== revision ) writeActors( entry, slots, revision );
			return entry.placed && !!actorTable;
		},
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

		One dispatch an arena, one workgroup a culled draw, every frame: the
		rows move on the GPU (placement and socket passes, and the actor
		table's worlds, actors: the device's table this frame) as well as
		with the view. Runs after those passes.
		================
		*/
		encode( encoder: GPUCommandEncoder, timing?: GpuTimingFrame, actors: GPUBuffer | null = null ) {
			if ( disposed || !viewSet || !culled.size || !pipeline ) return;
			if ( actors !== actorTable ) {
				actorTable = actors;
				arenasDirty = true;
			}
			viewBuffer ??= device.createBuffer( {
				label: "instance-cull-view",
				size: VIEW_FLOATS * 4,
				usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
			} );
			device.queue.writeBuffer( viewBuffer, 0, view );
			if ( !arenasDirty ) noteMoves();
			if ( arenasDirty ) arrange();
			if ( jobsDirty ) writeJobs();
			const pass = encoder.beginComputePass( {
				label: "instance-cull",
				timestampWrites: timing?.pass( "instance-cull" )
			} );
			pass.setPipeline( pipeline );
			for ( const arena of arenas ) {
				pass.setBindGroup( 0, arena.binding );
				pass.dispatchWorkgroups( arena.members.length );
				dispatches++;
			}
			pass.end();
		},
		/*
		================
		forget

		A released draw gives back its slot and compact ranges.
		================
		*/
		forget( draw: DeviceDraw ) {
			const entry = culled.get( draw );
			if ( !entry ) return;
			culled.delete( draw );
			if ( entry.compact ) retire( entry.compact );
			if ( entry.states ) retire( entry.states );
			if ( entry.actors ) retire( entry.actors );
			const meta = registry.metadata.get( draw );
			if ( meta ) meta.compacted = undefined;
			freeSlots.push( entry.slot );
			arenasDirty = true;
		},
		stats: () => ({ draws: culled.size, slots: capacity, dispatches, arenas: arenas.length, failure }),
		/*
		================
		dispose
		================
		*/
		dispose() {
			disposed = true;
			culled.clear();
			arenas = [];
			compactSlabs.dispose();
			stateSlabs.dispose();
			actorSlabs.dispose();
			actorTable = null;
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
