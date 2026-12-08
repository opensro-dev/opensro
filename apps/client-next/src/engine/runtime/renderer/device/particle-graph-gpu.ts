/*
===========================================================================

particle-graph-gpu.ts - the device words the particle graph executor shares

The plan store, the state pages, the steps and the ribbons
(particle-graph-*.ts) all write little-endian 32-bit words into storage
buffers and run one compute dispatch a state page. Their word size, buffer
usages and growth rule, and the helpers that pack, grow, upload and
dispatch those words, live here.

===========================================================================
*/
import type { Retire } from "./retirement";

// Bytes a word.
export const WORD_BYTES = 4;
// Floats a 4x4 matrix.
export const MATRIX_FLOATS = 16;
// Buffers and word arrays grow to twice what they must hold.
export const GROWTH = 2;
// WebGPU buffer usage bits, the specification's values: these constants are
// read at import, where a page without WebGPU has no GPUBufferUsage.
export const USAGE_COPY_SRC = 0x4;
export const USAGE_COPY_DST = 0x8;
export const USAGE_STORAGE = 0x80;
export const STORAGE_COPY = USAGE_STORAGE | USAGE_COPY_DST;
// The compute entry point of every graph shader.
const ENTRY_POINT = "main";
// The bind group every graph pipeline declares its buffers in.
const BIND_GROUP = 0;

// floatBits' one-word scratch.
const floatScratch = new DataView( new ArrayBuffer( WORD_BYTES ) );

/*
================
floatBits

value's float32 bits, as a shader reads them from a word.
================
*/
export function floatBits( value: number ): number {
	floatScratch.setFloat32( 0, value, true );
	return floatScratch.getUint32( 0, true );
}

/*
================
wordFloat

The float32 a word's bits hold (floatBits' inverse).
================
*/
export function wordFloat( word: number ): number {
	floatScratch.setUint32( 0, word, true );
	return floatScratch.getFloat32( 0, true );
}

/*
================
grownWords

array, or a copy GROWTH times its length (at least words) when it holds
fewer than words.
================
*/
export function grownWords( array: Uint32Array<ArrayBuffer>, words: number ): Uint32Array<ArrayBuffer> {
	if ( words <= array.length ) return array;
	const next = new Uint32Array( Math.max( words, array.length * GROWTH ) );
	next.set( array );
	return next;
}

/*
================
uploadWords

The first used words of words written into buffer; a new buffer (the old
one retired) when they no longer fit.
================
*/
export function uploadWords(
	device: GPUDevice,
	retire: Retire,
	buffer: GPUBuffer | undefined,
	words: Uint32Array<ArrayBuffer>,
	used: number,
	label: string
): GPUBuffer {
	let target = buffer;
	if ( !target || target.size < used * WORD_BYTES ) {
		if ( target ) retire( target );
		const size = Math.max( words.byteLength, used * WORD_BYTES );
		target = device.createBuffer( { label, size, usage: STORAGE_COPY } );
	}
	device.queue.writeBuffer( target, 0, words.buffer, 0, used * WORD_BYTES );
	return target;
}

/*
================
computePipeline

A graph shader's pipeline, built off the frame.
================
*/
export function computePipeline( device: GPUDevice, label: string, code: string ): Promise<GPUComputePipeline> {
	const module = device.createShaderModule( { label, code } );
	return device.createComputePipelineAsync( {
		label,
		layout: "auto",
		compute: { module, entryPoint: ENTRY_POINT }
	} );
}

/*
================
dispatchGroups

groups workgroups of pipe over buffers, bound in order.
================
*/
export function dispatchGroups(
	device: GPUDevice,
	pass: GPUComputePassEncoder,
	pipe: GPUComputePipeline,
	buffers: readonly GPUBuffer[],
	groups: number
) {
	const binding = device.createBindGroup( {
		layout: pipe.getBindGroupLayout( BIND_GROUP ),
		entries: buffers.map( ( buffer, index ) => ({ binding: index, resource: { buffer } }) )
	} );
	pass.setPipeline( pipe );
	pass.setBindGroup( BIND_GROUP, binding );
	pass.dispatchWorkgroups( groups );
}
