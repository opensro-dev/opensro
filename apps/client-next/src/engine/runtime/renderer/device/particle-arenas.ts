/*
===========================================================================

particle-arenas.ts - the resident particle output: arenas of slots

Each arena holds the computed instances, palettes and resident records of
the streams it gives slots to, in one output that fits the device's
largest storage binding. A stream's slots are a contiguous range, aligned
so every draw's slice starts on the binding offset alignment; released
ranges coalesce, and an arena with no live stream retires at the next
frame. Growth makes a larger output at presentation; encode copies the
old contents across before any pass reads it (flush).

===========================================================================
*/
import type { GeometryDraw } from "../internal/gpu-contract";
import { bindingOffsetAlignment } from "./buffer-slabs";
import { particleCapacity } from "./particle-materials";
import {
	type Arena,
	INSTANCE_BYTES,
	type Output,
	PALETTE_BYTES,
	RECORD_BYTES,
	type Stream,
	streamSize
} from "./particle-layout";
import type { Retire } from "./retirement";
// WebGPU buffer usage bits, the specification's values: these constants are
// read at import, where a page without WebGPU has no GPUBufferUsage.
const USAGE_COPY_SRC = 0x4;
const USAGE_COPY_DST = 0x8;
const USAGE_STORAGE = 0x80;

// The output buffers' usage: bound as storage, copied on growth.
const OUTPUT_USAGE = USAGE_STORAGE | USAGE_COPY_SRC | USAGE_COPY_DST;

/*
================
greatestDivisor
================
*/
function greatestDivisor( a: number, b: number ): number {
	while ( b ) [a, b] = [ b, a % b ];
	return a;
}

/*
================
slotAlignmentOf

The fewest slots whose instance and palette bytes are both whole
multiples of the binding offset alignment (8 slots at 256 bytes).
================
*/
function slotAlignmentOf( device: GPUDevice ): number {
	const alignment = bindingOffsetAlignment( device );
	const instanceStep = alignment / greatestDivisor( alignment, INSTANCE_BYTES );
	const paletteStep = alignment / greatestDivisor( alignment, PALETTE_BYTES );
	return instanceStep / greatestDivisor( instanceStep, paletteStep ) * paletteStep;
}

/*
================
destroyOutput
================
*/
function destroyOutput( output: Output, destroy: ( buffer: GPUBuffer ) => void ) {
	destroy( output.instances );
	destroy( output.bones );
	destroy( output.records );
}

/*
================
bindStream

Point the stream's draw at its slice of the arena's current output.
================
*/
export function bindStream( stream: Stream ) {
	const output = stream.arena.output!, size = streamSize( stream );
	const instances = {
		buffer: output.instances,
		offset: stream.outputStart * INSTANCE_BYTES,
		size: size * INSTANCE_BYTES
	};
	const bones = { buffer: output.bones, offset: stream.outputStart * PALETTE_BYTES, size: size * PALETTE_BYTES };
	stream.bind( { instances, bones } );
}

/*
================
ArenaPorts
================
*/
export type ArenaPorts = {
	device: GPUDevice;
	retire: Retire;
	storageLimit: number;
	// The streams an output growth rebinds.
	streams: ReadonlyMap<GeometryDraw, Stream>;
};

