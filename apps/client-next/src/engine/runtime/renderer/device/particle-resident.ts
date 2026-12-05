/*
===========================================================================

particle-resident.ts - resident particle presentation input

A store of vec4 blocks that stays on the GPU between frames, with its CPU
mirror. Its owner writes the mirror when what it holds changes, and only
the span written since the last upload goes up (upload, once per encode).
The particle pass reads two kinds (particle-shader.ts): a retained batch's
dispatch descriptors, parameters and actor rows (particle-batches.ts), and
the graph frames, each graph instance's time, tick fraction and holder
follow behind the shared view header (particle-graph-frames.ts).

Each frame's staged pages (particle-pages.ts) rewrite and upload every
input they carry; a retained graph stream's input changes only when a row
changes owner, its graph ticks or its opacity moves, so a resident block
uploads nothing in a steady frame.

A frame can encode twice around deferred visibility: an upload between the
encodes lands before the frame's submission, so both passes read the
frame's last writes, which describe the same frame.

===========================================================================
*/
import { WORD_BYTES } from "./particle-layout";
import type { Retire } from "./retirement";
// WebGPU buffer usage bits, the specification's values: these constants are
// read at import, where a page without WebGPU has no GPUBufferUsage.
const USAGE_COPY_DST = 0x8;
const USAGE_STORAGE = 0x80;

// A store's buffer: bound as storage, written by the queue.
const RESIDENT_USAGE = USAGE_STORAGE | USAGE_COPY_DST;
// A store starts this many floats long (one page of vec4s) and doubles
// when it fills.
const START_FLOATS = 4096;
const GROWTH = 2;

/*
================
ResidentPorts
================
*/
export type ResidentPorts = {
	device: GPUDevice;
	retire: Retire;
	storageLimit: number;
	label: string;
};

/*
================
createResidentStore
================
*/
export function createResidentStore( ports: ResidentPorts ) {
	const device = ports.device;
	let mirror = new Float32Array( START_FLOATS ), words = new Uint32Array( mirror.buffer );
	let dirtyStart = 0, dirtyEnd = mirror.length;
	let buffer = device.createBuffer( { label: ports.label, size: mirror.byteLength, usage: RESIDENT_USAGE } );

	return {
		/*
		================
		ensure

		A mirror that holds floats. A growth keeps the contents, takes a new
		buffer that receives the mirror whole at the next upload, and retires
		the old one with the frames still reading it.
		================
		*/
		ensure( floats: number ) {
			if ( floats <= mirror.length ) return;
			let length = mirror.length;
			while ( length < floats ) length *= GROWTH;
			if ( length * WORD_BYTES > ports.storageLimit ) {
				throw Error( "Resident particle input exceeds storage limit" );
			}
			const next = new Float32Array( length );
			next.set( mirror );
			mirror = next;
			words = new Uint32Array( mirror.buffer );
			ports.retire( buffer );
			buffer = device.createBuffer( { label: ports.label, size: mirror.byteLength, usage: RESIDENT_USAGE } );
			dirtyStart = 0;
			dirtyEnd = mirror.length;
		},
		/*
		================
		floats / words

		The mirror, as floats and as words. A growth replaces it: read it
		again after ensure.
		================
		*/
		floats: (): Float32Array => mirror,
		words: (): Uint32Array => words,
		/*
		================
		mark

		floats from offset were written: they go up at the next upload.
		================
		*/
		mark( offset: number, floats: number ) {
			dirtyStart = Math.min( dirtyStart, offset );
			dirtyEnd = Math.max( dirtyEnd, offset + floats );
		},
		/*
		================
		upload

		The span written since the last upload goes up; its bytes, 0 when
		nothing was written.
		================
		*/
		upload(): number {
			if ( dirtyStart >= dirtyEnd ) return 0;
			const bytes = (dirtyEnd - dirtyStart) * WORD_BYTES;
			device.queue.writeBuffer( buffer, dirtyStart * WORD_BYTES, mirror.buffer, dirtyStart * WORD_BYTES, bytes );
			dirtyStart = mirror.length;
			dirtyEnd = 0;
			return bytes;
		},
		buffer: (): GPUBuffer => buffer,
		bytes: (): number => mirror.byteLength,
		/*
		================
		dispose

		The buffer retires with the frames still reading it.
		================
		*/
		dispose() {
			ports.retire( buffer );
		}
	};
}

export type ResidentStore = ReturnType<typeof createResidentStore>;
