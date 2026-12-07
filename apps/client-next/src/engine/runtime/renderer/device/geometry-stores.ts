/*
===========================================================================

geometry-stores.ts - where draws' bytes live: slabs, owned buffers and
the stream writer

Per-draw uniforms, materials, instance tables, row states, vertices and
indices are slab ranges (buffer-slabs.ts): thousands of small buffers
each cost the GPU process an allocation. A particle presentation copies
whole instance tables (particles.ts), so a draw that may present one
keeps an instance buffer of its own. Dynamic materials and row states
are staged slabs: their per-frame writes land in a CPU mirror that one
flush a slab sends before each frame submit. CPU streams go through the
upload arena (geometry-uploads.ts), which submits them before the frame's
compute and render work. Owns the world uniform and the default skin
and bones a draw without its own binds, too.

===========================================================================
*/
import { ROW_STATE_FLOATS } from "@/engine/foundation/rendering/geometry-instances";
import type { GpuWork } from "@/engine/foundation/rendering/gpu-work";
import { createBufferSlabs, createStagedSlabs, type BufferSlice } from "./buffer-slabs";
import { createGeometryUploads } from "./geometry-uploads";
import type { Retire } from "./retirement";
import { INDEX_BYTES, MATRIX_BYTES, SKIN_ENTRY_WORDS, VERTEX_BYTES, WORD_BYTES, type Binding } from "./geometry-types";

// The default skin table holds one skin entry; the default bones one matrix.
const DEFAULT_SKIN_BYTES = SKIN_ENTRY_WORDS * WORD_BYTES;

/*
================
StorePorts
================
*/
export type StorePorts = {
	created: GPUDevice;
	current: () => GPUDevice;
	retire: Retire;
	work?: GpuWork;
};

/*
================
createGeometryStores
================
*/
export function createGeometryStores( ports: StorePorts ) {
	// One read a port (not a destructuring), so the execution map follows each
	// callback the ports carry (tools/execution/facts.mjs).
	const created = ports.created;
	const current = ports.current;
	const retire = ports.retire;
	const work = ports.work;
	const uploads = createGeometryUploads( created, retire, work );
	const instanceUsage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
	const uniformUsage = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
	const transformSlabs = createBufferSlabs( created, "geometry-transform", uniformUsage, retire );
	const materialSlabs = createBufferSlabs( created, "geometry-material", uniformUsage, retire );
	const instanceSlabs = createBufferSlabs( created, "geometry-instances", instanceUsage, retire );
	// Materials rewritten every frame, apart from the static ones: a flush
	// writes a slab's span from its lowest to its highest written range.
	const dynamicMaterialSlabs = createStagedSlabs( created, "geometry-material-dynamic", uniformUsage, retire );
	// Row states (Geometry.rowStates), rewritten every frame like the
	// dynamic materials and flushed with them.
	const rowStateSlabs = createStagedSlabs(
		created,
		"geometry-row-states",
		GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
		retire
	);
	// Vertex and index ranges align to their element: a draw addresses them
	// by baseVertex and firstIndex.
	const vertexSlabs = createBufferSlabs(
		created,
		"geometry-vertices",
		GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
		retire,
		VERTEX_BYTES
	);
	// STORAGE too: the index cull pass packs a culled draw's indices into
	// its own range of these buffers (index-cull.ts).
	const indexSlabs = createBufferSlabs(
		created,
		"geometry-indices",
		GPUBufferUsage.INDEX | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
		retire,
		INDEX_BYTES
	);
	// Every buffer is labelled: a validation error names the resource it rejects.
	const worldUniform = created.createBuffer( {
		label: "geometry-world",
		size: MATRIX_BYTES,
		usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
	} );
	// World draws bind the shared world uniform, not a transform of their own.
	const worldBinding: Binding = Object.freeze( { buffer: worldUniform, offset: 0, size: MATRIX_BYTES } );
	const defaultSkin = created.createBuffer( {
		label: "geometry-default-skin",
		size: DEFAULT_SKIN_BYTES,
		usage: GPUBufferUsage.STORAGE
	} );
	const defaultBones = created.createBuffer( {
		label: "geometry-default-bones",
		size: MATRIX_BYTES,
		usage: GPUBufferUsage.STORAGE
	} );
	const defaultBonesBinding: GPUBufferBinding = Object.freeze( { buffer: defaultBones } );
	const ownedInstances = new Set<GPUBuffer>();

	return {
		uploads,
		transformSlabs,
		materialSlabs,
		dynamicMaterialSlabs,
		rowStateSlabs,
		vertexSlabs,
		indexSlabs,
		worldUniform,
		worldBinding,
		defaultSkin,
		defaultBones,
		defaultBonesBinding,
		/*
		================
		instanceStore

		An instance table of bytes: a slab range, or a buffer of its own for
		a draw that may present particles.
		================
		*/
		instanceStore( bytes: number, owned: boolean ): BufferSlice {
			if ( !owned ) return instanceSlabs.allocate( bytes );
			const buffer = created.createBuffer( { label: "geometry-instances", size: bytes, usage: instanceUsage } );
			ownedInstances.add( buffer );
			return {
				binding: Object.freeze( { buffer, offset: 0, size: bytes } ),
				destroy() {
					ownedInstances.delete( buffer );
					buffer.destroy();
				}
			};
		},
		/*
		================
		rowStateStore

		A rowStates draw's table for capacity rows, zeroed: a staged mirror is
		its range's whole truth, and a recycled range holds another draw's rows.
		================
		*/
		rowStateStore( capacity: number ): BufferSlice {
			const floats = capacity * ROW_STATE_FLOATS, store = rowStateSlabs.allocate( floats * WORD_BYTES );
			rowStateSlabs.write( store, new Float32Array( floats ), floats * WORD_BYTES );
			return store;
		},
		/*
		================
		writeStream

		A CPU stream through the upload arena; GPU-written palettes and
		particle streams (cpu false) keep their immediate path.
		================
		*/
		writeStream( buffer: GPUBuffer, offset: number, data: Float32Array, cpu = true ) {
			const gpu = current();
			if ( cpu ) uploads.write( buffer, offset, data );
			else gpu.queue.writeBuffer( buffer, offset, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength );
		},
		/*
		================
		flush

		The dynamic materials' and the row states' updates, one write a slab.
		================
		*/
		flush() {
			dynamicMaterialSlabs.flush();
			rowStateSlabs.flush();
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			uploads.dispose();
			transformSlabs.dispose();
			materialSlabs.dispose();
			dynamicMaterialSlabs.dispose();
			rowStateSlabs.dispose();
			instanceSlabs.dispose();
			vertexSlabs.dispose();
			indexSlabs.dispose();
			for ( const buffer of ownedInstances ) buffer.destroy();
			ownedInstances.clear();
			worldUniform.destroy();
			defaultSkin.destroy();
			defaultBones.destroy();
		}
	};
}

export type GeometryStores = ReturnType<typeof createGeometryStores>;