/*
================
createParticleArenas
================
*/
export function createParticleArenas( ports: ArenaPorts ) {
	const device = ports.device, storageLimit = ports.storageLimit;
	const arenas: Arena[] = [], oldOutputs: Output[] = [];
	const slotLimit = Math.floor( storageLimit / RECORD_BYTES ), slotAlignment = slotAlignmentOf( device );

	/*
	================
	take

	count slots from arena: a free block that fits, or its top.
	================
	*/
	function take( arena: Arena, index: number, count: number ): number {
		arena.live++;
		if ( index < 0 ) {
			arena.top += count;
			return arena.top - count;
		}
		const block = arena.free[index]!, start = block[0];
		block[0] += count;
		block[1] -= count;
		if ( !block[1] ) arena.free.splice( index, 1 );
		return start;
	}

	/*
	================
	coalesce

	The free block at at joins its neighbours; a block ending at the top
	lowers it.
	================
	*/
	function coalesce( arena: Arena, at: number ) {
		const free = arena.free, next = free[at + 1], previous = free[at - 1];
		if ( next && free[at]![0] + free[at]![1] === next[0] ) {
			free[at]![1] += next[1];
			free.splice( at + 1, 1 );
		}
		if ( previous && previous[0] + previous[1] === free[at]![0] ) {
			previous[1] += free[at]![1];
			free.splice( at, 1 );
		}
		const tail = free.at( -1 );
		if ( !tail || tail[0] + tail[1] !== arena.top ) return;
		arena.top = tail[0];
		free.pop();
	}

	/*
	================
	createOutput

	An output of count slots; nothing is left behind when one buffer fails.
	================
	*/
	function createOutput( count: number ): Output {
		const made: GPUBuffer[] = [];
		const buffer = ( label: string, size: number ) => {
			const created = device.createBuffer( { label, size, usage: OUTPUT_USAGE } );
			made.push( created );
			return created;
		};
		try {
			const instances = buffer( "particle-output-instances", count * INSTANCE_BYTES );
			const bones = buffer( "particle-output-bones", count * PALETTE_BYTES );
			const records = buffer( "particle-resident-records", count * RECORD_BYTES );
			return { count, records, instances, bones };
		} catch ( error ) {
			for ( const created of made ) created.destroy();
			throw error;
		}
	}

	/*
	================
	rebind

	Every bound stream of arena follows it to its new output.
	================
	*/
	function rebind( arena: Arena ) {
		for ( const stream of ports.streams.values() ) {
			if ( stream.arena === arena && stream.bound ) bindStream( stream );
		}
	}

	/*
	================
	grow

	Give the arena an output that holds its slots, at presentation. The
	replaced output stays readable until the next frame begins after
	submit (passes already recorded this frame may name it), and encode
	copies its contents across first (flush). Every stream of the arena
	moves to the new output now, before the frame records its bundles.
	================
	*/
	function grow( arena: Arena ) {
		const output = arena.output;
		if ( output && output.count >= arena.top ) return;
		const count = Math.floor( particleCapacity( arena.top * RECORD_BYTES, storageLimit ) / RECORD_BYTES );
		const next = createOutput( count );
		// Two growths before one encode: the first replacement was never
		// written, so the copy still comes from the older output.
		if ( output && arena.copyFrom ) oldOutputs.push( output );
		else if ( output ) arena.copyFrom = output;
		arena.output = next;
		rebind( arena );
	}

	return {
		slotLimit,
		/*
		================
		allocate

		needed slots, rounded up to the slot alignment, in the first arena
		with room, or a new one.
		================
		*/
		allocate( needed: number ): { arena: Arena; outputStart: number; outputSlots: number; } {
			const count = Math.ceil( needed / slotAlignment ) * slotAlignment;
			if ( count > slotLimit ) throw Error( "Particle stream exceeds device storage limit" );
			for ( const arena of arenas ) {
				const index = arena.free.findIndex( block => block[1] >= count );
				if ( index < 0 && arena.top + count > slotLimit ) continue;
				return { arena, outputStart: take( arena, index, count ), outputSlots: count };
			}
			const arena: Arena = { top: count, live: 1, free: [], pending: new Set() };
			arenas.push( arena );
			return { arena, outputStart: 0, outputSlots: count };
		},
		/*
		================
		reclaim
		================
		*/
		reclaim( arena: Arena, start: number, count: number ) {
			const free = arena.free;
			arena.live--;
			let at = free.findIndex( block => block[0] > start );
			if ( at < 0 ) at = free.length;
			free.splice( at, 0, [ start, count ] );
			coalesce( arena, at );
		},
		grow,
		/*
		================
		place

		A new bound stream binds its arena's output, grown when it does not
		hold the arena's slots yet.
		================
		*/
		place( stream: Stream ) {
			const output = stream.arena.output;
			if ( output && output.count >= stream.arena.top ) bindStream( stream );
			else grow( stream.arena );
		},
		/*
		================
		flush

		Copy a grown arena's earlier contents into its output, ahead of this
		frame's dispatches and passes.
		================
		*/
		flush( encoder: GPUCommandEncoder, arena: Arena ): Output {
			const output = arena.output!, old = arena.copyFrom;
			if ( !old ) return output;
			encoder.copyBufferToBuffer( old.instances, 0, output.instances, 0, old.count * INSTANCE_BYTES );
			encoder.copyBufferToBuffer( old.bones, 0, output.bones, 0, old.count * PALETTE_BYTES );
			encoder.copyBufferToBuffer( old.records, 0, output.records, 0, old.count * RECORD_BYTES );
			oldOutputs.push( old );
			arena.copyFrom = undefined;
			return output;
		},
		/*
		================
		beginFrame

		Empty arenas and replaced outputs retire once the frame that may name
		them has submitted.
		================
		*/
		beginFrame() {
			for ( let i = arenas.length - 1; i >= 0; i-- ) {
				const arena = arenas[i]!;
				if ( arena.live ) continue;
				if ( arena.output ) oldOutputs.push( arena.output );
				arenas.splice( i, 1 );
			}
			for ( const old of oldOutputs ) destroyOutput( old, ports.retire );
			oldOutputs.length = 0;
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			const destroy = ( buffer: GPUBuffer ) => buffer.destroy();
			for ( const arena of arenas ) if ( arena.output ) destroyOutput( arena.output, destroy );
			for ( const old of oldOutputs ) destroyOutput( old, destroy );
			oldOutputs.length = 0;
			arenas.length = 0;
		}
	};
}

export type ParticleArenas = ReturnType<typeof createParticleArenas>;
