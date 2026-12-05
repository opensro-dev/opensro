/*
===========================================================================

geometry-palettes.ts - shared bone palettes and the skeletal pass's entry

A character batch's draws share one GPU palette of their palette source
(the batch's bones), indexed by each row's palette offset. Owns those
buffers, their revisions, the offsets' bounds, the CPU writes of a
shared or owned palette (updateBones), and prepareGpuBones: the skeletal
pass (animation.ts) samples the GPU-owned slots and the CPU writes only
the slots it refused, so the two own disjoint canonical slots.

===========================================================================
*/
import type { CharacterGpuSample, CharacterPrimitive } from "@/engine/contracts/character";
import type { GpuBonesRequest } from "../internal/gpu-contract";
import type { createGpuAnimationResources } from "./animation";
import type { MatrixTarget } from "./particle-batches";
import type { Retire } from "./retirement";
import type { GeometryStores } from "./geometry-stores";
import { MATRIX_BYTES, type DrawMeta, type SharedPalette } from "./geometry-types";

type Animation = ReturnType<typeof createGpuAnimationResources>;
type Sample = CharacterGpuSample | null;

/*
================
validRevision

A palette revision: a safe, non-negative integer not behind held.
================
*/
function validRevision( revision: unknown, held: number ): revision is number {
	return typeof revision === "number" && Number.isSafeInteger( revision ) && revision >= 0 && revision >= held;
}

/*
================
validatePaletteOffsets

Every row's offset leaves room for its highest joint inside boneBytes.
================
*/
export function validatePaletteOffsets( offsets: Uint32Array | undefined, boneBytes: number, jointMaximum: number ) {
	if ( !offsets ) throw Error( "Palette offset outside bone storage" );
	const joints = boneBytes / MATRIX_BYTES;
	for ( let i = 0; i < offsets.length; i++ ) {
		if ( offsets[i]! + jointMaximum >= joints ) throw Error( "Palette offset outside bone storage" );
	}
}

/*
================
PalettePorts

What the palette owner writes through: the device, retirement, the
skeletal pass (absent without GPU animation) and the stores (the stream
writer, and the default bones a draw without its own binds).
================
*/
export type PalettePorts = {
	current: () => GPUDevice;
	retire: Retire;
	animation: Animation | undefined;
	stores: GeometryStores;
};

/*
================
createSharedPalettes
================
*/
export function createSharedPalettes( ports: PalettePorts ) {
	// One read a port (not a destructuring), so the execution map follows each
	// callback the ports carry (tools/execution/facts.mjs).
	const current = ports.current;
	const retire = ports.retire;
	const animation = ports.animation;
	const stores = ports.stores;
	const palettes = new Map<Float32Array, SharedPalette>();
	// The CPU-refused slots' bytes written beside the skeletal pass.
	let mixedCpuUploadBytes = 0;

	/*
	================
	acquire

	The GPU palette of source's bones, made on first ask. The skeleton pass
	asks before the batch's geometry is first uploaded (the batch's first
	frame), so it makes the buffer then rather than declining that frame;
	the upload then takes its reference.
	================
	*/
	function acquire( source: Float32Array ): SharedPalette {
		let palette = palettes.get( source );
		if ( palette ) return palette;
		const buffer = current().createBuffer( {
			label: "geometry-palette",
			size: source.byteLength,
			// COPY_SRC: a particle row copies its emitter palette (copyMatrix).
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
		} );
		palette = { source, buffer, refs: 0, revision: -1 };
		palettes.set( source, palette );
		return palette;
	}

	/*
	================
	writeRefused

	The CPU-owned (null) samples' slots of source, one write a run.
	================
	*/
	function writeRefused( palette: SharedPalette, primitive: CharacterPrimitive, samples: readonly Sample[] ) {
		const stride = primitive.joints.length * MATRIX_BYTES, source = palette.source;
		for ( let i = 0; i < samples.length; ) {
			if ( samples[i] !== null ) {
				i++;
				continue;
			}
			const first = i;
			while ( i < samples.length && samples[i] === null ) i++;
			const bytes = (i - first) * stride;
			current().queue.writeBuffer(
				palette.buffer,
				first * stride,
				source.buffer as ArrayBuffer,
				source.byteOffset + first * stride,
				bytes
			);
			mixedCpuUploadBytes += bytes;
		}
	}

	return {
		acquire,
		/*
		================
		release

		Drops one draw's reference; the last one releases the source's
		skeletal stream and retires the buffer.
		================
		*/
		release( palette: SharedPalette | undefined ) {
			if ( !palette || --palette.refs ) return;
			animation?.release( palette.source );
			retire( palette.buffer );
			palettes.delete( palette.source );
		},
		/*
		================
		prepareGpuBones

		Queues the skeletal pass for source at revision; false leaves the
		batch declined. An unchanged revision is already in place.
		================
		*/
		prepareGpuBones( request: GpuBonesRequest ): boolean {
			current();
			const palette = acquire( request.source ), revision = request.revision;
			if ( !validRevision( revision, palette.revision ) ) throw Error( "Invalid GPU palette revision" );
			if ( palette.revision === revision ) return true;
			if ( !animation!.prepare( request, palette.buffer ) ) return false;
			writeRefused( palette, request.primitive, request.samples );
			palette.revision = revision;
			return true;
		},
		/*
		================
		updateBones

		A draw's CPU palette: its owned bones, or its shared palette at a
		newer revision (the same source words only). Returns the bytes
		written; an unchanged shared revision writes none.
		================
		*/
		updateBones( meta: DrawMeta | undefined, bones: Float32Array, revision?: number ): number {
			if ( !meta || meta.bones === stores.defaultBones || bones.byteLength > meta.boneBytes ) {
				throw new Error( "Invalid bone palette" );
			}
			const palette = meta.palette;
			if ( !palette ) {
				stores.writeStream( meta.bones, 0, bones, meta.cpuUploads );
				return bones.byteLength;
			}
			const sameSource = bones.buffer === palette.source.buffer && bones.byteOffset === palette.source.byteOffset;
			if ( !validRevision( revision, palette.revision ) || !sameSource ) {
				throw Error( "Invalid shared palette revision" );
			}
			if ( palette.revision === revision ) return 0;
			animation?.cancel( palette.source );
			stores.writeStream( meta.bones, 0, bones, meta.cpuUploads && !animation );
			palette.revision = revision;
			return bones.byteLength;
		},
		cpuUploadBytes: () => mixedCpuUploadBytes,
		/*
		================
		copyMatrix

		Matrix matrix of source's GPU palette, as this frame's skeletal pass
		left it, copied to target; false when source has no GPU palette.
		================
		*/
		copyMatrix( source: Float32Array, matrix: number, target: MatrixTarget ): boolean {
			const palette = palettes.get( source );
			if ( !palette || palette.revision < 0 || (matrix + 1) * MATRIX_BYTES > palette.buffer.size ) return false;
			const from = matrix * MATRIX_BYTES;
			target.encoder.copyBufferToBuffer( palette.buffer, from, target.buffer, target.offset, MATRIX_BYTES );
			return true;
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			for ( const palette of palettes.values() ) palette.buffer.destroy();
			palettes.clear();
		}
	};
}

export type SharedPalettes = ReturnType<typeof createSharedPalettes>;
