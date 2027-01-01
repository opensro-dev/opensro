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
KeptBinding

A bind group kept with what it was made over. A pass that runs every
frame binds the same buffers until one of them grows; a group made anew
for each dispatch stands in the browser until its collector runs.
================
*/
export type KeptBinding = {
	readonly pipeline: GPUComputePipeline;
	readonly buffers: readonly GPUBuffer[];
	readonly group: GPUBindGroup;
};

/*
================
keptBinding

kept while it still names pipeline and buffers, else a new bind group
over them, bound in order.
================
*/
export function keptBinding(
	device: GPUDevice,
	kept: KeptBinding | undefined,
	pipeline: GPUComputePipeline,
	buffers: readonly GPUBuffer[]
): KeptBinding {
	const same = kept?.pipeline === pipeline && kept.buffers.length === buffers.length &&
		buffers.every( ( buffer, index ) => buffer === kept.buffers[index] );
	if ( same ) return kept;
	const group = device.createBindGroup( {
		layout: pipeline.getBindGroupLayout( BIND_GROUP ),
		entries: buffers.map( ( buffer, index ) => ({ binding: index, resource: { buffer } }) )
	} );
	return { pipeline, buffers, group };
}

/*
================
dispatchGroups

groups workgroups of binding's pipeline over its buffers.
================
*/
export function dispatchGroups( pass: GPUComputePassEncoder, binding: KeptBinding, groups: number ) {
	pass.setPipeline( binding.pipeline );
	pass.setBindGroup( BIND_GROUP, binding.group );
	pass.dispatchWorkgroups( groups );
}
