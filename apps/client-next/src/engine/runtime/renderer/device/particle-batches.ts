/*
===========================================================================

particle-batches.ts - the particle pass's dispatches over an arena

Partitions an arena's streams by material store and per-pass device
limits, without dropping a stream or an update when a batch reaches one.
Each batch stages its streams' changed records and frame parameters on a
fresh input page, copies them into the resident records, overwrites the
actor rows the GPU transforms give this frame, and dispatches once over
the arena output. CPU tick records retain their dirty-range contract:
ordered staging copies update resident records before each dispatch. A
graph stream's rows take their records from their graph instances'
state (particle-graphs.ts), copied on the GPU after the staged ones.

A retained stream (a graph stream whose rows name their graph frames,
particle-graph-frames.ts) is dispatched from its retained batch instead:
one a material store of the arena, whose dispatch descriptors, parameters
and actor rows stay resident (particle-resident.ts). A frame with the
batch's membership is persistent: a frame where the same members present
uploads only the frames whose rows the CPU rewrote and keeps the layout;
a stream joining, leaving (released, or a frame without it) or a table
moving lays the batch out again. Its records take the same staged and graph copies. A retained
stream past what one retained pass holds goes to the staged batches,
which draw it alike.

===========================================================================
*/
import {
	ACTOR_FOLLOW,
	ACTOR_PALETTE,
	PARTICLE_ACTOR,
	PARTICLE_RECORD
} from "@/engine/foundation/animation/particle-records";
import type { GpuWork } from "@/engine/foundation/rendering/gpu-work";
import type { GpuTimingFrame, SocketChannel } from "../internal/gpu-contract";
import type { ParticleArenas } from "./particle-arenas";
import type { ParticleGraphDevice, RecordCopy } from "./particle-graphs";
import {
	type Arena,
	GROUP_BYTES,
	GROUP_WORDS,
	type GraphCopied,
	INSTANCE_BYTES,
	type Output,
	type Page,
	PALETTE_BYTES,
	PARAMS_FLOATS,
	RECORD_BYTES,
	type Stream,
	streamSize,
	VEC4_FLOATS,
	WORD_BYTES,
	WORD_TABLE,
	WORKGROUP
} from "./particle-layout";
import type { createParticleMaterials, MaterialStore } from "./particle-materials";
import type { ParticlePages } from "./particle-pages";
import { createResidentStore, type ResidentStore } from "./particle-resident";
import type { Retire } from "./retirement";

// A page's staging buffers: dirty records, then the frame.
// A graph row's copy memory that matches no instance.
const NOT_COPIED = -1;
const PAGE_RECORDS = 0;
const PAGE_FRAME = 1;

/*
================
MatrixTarget

Where a GPU matrix copy lands: a byte offset of buffer, on encoder.
================
*/
export type MatrixTarget = { encoder: GPUCommandEncoder; buffer: GPUBuffer; offset: number; };

/*
================
ParticleSources

How the pass reaches this frame's GPU transforms (geometry.ts): a socket
job's composed world and a GPU skin palette's matrix, each copied to
target; false when the job or palette has none this frame.
================
*/
export type ParticleSources = {
	world: ( channel: SocketChannel, job: number, target: MatrixTarget ) => boolean;
	palette: ( source: Float32Array, matrix: number, target: MatrixTarget ) => boolean;
};

/*
================
BatchPorts
================
*/
export type BatchPorts = {
	device: GPUDevice;
	work: GpuWork | undefined;
	storageLimit: number;
	groupLimit: number;
	arenas: ParticleArenas;
	pages: ParticlePages;
	materials: ReturnType<typeof createParticleMaterials>;
	graphs: ParticleGraphDevice;
	pipeline: () => GPUComputePipeline;
	retire: Retire;
};

/*
================
BatchFrame

The batch being staged: its encoder, page, output and cursors.
================
*/
type BatchFrame = {
	encoder: GPUCommandEncoder;
	page: Page;
	target: Output;
	dirtySlot: number;
	group: number;
	at: number;
};

