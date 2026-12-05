/*
===========================================================================

bone-arena.ts - the shared bone transforms of every skeletal sample

One storage buffer holds the model-space bones of every evaluated skeletal
sample (device/animation.ts): a range of matrices a sample, one matrix a
skeleton node. Every consumer of the sample (each skin palette, the socket
and cloth passes) reads that one range; nothing evaluates it twice.

A range is stable for the sample's life: it is taken from a power-of-two
size class, returned to that class's free list when the sample goes, and
a new sample there carries a new generation, so a consumer holding an old
(base, generation) knows it no longer names its sample. Growth doubles the
buffer: the next encode copies the old bones across before any pass reads
them, and the arena's own generation names the buffer, so a bind group
made over the old one is rebuilt.

===========================================================================
*/

import { destroyNow, type Retire } from "./retirement";

// A 4x4 float matrix in bytes.
const MATRIX_BYTES = 64;
// The smallest range, in matrices: most rigs have 30 to 70 nodes.
const MIN_RANGE = 32;
// The first buffer's matrices (256 KiB) and the arena's limit (32 MiB).
const INITIAL_MATRICES = 4096;
const MAX_BYTES = 32 * (1 << 20);

/*
================
BoneRange

A sample's matrices [base, base + size) of the arena's buffer; generation
is the range's own, new each time a sample takes it.
================
*/
export type BoneRange = { readonly base: number; readonly size: number; readonly generation: number; };

/*
================
rangeSize

The size class holding nodes matrices.
================
*/
function rangeSize( nodes: number ): number {
	let size = MIN_RANGE;
	while ( size < nodes ) size *= 2;
	return size;
}

/*
================
createBoneArena
================
*/
export function createBoneArena( device: GPUDevice, retire: Retire = destroyNow ) {
	let capacity = INITIAL_MATRICES, top = 0, generation = 1, ranges = 0, live = 0;
	let buffer = create( capacity );
	// The buffer the last encode left bones in, when the arena grew since.
	let previous: GPUBuffer | null = null;
	const free = new Map<number, number[]>();

	/*
	================
	create
	================
	*/
	function create( matrices: number ): GPUBuffer {
		return device.createBuffer( {
			label: "animation-bones",
			size: matrices * MATRIX_BYTES,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST
		} );
	}

	/*
	================
	grow

	Doubles the buffer until needed matrices fit; false past the limit. A
	buffer grown twice before an encode received no pass's writes, so only
	the buffer the last encode wrote is copied.
	================
	*/
	function grow( needed: number ): boolean {
		let next = capacity;
		while ( next < needed ) next *= 2;
		if ( next * MATRIX_BYTES > MAX_BYTES ) return false;
		if ( previous ) retire( buffer );
		else previous = buffer;
		buffer = create( next );
		capacity = next;
		generation++;
		return true;
	}

	/*
	================
	take

	A fresh range of size matrices at the top; null past the limit.
	================
	*/
	function take( size: number ): number | null {
		if ( top + size > capacity && !grow( top + size ) ) return null;
		const base = top;
		top += size;
		return base;
	}

	return {
		/*
		================
		allocate

		A range for a sample of nodes matrices, or null when the arena is full.
		================
		*/
		allocate( nodes: number ): BoneRange | null {
			const size = rangeSize( nodes );
			const base = free.get( size )?.pop() ?? take( size );
			if ( base === null ) return null;
			live++;
			return { base, size, generation: ++ranges };
		},
		/*
		================
		release

		Returns range to its class. A pass encoded earlier this frame may
		still read it; its next owner's bones are written by a later pass.
		================
		*/
		release( range: BoneRange ) {
			let list = free.get( range.size );
			if ( !list ) free.set( range.size, list = [] );
			list.push( range.base );
			live--;
		},
		buffer: () => buffer,
		generation: () => generation,
		bytes: () => capacity * MATRIX_BYTES,
		live: () => live,
		/*
		================
		encode

		Carries a grown arena's bones across before this frame's passes.
		================
		*/
		encode( encoder: GPUCommandEncoder ) {
			if ( !previous ) return;
			encoder.copyBufferToBuffer( previous, 0, buffer, 0, previous.size );
			retire( previous );
			previous = null;
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			buffer.destroy();
			previous?.destroy();
			previous = null;
			free.clear();
			top = live = 0;
		}
	};
}

export type BoneArena = ReturnType<typeof createBoneArena>;
