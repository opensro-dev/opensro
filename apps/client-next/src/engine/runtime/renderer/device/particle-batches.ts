/*
===========================================================================

particle-batches.ts - the particle pass's dispatches over an arena

Partitions an arena's streams by material store and per-pass device
limits, without dropping a stream or an update when a batch reaches one.
Each batch stages its streams' changed records and frame parameters on a
fresh input page, copies them into the resident records, overwrites the
actor rows the GPU transforms give this frame, and dispatches once over
the arena output. CPU tick records retain their dirty-range contract:
ordered staging copies update resident records before each dispatch.

A retained stream (a graph stream whose rows name their graph frames,
particle-graph-frames.ts) is dispatched from its retained batches
instead: one for each material store and graph state page of the arena,
whose dispatch descriptors, parameters and actor rows stay resident
(particle-resident.ts). Its rows read their records where the graph
steps wrote them: the batch binds its state page read-only, and each row
names its records there (particles.ts writeSources); nothing is staged
or copied. A stream whose rows read several pages is a member of the
batch of each, and each batch draws only its page's rows. Membership is
persistent: a frame where the same members present uploads only the
frames whose rows the CPU rewrote and keeps the layout; a stream
joining, leaving (released, or a frame without it) or a table moving
lays the batch out again, and a joining stream's draw is copied in once
(initialize). A batch past a device limit is followed by another.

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
import type { ParticleGraphDevice } from "./particle-graphs";
import {
	type Arena,
	GROUP_BYTES,
	GROUP_WORDS,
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
	// The graph state page it binds (particle-graphs.ts stateBuffer).
	readonly page: number;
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
	// Where each member's frame sits in this batch's store, in floats. A
	// stream in several batches sits at a different place in each: one
	// offset on the stream was overwritten by the last batch laid out, and
	// a dirty write into another batch landed out of bounds (live 12-06
	// "RangeError: offset is out of bounds" in encodeRetained).
	readonly at: Map<Stream, number>;
	// Members that joined since the last dispatch.
	readonly joined: Stream[];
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
	let sources: ParticleSources | undefined, dispatches = 0, slots = 0, repeated = false;
	const gpuTarget: MatrixTarget = { encoder: undefined!, buffer: undefined!, offset: 0 };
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

	// The retained batches by arena, then material store and state page:
	// a list, each past the one before it in device limits.
	const retained = new Map<Arena, Map<string, RetainedBatch[]>>();
	// Each member's batches, and the frame count shownFrame compares with.
	const members = new Map<Stream, RetainedBatch[]>();
	// Each material store's number in a batch key.
	const storeIds = new Map<MaterialStore | undefined, number>();
	let frame = 0;

	/*
	================
	batchKey

	A retained batch's key in its arena: its material store and page.
	================
	*/
	function batchKey( materials: MaterialStore | undefined, page: number ): string {
		let id = storeIds.get( materials );
		if ( id === undefined ) storeIds.set( materials, id = storeIds.size );
		return id + ":" + page;
	}

	/*
	================
	newBatch
	================
	*/
	function newBatch( arena: Arena, materials: MaterialStore | undefined, page: number ): RetainedBatch {
		return {
			arena,
			materials,
			page,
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
			at: new Map(),
			joined: [],
			binding: undefined,
			bound: []
		};
	}

	/*
	================
	fits

	Whether held takes stream within the device limits.
	================
	*/
	function fits( held: RetainedBatch, stream: Stream ): boolean {
		const groups = held.groups + groupsOf( stream ), floats = held.floats + stream.frame.length;
		return groups <= ports.groupLimit && (groups * GROUP_WORDS + floats) * WORD_BYTES <= ports.storageLimit;
	}

	/*
	================
	batchFor

	The arena's retained batch of the stream's store and page that takes
	it: the first with room, or a new one.
	================
	*/
	function batchFor( stream: Stream, page: number ): RetainedBatch {
		const materials = stream.table?.store, key = batchKey( materials, page );
		let byKey = retained.get( stream.arena );
		if ( !byKey ) retained.set( stream.arena, byKey = new Map() );
		let list = byKey.get( key );
		if ( !list ) byKey.set( key, list = [] );
		const room = list.find( held => fits( held, stream ) );
		if ( room ) return room;
		const held = newBatch( stream.arena, materials, page );
		list.push( held );
		return held;
	}

	/*
	================
	join

	The stream joins a batch of each state page its rows read.
	================
	*/
	function join( stream: Stream ): RetainedBatch[] {
		const batches = stream.statePages.map( page => batchFor( stream, page ) );
		for ( const held of batches ) {
			held.streams.push( stream );
			held.groups += groupsOf( stream );
			held.floats += stream.frame.length;
			held.layoutDirty = true;
			held.joined.push( stream );
		}
		members.set( stream, batches );
		return batches;
	}

	/*
	================
	leave

	The stream leaves its retained batches, which lay out again.
	================
	*/
	function leave( stream: Stream ) {
		const batches = members.get( stream );
		if ( !batches ) return;
		members.delete( stream );
		for ( const held of batches ) {
			held.streams.splice( held.streams.indexOf( stream ), 1 );
			held.at.delete( stream );
			held.groups -= groupsOf( stream );
			held.floats -= stream.frame.length;
			held.layoutDirty = true;
			if ( stream.shownFrame === frame ) held.shown--;
		}
	}

	/*
	================
	samePages

	Whether the stream's batches are those of the pages its rows read.
	================
	*/
	function samePages( stream: Stream, batches: RetainedBatch[] ): boolean {
		const pages = stream.statePages;
		if ( pages.length !== batches.length ) return false;
		for ( let i = 0; i < batches.length; i++ ) if ( batches[i]!.page !== pages[i] ) return false;
		return true;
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

	The stream's frame into the batch's mirror, its table word with it. A
	stream in several batches sits in each; it is clean once all took it.
	False when the batch laid out no place for it or the frame outgrew its
	place: the batch lays out again.
	================
	*/
	function writeRetainedFrame( held: RetainedBatch, stream: Stream ): boolean {
		const at = held.at.get( stream );
		if ( at === undefined || at + stream.frame.length > held.store.floats().length ) return false;
		held.store.floats().set( stream.frame, at );
		held.store.words()[at + WORD_TABLE] = tableStart( stream );
		held.store.mark( at, stream.frame.length );
		return true;
	}

	/*
	================
	writeDirty

	The changed members' frames; a member with no place lays the batch out.
	================
	*/
	function writeDirty( held: RetainedBatch ) {
		for ( const stream of held.dirty ) {
			if ( !writeRetainedFrame( held, stream ) ) return layOut( held );
		}
	}

	/*
	================
	layOut

	The batch's descriptors, then each member's frame, written whole. A
	descriptor's second word is the batch's page: a row reads only when it
	names it (particle-shader.ts).
	================
	*/
	function layOut( held: RetainedBatch ) {
		held.layoutDirty = false;
		held.packs = ports.materials.packs();
		held.slots = 0;
		let at = held.groups * GROUP_WORDS;
		held.store.ensure( at + held.floats );
		// leave() removes departed streams. Overwrite the retained offsets in place.
		const words = held.store.words();
		let group = 0;
		for ( const stream of held.streams ) {
			const size = streamSize( stream );
			held.at.set( stream, at );
			const start = at;
			at += stream.frame.length;
			held.slots += size;
			for ( let offset = 0; offset < size; offset += WORKGROUP ) {
				words[group++] = start / VEC4_FLOATS;
				words[group++] = held.page;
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
			ports.graphs.framesBuffer(),
			ports.graphs.stateBuffer( held.page )
		];
		if ( held.binding && bound.every( ( buffer, i ) => buffer === held.bound[i] ) ) return held.binding;
		held.bound = bound;
		return held.binding = ports.pages.bind( held.store.buffer(), target, tables, held.page );
	}

	/*
	================
	dropRetained

	A batch with no members leaves with its buffer.
	================
	*/
	function dropRetained( held: RetainedBatch ) {
		held.store.dispose();
		const byKey = retained.get( held.arena ), key = batchKey( held.materials, held.page );
		const list = byKey?.get( key );
		list?.splice( list.indexOf( held ), 1 );
		if ( list && !list.length ) byKey!.delete( key );
	}

	/*
	================
	allRetained

	Every retained batch, in arena, key and list order.
	================
	*/
	function allRetained(): RetainedBatch[] {
		return [ ...retained.values() ].flatMap( byKey => [ ...byKey.values() ].flat() );
	}

	/*
	================
	dispatchRetained

	The batch's one dispatch: its layout or its rewritten frames go up,
	and the members that joined copy their draws in. A frame where every
	member presented and no table moved keeps the layout.
	================
	*/
	function dispatchRetained( held: RetainedBatch, encoder: GPUCommandEncoder, timing: GpuTimingFrame | undefined ) {
		// A repeated world draws the last computed output. Leave an untouched
		// batch resident without uploading, dispatching or evicting it. Releases
		// still call leave directly, and an empty batch must still retire.
		if ( repeated && !held.shown && held.streams.length ) return;
		if ( held.shown < held.streams.length ) evict( held );
		if ( !held.streams.length ) return dropRetained( held );
		if ( held.packs !== ports.materials.packs() ) held.layoutDirty = true;
		if ( held.layoutDirty ) layOut( held );
		else writeDirty( held );
		held.dirty.length = 0;
		ports.work?.noteUpload( held.store.upload() );
		const target = ports.arenas.flush( encoder, held.arena ), tables = ports.materials.buffer( held.materials );
		staged.encoder = encoder;
		staged.target = target;
		for ( const stream of held.joined.splice( 0 ) ) initialize( stream );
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

		The retained stream presents this frame in its batches, which it
		joins when it is not a member or its rows moved to other pages.
		================
		*/
		hold( stream: Stream ) {
			let batches = members.get( stream );
			if ( batches && !samePages( stream, batches ) ) {
				leave( stream );
				batches = undefined;
			}
			batches ??= join( stream );
			const first = stream.shownFrame !== frame;
			stream.shownFrame = frame;
			for ( const held of batches ) {
				if ( first ) held.shown++;
				if ( stream.frameDirty ) held.dirty.push( stream );
			}
			stream.frameDirty = false;
		},
		leave,
		/*
		================
		beginFrame

		A new frame: no member has presented yet.
		================
		*/
		repeat() {
			repeated = true;
		},
		beginFrame() {
			repeated = false;
			frame++;
			for ( const held of allRetained() ) held.shown = 0;
		},
		/*
		================
		encodeRetained

		Every retained batch's dispatch, after the staged ones.
		================
		*/
		encodeRetained( encoder: GPUCommandEncoder, timing: GpuTimingFrame | undefined ) {
			for ( const held of allRetained() ) dispatchRetained( held, encoder, timing );
		},
		dispatches: () => dispatches,
		slots: () => slots,
		dispose() {
			batch.length = 0;
			for ( const held of allRetained() ) held.store.dispose();
			retained.clear();
			members.clear();
		}
	};
}

export type ParticleBatches = ReturnType<typeof createParticleBatches>;