/*
================
RetainedBatch

An arena's retained streams of one material store, a persistent
membership: a stream joins when it first presents, and leaves when it is
released or a frame passes without it presenting. The batch keeps its
resident descriptors and frames, as last laid out, and the binding over
the buffers it was made with.
================
*/
type RetainedBatch = {
	readonly arena: Arena;
	readonly materials: MaterialStore | undefined;
	readonly store: ResidentStore;
	readonly streams: Stream[];
	// The members' dispatch groups, frame floats and slots.
	groups: number;
	floats: number;
	slots: number;
	// Membership or a table moved since the last layout.
	layoutDirty: boolean;
	// The material packs the layout saw (particle-materials.ts packs).
	packs: number;
	// Members presented this frame, and those whose frame changed.
	shown: number;
	readonly dirty: Stream[];
	binding: GPUBindGroup | undefined;
	bound: readonly GPUBuffer[];
};

/*
================
groupsOf
================
*/
function groupsOf( stream: Stream ): number {
	return Math.ceil( streamSize( stream ) / WORKGROUP );
}

/*
================
createParticleBatches
================
*/
export function createParticleBatches( ports: BatchPorts ) {
	const device = ports.device, batch: Stream[] = [];
	let sources: ParticleSources | undefined, dispatches = 0, slots = 0;
	const gpuTarget: MatrixTarget = { encoder: undefined!, buffer: undefined!, offset: 0 };
	const recordCopy: RecordCopy = { id: 0, emitter: 0, slots: 0, target: undefined!, offset: 0 };
	const staged: BatchFrame = {
		encoder: undefined!,
		page: undefined!,
		target: undefined!,
		dirtySlot: 0,
		group: 0,
		at: 0
	};
	// A partition's running totals: its groups, frame bytes and store.
	let groups = 0, frameBytes = 0, store: MaterialStore | undefined;

	/*
	================
	copyRun

	The stream's changed slots [s, run) staged at the batch's dirty slot and
	copied into its resident records.
	================
	*/
	function copyRun( stream: Stream, s: number, run: number ) {
		const page = staged.page, at = staged.dirtySlot;
		page.records.set( stream.records.subarray( s * PARTICLE_RECORD, run * PARTICLE_RECORD ), at * PARTICLE_RECORD );
		const into = (stream.outputStart + s) * RECORD_BYTES;
		staged.encoder.copyBufferToBuffer(
			page.buffers[PAGE_RECORDS]!,
			at * RECORD_BYTES,
			staged.target.records,
			into,
			(run - s) * RECORD_BYTES
		);
		stream.changed.fill( 0, s, run );
		staged.dirtySlot += run - s;
	}

	/*
	================
	uploadChanged

	Each run of the stream's changed slots.
	================
	*/
	function uploadChanged( stream: Stream ) {
		const end = stream.dirtyEnd;
		for ( let s = stream.dirtyStart; s < end; s++ ) {
			if ( !stream.changed[s] ) continue;
			let run = s;
			while ( run < end && stream.changed[run] ) run++;
			copyRun( stream, s, run );
			s = run;
		}
		stream.dirtyStart = streamSize( stream );
		stream.dirtyEnd = 0;
	}

	/*
	================
	copyRow

	Actor row r's follow from its socket job's composed world and its
	emitter palette from its GPU skin palette.
	================
	*/
	function copyRow( stream: Stream, r: number ) {
		const rows = stream.gpuRows!, row = (staged.at + PARAMS_FLOATS + r * PARTICLE_ACTOR) * WORD_BYTES;
		gpuTarget.offset = row + ACTOR_FOLLOW * WORD_BYTES;
		if ( rows.channel && rows.follows[r]! >= 0 ) sources!.world( rows.channel, rows.follows[r]!, gpuTarget );
		gpuTarget.offset = row + ACTOR_PALETTE * WORD_BYTES;
		if ( rows.palette && rows.palettes[r]! >= 0 ) sources!.palette( rows.palette, rows.palettes[r]!, gpuTarget );
	}

	/*
	================
	copyGpuRows

	Over the stream's actor rows in the page's frame: this frame's GPU
	transforms, after the writes that staged the CPU's.
	================
	*/
	function copyGpuRows( stream: Stream ) {
		const rows = stream.gpuRows;
		if ( !rows || !sources || (!rows.channel && !rows.palette) ) return;
		gpuTarget.encoder = staged.encoder;
		gpuTarget.buffer = staged.page.buffers[PAGE_FRAME]!;
		for ( let r = 0; r < stream.rows; r++ ) copyRow( stream, r );
	}

	/*
	================
	graphCopied

	The stream's copy memory, forgotten when its rows or its resident place
	changed: every row then copies again.
	================
	*/
	function graphCopied( stream: Stream ): GraphCopied {
		let copied = stream.graphCopied;
		if ( copied?.ids.length !== stream.rows ) {
			copied = stream.graphCopied = {
				ids: new Int32Array( stream.rows ),
				revisions: new Float64Array( stream.rows ),
				start: -1,
				target: undefined
			};
		}
		if ( copied.start === stream.outputStart && copied.target === staged.target.records ) return copied;
		copied.ids.fill( NOT_COPIED );
		copied.start = stream.outputStart;
		copied.target = staged.target.records;
		return copied;
	}

	/*
	================
	copyGraphRows

	Each graph row's records from its instance's state into the stream's
	resident records, after the staged CPU records. A row copies only when
	its instance stepped since (its revision) or another took the row:
	records change on a tick, a few times a second, not every frame.
	================
	*/
	function copyGraphRows( stream: Stream ) {
		const rows = stream.graphRows;
		if ( !rows ) return;
		const copied = graphCopied( stream );
		recordCopy.emitter = rows.emitter;
		recordCopy.slots = stream.slots;
		recordCopy.target = staged.target.records;
		for ( let r = 0; r < stream.rows; r++ ) {
			const id = rows.instances[r]!, revision = ports.graphs.revision( id );
			// A row without an instance had its records hidden: copy again.
			if ( id < 0 ) copied.ids[r] = NOT_COPIED;
			if ( id < 0 || (copied.ids[r] === id && copied.revisions[r] === revision) ) continue;
			recordCopy.id = id;
			recordCopy.offset = (stream.outputStart + r * stream.slots) * RECORD_BYTES;
			if ( !ports.graphs.copyRecords( staged.encoder, recordCopy ) ) continue;
			copied.ids[r] = id;
			copied.revisions[r] = revision;
		}
	}

	/*
	================
	initialize

	One initial copy preserves the draw's untouched hidden fields; nothing
	is copied back.
	================
	*/
	function initialize( stream: Stream ) {
		if ( stream.initialized ) return;
		const size = streamSize( stream ), encoder = staged.encoder, target = staged.target;
		encoder.copyBufferToBuffer(
			stream.instances,
			0,
			target.instances,
			stream.outputStart * INSTANCE_BYTES,
			size * INSTANCE_BYTES
		);
		encoder.copyBufferToBuffer(
			stream.bones,
			0,
			target.bones,
			stream.outputStart * PALETTE_BYTES,
			size * PALETTE_BYTES
		);
		stream.initialized = true;
	}

	/*
	================
	stage

	The stream's records, frame, GPU rows, table and dispatch groups.
	================
	*/
	function stage( stream: Stream ) {
		const page = staged.page, size = streamSize( stream );
		uploadChanged( stream );
		copyGraphRows( stream );
		page.frame.set( stream.frame, staged.at );
		copyGpuRows( stream );
		// Read here, not at presentation: a pack moves a table (beginFrame).
		page.words[staged.at + WORD_TABLE] = stream.table ? stream.table.start / VEC4_FLOATS : 0;
		for ( let offset = 0; offset < size; offset += WORKGROUP ) {
			page.words[staged.group++] = staged.at / VEC4_FLOATS;
			page.words[staged.group++] = stream.outputStart;
			page.words[staged.group++] = stream.outputStart;
			page.words[staged.group++] = offset;
		}
		initialize( stream );
		staged.at += stream.frame.length;
	}

	/*
	================
	writePage

	The staged dirty records and frame go up.
	================
	*/
	function writePage() {
		const page = staged.page, work = ports.work;
		const recordBytes = staged.dirtySlot * RECORD_BYTES, frameBytes = staged.at * WORD_BYTES;
		if ( recordBytes ) {
			device.queue.writeBuffer( page.buffers[PAGE_RECORDS]!, 0, page.records.buffer, 0, recordBytes );
		}
		if ( recordBytes ) work?.noteUpload( recordBytes );
		device.queue.writeBuffer( page.buffers[PAGE_FRAME]!, 0, page.frame.buffer, 0, frameBytes );
		work?.noteUpload( frameBytes );
	}

	/*
	================
	encodeBatch

	One device-bounded dispatch over immutable input staging, resident
	output and the one material store its streams' tables live in.
	================
	*/
	function encodeBatch( encoder: GPUCommandEncoder, timing: GpuTimingFrame | undefined, target: Output ) {
		let count = 0, dirty = 0, total = 0, frameFloats = 0;
		for ( const stream of batch ) {
			count += streamSize( stream );
			dirty += Math.max( 0, stream.dirtyEnd - stream.dirtyStart );
			total += groupsOf( stream );
			frameFloats += stream.frame.length;
		}
		const tables = ports.materials.buffer( store );
		staged.page = ports.pages.next( dirty, frameFloats + total * GROUP_WORDS, target, tables );
		staged.encoder = encoder;
		staged.target = target;
		staged.dirtySlot = 0;
		staged.group = 0;
		staged.at = total * GROUP_WORDS;
		for ( const stream of batch ) stage( stream );
		writePage();
		const label = "particle-presentation";
		const pass = encoder.beginComputePass( { label, timestampWrites: timing?.pass( label ) } );
		pass.setPipeline( ports.pipeline() );
		pass.setBindGroup( 0, staged.page.binding );
		pass.dispatchWorkgroups( total );
		pass.end();
		dispatches++;
		slots += count;
	}

	/*
	================
	full

	Whether stream starts the next pass: the batch would pass a device
	limit, or the stream's material store is another (a pass binds one).
	================
	*/
	function full( stream: Stream ): boolean {
		const next = stream.table?.store;
		if ( !batch.length ) return false;
		if ( groups + groupsOf( stream ) > ports.groupLimit ) return true;
		if ( frameBytes + stream.frame.byteLength + groupsOf( stream ) * GROUP_BYTES > ports.storageLimit ) return true;
		return store !== undefined && next !== undefined && next !== store;
	}

	/*
	================
	flush

	The batch so far is dispatched; the next starts empty.
	================
	*/
	function flush( encoder: GPUCommandEncoder, timing: GpuTimingFrame | undefined, target: Output ) {
		if ( batch.length ) encodeBatch( encoder, timing, target );
		batch.length = 0;
		groups = frameBytes = 0;
		store = undefined;
	}

	/*
	================
	checkLimits

	A stream no pass can hold alone.
	================
	*/
	function checkLimits( stream: Stream ) {
		const nextGroups = groupsOf( stream ), nextBytes = stream.frame.byteLength + nextGroups * GROUP_BYTES;
		if ( nextGroups > ports.groupLimit || nextBytes > ports.storageLimit ) {
			throw Error( "Particle stream exceeds device dispatch limit" );
		}
	}

	/*
	================
	add
	================
	*/
	function add( stream: Stream ) {
		const nextGroups = groupsOf( stream ), nextBytes = stream.frame.byteLength + nextGroups * GROUP_BYTES;
		batch.push( stream );
		groups += nextGroups;
		frameBytes += nextBytes;
		store ??= stream.table?.store;
	}

	// The retained batches by arena, then material store.
	const retained = new Map<Arena, Map<MaterialStore | undefined, RetainedBatch>>();
	// Each member's batch, and the frame count shownFrame compares with.
	const members = new Map<Stream, RetainedBatch>();
	let frame = 0;

	/*
	================
	retainedBatch

	The arena's retained batch of store, made at its first stream.
	================
	*/
	function retainedBatch( arena: Arena, materials: MaterialStore | undefined ): RetainedBatch {
		let byStore = retained.get( arena );
		if ( !byStore ) retained.set( arena, byStore = new Map() );
		let held = byStore.get( materials );
		if ( held ) return held;
		held = {
			arena,
			materials,
			store: createResidentStore( {
				device: ports.device,
				retire: ports.retire,
				storageLimit: ports.storageLimit,
				label: "particle-retained"
			} ),
			streams: [],
			groups: 0,
			floats: 0,
			slots: 0,
			layoutDirty: true,
			packs: ports.materials.packs(),
			shown: 0,
			dirty: [],
			binding: undefined,
			bound: []
		};
		byStore.set( materials, held );
		return held;
	}

	/*
	================
	join

	The stream's retained batch, which it joins; undefined when the batch
	would pass a device limit.
	================
	*/
	function join( stream: Stream ): RetainedBatch | undefined {
		const held = retainedBatch( stream.arena, stream.table?.store );
		const groups = held.groups + groupsOf( stream ), floats = held.floats + stream.frame.length;
		if ( groups > ports.groupLimit || (groups * GROUP_WORDS + floats) * WORD_BYTES > ports.storageLimit ) {
			return undefined;
		}
		held.streams.push( stream );
		held.groups = groups;
		held.floats = floats;
		held.layoutDirty = true;
		members.set( stream, held );
		return held;
	}

	/*
	================
	leave

	The stream leaves its retained batch, which lays out again.
	================
	*/
	function leave( stream: Stream ) {
		const held = members.get( stream );
		if ( !held ) return;
		members.delete( stream );
		held.streams.splice( held.streams.indexOf( stream ), 1 );
		held.groups -= groupsOf( stream );
		held.floats -= stream.frame.length;
		held.layoutDirty = true;
		if ( stream.shownFrame === frame ) held.shown--;
	}

	/*
	================
	evict

	The members that did not present this frame leave.
	================
	*/
	function evict( held: RetainedBatch ) {
		for ( let i = held.streams.length - 1; i >= 0; i-- ) {
			const stream = held.streams[i]!;
			if ( stream.shownFrame !== frame ) leave( stream );
		}
	}

	/*
	================
	tableStart

	A stream's material table vec4, as the frame's WORD_TABLE holds it.
	================
	*/
	function tableStart( stream: Stream ): number {
		return stream.table ? stream.table.start / VEC4_FLOATS : 0;
	}

	/*
	================
	writeRetainedFrame

	The stream's frame into its batch's mirror, its table word with it.
	================
	*/
	function writeRetainedFrame( held: RetainedBatch, stream: Stream ) {
		const at = stream.retainedAt;
		held.store.floats().set( stream.frame, at );
		held.store.words()[at + WORD_TABLE] = tableStart( stream );
		held.store.mark( at, stream.frame.length );
		stream.frameDirty = false;
	}

	/*
	================
	layOut

	The batch's descriptors, then each member's frame, written whole.
	================
	*/
	function layOut( held: RetainedBatch ) {
		held.layoutDirty = false;
		held.packs = ports.materials.packs();
		held.slots = 0;
		let at = held.groups * GROUP_WORDS;
		held.store.ensure( at + held.floats );
		const words = held.store.words();
		let group = 0;
		for ( const stream of held.streams ) {
			const size = streamSize( stream );
			stream.retainedAt = at;
			at += stream.frame.length;
			held.slots += size;
			for ( let offset = 0; offset < size; offset += WORKGROUP ) {
				words[group++] = stream.retainedAt / VEC4_FLOATS;
				words[group++] = stream.outputStart;
				words[group++] = stream.outputStart;
				words[group++] = offset;
			}
			writeRetainedFrame( held, stream );
		}
		held.store.mark( 0, held.groups * GROUP_WORDS );
	}

	/*
	================
	retainedBinding

	The batch's binding, made again when a buffer it binds moved.
	================
	*/
	function retainedBinding( held: RetainedBatch, target: Output, tables: GPUBuffer ): GPUBindGroup {
		const bound = [
			held.store.buffer(),
			target.records,
			target.instances,
			target.bones,
			tables,
			ports.graphs.framesBuffer()
		];
		if ( held.binding && bound.every( ( buffer, i ) => buffer === held.bound[i] ) ) return held.binding;
		held.bound = bound;
		return held.binding = ports.pages.bind( held.store.buffer(), target, tables );
	}

	/*
	================
	stageRetained

	The batch's records: the CPU's changed slots through a staging page,
	then its graph rows' copies, then each new stream's initial copy.
	================
	*/
	function stageRetained( held: RetainedBatch, encoder: GPUCommandEncoder, target: Output, tables: GPUBuffer ) {
		const dirty = held.streams.reduce(
			( sum, stream ) => sum + Math.max( 0, stream.dirtyEnd - stream.dirtyStart ),
			0
		);
		staged.encoder = encoder;
		staged.target = target;
		staged.dirtySlot = 0;
		if ( dirty ) staged.page = ports.pages.next( dirty, VEC4_FLOATS, target, tables );
		for ( const stream of held.streams ) {
			uploadChanged( stream );
			copyGraphRows( stream );
			initialize( stream );
		}
		if ( !staged.dirtySlot ) return;
		const bytes = staged.dirtySlot * RECORD_BYTES;
		device.queue.writeBuffer( staged.page.buffers[PAGE_RECORDS]!, 0, staged.page.records.buffer, 0, bytes );
		ports.work?.noteUpload( bytes );
	}

	/*
	================
	dropRetained

	A batch with no members leaves with its buffer.
	================
	*/
	function dropRetained( held: RetainedBatch ) {
		held.store.dispose();
		retained.get( held.arena )?.delete( held.materials );
	}

	/*
	================
	dispatchRetained

	The batch's one dispatch: its layout or its rewritten frames go up,
	then its records are staged. A frame where every member presented and
	no table moved keeps the layout.
	================
	*/
	function dispatchRetained( held: RetainedBatch, encoder: GPUCommandEncoder, timing: GpuTimingFrame | undefined ) {
		if ( held.shown < held.streams.length ) evict( held );
		if ( !held.streams.length ) return dropRetained( held );
		if ( held.packs !== ports.materials.packs() ) held.layoutDirty = true;
		if ( held.layoutDirty ) layOut( held );
		for ( const stream of held.dirty ) if ( stream.frameDirty ) writeRetainedFrame( held, stream );
		held.dirty.length = 0;
		ports.work?.noteUpload( held.store.upload() );
		const target = ports.arenas.flush( encoder, held.arena ), tables = ports.materials.buffer( held.materials );
		stageRetained( held, encoder, target, tables );
		const label = "particle-presentation";
		const compute = encoder.beginComputePass( { label, timestampWrites: timing?.pass( label ) } );
		compute.setPipeline( ports.pipeline() );
		compute.setBindGroup( 0, retainedBinding( held, target, tables ) );
		compute.dispatchWorkgroups( held.groups );
		compute.end();
		dispatches++;
		slots += held.slots;
	}

	return {
		/*
		================
		connect

		The GPU transforms rows read (ParticleSources), set once by geometry.
		================
		*/
		connect( next: ParticleSources ) {
			sources = next;
		},
		/*
		================
		encode

		The arena's streams this frame, in device-bounded batches.
		================
		*/
		encode( encoder: GPUCommandEncoder, timing: GpuTimingFrame | undefined, arena: Arena ) {
			const target = ports.arenas.flush( encoder, arena );
			for ( const stream of arena.pending ) {
				checkLimits( stream );
				if ( full( stream ) ) flush( encoder, timing, target );
				add( stream );
			}
			flush( encoder, timing, target );
		},
		/*
		================
		hold

		The retained stream presents this frame in its batch, which it joins
		when it is not a member; false when no batch can hold it.
		================
		*/
		hold( stream: Stream ): boolean {
			const held = members.get( stream ) ?? join( stream );
			if ( !held ) return false;
			if ( stream.shownFrame !== frame ) held.shown++;
			stream.shownFrame = frame;
			if ( stream.frameDirty ) held.dirty.push( stream );
			return true;
		},
		leave,
		/*
		================
		beginFrame

		A new frame: no member has presented yet.
		================
		*/
		beginFrame() {
			frame++;
			for ( const byStore of retained.values() ) for ( const held of byStore.values() ) held.shown = 0;
		},
		/*
		================
		encodeRetained

		Every retained batch's dispatch, after the staged ones.
		================
		*/
		encodeRetained( encoder: GPUCommandEncoder, timing: GpuTimingFrame | undefined ) {
			for ( const byStore of [ ...retained.values() ] ) {
				for ( const held of [ ...byStore.values() ] ) dispatchRetained( held, encoder, timing );
			}
		},
		dispatches: () => dispatches,
		slots: () => slots,
		dispose() {
			batch.length = 0;
			for ( const byStore of retained.values() ) for ( const held of byStore.values() ) held.store.dispose();
			retained.clear();
			members.clear();
		}
	};
}

export type ParticleBatches = ReturnType<typeof createParticleBatches>;
