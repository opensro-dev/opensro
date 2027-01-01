/*
===========================================================================

geometry-meshes.ts - shared skinned meshes and skin tables

An immutable skinned mesh uploaded by several draws (a body part or worn
item in every character batch that holds it) has one GPU copy of its
vertex stream, indices and skin table, shared by those draws. Owns those
copies, which draw uses which, and the skin table layout: each vertex's
four joints and four weights interleaved, as the skinning shaders read
it. A cloth draw reads a table of its own, which holds its solver's slot
map and stream as well (cloth-stream.ts).

===========================================================================
*/
import { freeBytes } from "@/engine/foundation/binary/free-bytes";
import type { Geometry } from "@/engine/contracts/geometry";
import { CLOTH_NO_SLOT, CLOTH_STREAM_WORDS } from "@/engine/foundation/animation/cloth-stream";
import { meshArrays, packGeometryVertices, sameMesh } from "@/engine/foundation/rendering/geometry-vertices";
import type { GeometryDraw } from "../internal/gpu-contract";
import type { Retire } from "./retirement";
import {
	POSITION_FLOATS,
	SKIN_ENTRY_WORDS,
	SKIN_INFLUENCES,
	VERTEX_FLOATS,
	WORD_BYTES,
	type SharedMesh
} from "./geometry-types";

/*
================
packedVertices

data's interleaved vertex stream: the asset worker's packing when it has
one (terrain), else packed here.
================
*/
export function packedVertices( data: Geometry ): Float32Array {
	const packed = data.vertices?.length === data.positions.length / POSITION_FLOATS * VERTEX_FLOATS;
	return packed ? data.vertices! : packGeometryVertices( data );
}

/*
================
keptVertices

data's uploaded vertex stream while a later stream write still reads it
(dynamicVertices); else undefined, and a stream packed only for the upload
is freed.
================
*/
export function keptVertices( data: Geometry, packed: Float32Array ): Float32Array | undefined {
	if ( data.dynamicVertices ) return packed;
	if ( packed !== data.vertices ) freeBytes( packed );
	return undefined;
}

/*
================
packSkinTable

data's skin table: a skin entry a vertex (four joints, then four
weights). A cloth mesh (clothBase, its vertex count) adds a slot map of
one entry a vertex (word 0: the vertex's stream slot, or CLOTH_NO_SLOT),
then the stream's entries, all zero: until the owner writes it, the GPU
skins every vertex.
================
*/
export function packSkinTable( data: Geometry, clothBase: number ): Uint32Array {
	const vertices = data.joints!.length / SKIN_INFLUENCES, slots = data.clothStream?.length ?? 0;
	const entries = vertices + (clothBase ? vertices + slots : 0);
	const packed = new ArrayBuffer( entries * CLOTH_STREAM_WORDS * WORD_BYTES );
	const joints = new Uint32Array( packed ), weights = new Float32Array( packed );
	for ( let v = 0; v < vertices; v++ ) {
		for ( let c = 0; c < SKIN_INFLUENCES; c++ ) {
			joints[v * SKIN_ENTRY_WORDS + c] = data.joints![v * SKIN_INFLUENCES + c]!;
			weights[v * SKIN_ENTRY_WORDS + SKIN_INFLUENCES + c] = data.weights![v * SKIN_INFLUENCES + c]!;
		}
	}
	if ( !clothBase ) return joints;
	for ( let v = 0; v < vertices; v++ ) joints[(clothBase + v) * SKIN_ENTRY_WORDS] = CLOTH_NO_SLOT;
	for ( let k = 0; k < slots; k++ ) joints[(clothBase + data.clothStream![k]!) * SKIN_ENTRY_WORDS] = k;
	return joints;
}

/*
================
createSharedMeshes
================
*/
export function createSharedMeshes( retire: Retire ) {
	// The shared skinned meshes by their positions array, and the one each
	// draw uses.
	const meshes = new Map<Float32Array, SharedMesh[]>();
	const drawMeshes = new Map<GeometryDraw, SharedMesh>();

	/*
	================
	create

	A new GPU copy of data's mesh; a failed buffer destroys the ones made.
	================
	*/
	function create( gpu: GPUDevice, data: Geometry, arrays: readonly unknown[] ): SharedMesh {
		const made: GPUBuffer[] = [];
		const store = ( label: string, source: Float32Array | Uint32Array, usage: number ) => {
			const size = source.byteLength;
			const buffer = gpu.createBuffer( { label, size, usage: usage | GPUBufferUsage.COPY_DST } );
			made.push( buffer );
			gpu.queue.writeBuffer( buffer, 0, source.buffer as ArrayBuffer, source.byteOffset, source.byteLength );
			return buffer;
		};
		try {
			const packed = packedVertices( data );
			const vertices = store( "geometry-vertices", packed, GPUBufferUsage.VERTEX );
			keptVertices( data, packed );
			return {
				arrays,
				vertices,
				indices: store( "geometry-indices", data.indices, GPUBufferUsage.INDEX ),
				skin: store( "geometry-skin", packSkinTable( data, 0 ), GPUBufferUsage.STORAGE ),
				refs: 1
			};
		} catch ( error ) {
			for ( const buffer of made ) buffer.destroy();
			throw error;
		}
	}

	/*
	================
	release

	Drops one use of a shared mesh; the last one retires its buffers.
	================
	*/
	function release( mesh: SharedMesh | undefined ) {
		if ( !mesh || --mesh.refs > 0 ) return;
		const positions = mesh.arrays[0] as Float32Array, list = meshes.get( positions ) ?? [];
		list.splice( list.indexOf( mesh ), 1 );
		if ( !list.length ) meshes.delete( positions );
		retire( mesh.vertices );
		retire( mesh.indices );
		retire( mesh.skin );
	}

	return {
		/*
		================
		acquire

		The GPU copy of an immutable skinned mesh, made on its first upload
		and counted on every later one.
		================
		*/
		acquire( gpu: GPUDevice, data: Geometry ): SharedMesh {
			const arrays = meshArrays( data ), list = meshes.get( data.positions ) ?? [];
			const found = list.find( mesh => sameMesh( mesh.arrays, arrays ) );
			if ( found ) {
				found.refs++;
				return found;
			}
			const mesh = create( gpu, data, arrays );
			list.push( mesh );
			meshes.set( data.positions, list );
			return mesh;
		},
		/*
		================
		bind

		Records that draw uses mesh.
		================
		*/
		bind( draw: GeometryDraw, mesh: SharedMesh ) {
			drawMeshes.set( draw, mesh );
		},
		/*
		================
		shared

		Whether draw reads a shared mesh (whose indices never change).
		================
		*/
		shared: ( draw: GeometryDraw ): boolean => drawMeshes.has( draw ),
		release,
		/*
		================
		releaseDraw

		draw's use of its shared mesh, if any, ends.
		================
		*/
		releaseDraw( draw: GeometryDraw ) {
			const mesh = drawMeshes.get( draw );
			drawMeshes.delete( draw );
			release( mesh );
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			for ( const list of meshes.values() ) {
				for ( const mesh of list ) {
					mesh.vertices.destroy();
					mesh.indices.destroy();
					mesh.skin.destroy();
				}
			}
			meshes.clear();
			drawMeshes.clear();
		}
	};
}

export type SharedMeshes = ReturnType<typeof createSharedMeshes>;
