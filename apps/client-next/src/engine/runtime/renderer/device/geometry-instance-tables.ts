/*
===========================================================================

geometry-instance-tables.ts - where a live draw draws: its instance table, row
states and transform

Owns the writes that place a draw's instances: the packed instance rows
(INSTANCE_ROW_BYTES each: matrix, opacity, palette offset, appearance and
point lights), a coalesced range of them when only some changed, the
table's growth into a larger slab range (rebinding the draw), a
rowStates draw's row-state table (binding 16, ROW_STATE_FLOATS a row:
each row's equipment glow colour and UV, so rows of several actors share
one draw and keep their own glow phases) and a non-world draw's
transform uniform.

===========================================================================
*/
import {
	createInstancePacking,
	instanceCapacity,
	INSTANCE_ROW_BYTES,
	ROW_STATE_FLOATS
} from "@/engine/foundation/rendering/geometry-instances";
import type { GeometryDraw, InstanceRows } from "../internal/gpu-contract";
import type { BufferSlice } from "./buffer-slabs";
import { DeviceDraw } from "./device-draw";
import type { createObjectCull } from "./object-cull";
import type { Retire } from "./retirement";
import type { GeometryBindings } from "./geometry-bindings";
import { validatePaletteOffsets } from "./geometry-palettes";
import type { GeometryShadows } from "./geometry-shadows";
import type { GeometryStores } from "./geometry-stores";
import { liveMeta, MATRIX_FLOATS, WORD_BYTES, type DrawMeta, type DrawRegistry } from "./geometry-types";

// A packed row's floats (packInstances) and where it keeps opacity.w, a
// cloth draw's vertex count.
const ROW_FLOATS = INSTANCE_ROW_BYTES / WORD_BYTES;
const ROW_CLOTH_BASE = 19;
// The per-row stream sizes packInstances reads: appearance, point lights.
const APPEARANCE_FLOATS = 8;
const POINT_LIGHT_FLOATS = 12;

/*
================
InstanceUpdate

One updateInstances call: the rows' matrices and optional streams, and
rows, the coalesced range that changed (every row when absent).
================
*/
export type InstanceUpdate = {
	instances: Float32Array;
	opacity?: Float32Array;
	appearance?: Float32Array;
	pointLights?: Float32Array;
	paletteOffsets?: Uint32Array;
	rows?: InstanceRows;
};
/*
================
InstancePorts
================
*/
export type InstancePorts = {
	current: () => GPUDevice;
	fail: ( error: unknown ) => void;
	registry: DrawRegistry;
	stores: GeometryStores;
	bindings: GeometryBindings;
	shadows: GeometryShadows;
	objectCull: ReturnType<typeof createObjectCull>;
	retire: Retire;
};

/*
================
markCloth

A cloth draw's instance records carry its vertex count V in opacity.w
(record float 19), which the vertex shaders read; every other draw keeps 0
there. Its skin table holds the skin entries [0, V), the slot map [V, 2V)
and the stream from 2V on (upload).
================
*/
export function markCloth( packed: Float32Array, clothBase: number ): Float32Array {
	if ( !clothBase ) return packed;
	for ( let at = ROW_CLOTH_BASE; at < packed.length; at += ROW_FLOATS ) packed[at] = clothBase;
	return packed;
}

/*
================
createGeometryInstances
================
*/
export function createGeometryInstanceTables( ports: InstancePorts ) {
	// One read a port (not a destructuring), so the execution map follows each
	// callback the ports carry (tools/execution/facts.mjs).
	const current = ports.current;
	const fail = ports.fail;
	const registry = ports.registry;
	const stores = ports.stores;
	const bindings = ports.bindings;
	const shadows = ports.shadows;
	const objectCull = ports.objectCull;
	const retire = ports.retire;
	const packInstances = createInstancePacking();

	/*
	================
	pack

	update's rows [first, end) packed, cloth marked.
	================
	*/
	function pack( meta: DrawMeta, update: InstanceUpdate, first: number, end: number ): Float32Array {
		const { instances, opacity, appearance, pointLights, paletteOffsets } = update;
		const whole = first === 0 && end * MATRIX_FLOATS === instances.length;
		const packed = whole ?
			packInstances( instances, opacity, appearance, pointLights, paletteOffsets ) :
			packInstances(
				instances.subarray( first * MATRIX_FLOATS, end * MATRIX_FLOATS ),
				opacity?.subarray( first, end ),
				appearance?.subarray( first * APPEARANCE_FLOATS, end * APPEARANCE_FLOATS ),
				pointLights?.subarray( first * POINT_LIGHT_FLOATS, end * POINT_LIGHT_FLOATS ),
				paletteOffsets?.subarray( first, end )
			);
		return markCloth( packed, meta.clothBase );
	}

	/*
	================
	selected

	The draw now draws count instances.
	================
	*/
	function selected( draw: GeometryDraw, meta: DrawMeta, count: number ): GeometryDraw {
		DeviceDraw.select( meta.selection, draw.count, count );
		objectCull.refresh( meta.selection );
		return draw;
	}

	/*
	================
	writeRows

	Only rows [first, end) changed: they alone are packed and written.
	================
	*/
	function writeRows( draw: GeometryDraw, meta: DrawMeta, update: InstanceUpdate, count: number ) {
		const { first, end } = update.rows!;
		if ( !Number.isInteger( first ) || !Number.isInteger( end ) || first < 0 || end > count ) {
			throw Error( "Invalid instance rows" );
		}
		if ( end > first ) {
			const offset = meta.instances.offset + first * INSTANCE_ROW_BYTES;
			stores.writeStream( meta.instances.buffer, offset, pack( meta, update, first, end ), meta.cpuUploads );
		}
		return selected( draw, meta, count );
	}

	/*
	================
	grow

	A table for count rows: a new range (its row states too), the draw
	rebound to it; a particle stream's draw keeps reading its slice. The
	frame's recorded passes may still read the old storage, so it retires.
	================
	*/
	function grow( draw: GeometryDraw, meta: DrawMeta, packed: Float32Array, count: number ) {
		const capacity = instanceCapacity( count );
		const storage = stores.instanceStore( capacity * INSTANCE_ROW_BYTES, meta.stores.owned );
		// The row states grow with the instances; the owner rewrites them
		// after the instances (updateRowStates).
		let rows: BufferSlice | undefined;
		try {
			rows = meta.stores.rowStates ? stores.rowStateStore( capacity ) : undefined;
			stores.writeStream( storage.binding.buffer, storage.binding.offset, packed, meta.cpuUploads );
			const own = meta.drawn.instances === meta.instances;
			const drawn = own ? { instances: storage.binding, bones: meta.drawn.bones } : meta.drawn;
			const source = { ...meta, rowStates: rows?.binding ?? meta.rowStates, drawn };
			DeviceDraw.rebind( meta.selection, bindings.drawBinding( source, draw.pipeline ), capacity );
			meta.drawn = drawn;
		} catch ( error ) {
			retire( storage );
			if ( rows ) retire( rows );
			throw error;
		}
		shadows.forget( draw );
		retire( meta.stores.instances );
		meta.stores.instances = storage;
		meta.instances = storage.binding;
		if ( !rows ) return;
		retire( meta.stores.rowStates! );
		meta.stores.rowStates = rows;
		meta.rowStates = rows.binding;
	}

	/*
	================
	growScoped

	grow under a validation scope: allocation failures report through fail.
	================
	*/
	function growScoped( draw: GeometryDraw, meta: DrawMeta, packed: Float32Array, count: number ) {
		const gpu = current();
		gpu.pushErrorScope( "validation" );
		try {
			grow( draw, meta, packed, count );
		} finally {
			gpu.popErrorScope().then( reportScope ).catch( fail );
		}
	}

	/*
	================
	reportScope
	================
	*/
	function reportScope( error: GPUError | null ) {
		if ( error ) fail( error.message );
	}

	return {
		/*
		================
		pack

		An upload's instance rows, packed with their palette offsets alone,
		cloth marked.
		================
		*/
		pack( instances: Float32Array, paletteOffsets: Uint32Array | undefined, clothBase: number ): Float32Array {
			return markCloth( packInstances( instances, undefined, undefined, undefined, paletteOffsets ), clothBase );
		},
		/*
		================
		updateInstances

		As with position, index and bone writes, the device's uncaptured
		error listener owns write failures; scopes are for allocation.
		================
		*/
		updateInstances( draw: GeometryDraw, update: InstanceUpdate ): GeometryDraw {
			current();
			if ( !registry.buffers.has( draw ) ) throw new Error( "Stale geometry handle" );
			const meta = registry.metadata.get( draw )!, count = update.instances.length / MATRIX_FLOATS;
			if ( meta.palette ) validatePaletteOffsets( update.paletteOffsets, meta.boneBytes, meta.jointMaximum );
			else if ( update.paletteOffsets ) throw Error( "Palette offsets require shared bone storage" );
			if ( update.rows && count <= draw.instanceCapacity ) return writeRows( draw, meta, update, count );
			const packed = pack( meta, update, 0, count );
			if ( count > draw.instanceCapacity ) growScoped( draw, meta, packed, count );
			else if ( packed.byteLength ) {
				stores.writeStream( meta.instances.buffer, meta.instances.offset, packed, meta.cpuUploads );
			}
			return selected( draw, meta, count );
		},
		/*
		================
		updateRowStates

		A rowStates draw's row states from row 0, ROW_STATE_FLOATS a row,
		into the staged mirror; the GPU sees them after the next flush.
		================
		*/
		updateRowStates( draw: GeometryDraw, states: Float32Array ) {
			const store = registry.metadata.get( draw )?.stores.rowStates;
			if ( !store ) throw Error( "Unknown row-state draw" );
			let valid = states.length % ROW_STATE_FLOATS === 0 && states.byteLength <= store.binding.size;
			for ( let i = 0; valid && i < states.length; i++ ) valid = Number.isFinite( states[i] );
			if ( !valid ) throw Error( "Invalid row states" );
			stores.rowStateSlabs.write( store, states, states.byteLength );
		},
		/*
		================
		updateTransform

		A world draw binds the shared world uniform: it has no transform of
		its own, and a write to one was never read.
		================
		*/
		updateTransform( draw: GeometryDraw, transform: Float32Array ) {
			const gpu = current(), meta = liveMeta( registry, draw, "Stale geometry handle" );
			if ( !meta.stores.transform ) return;
			gpu.queue.writeBuffer(
				meta.uniform.buffer,
				meta.uniform.offset,
				transform.buffer as ArrayBuffer,
				transform.byteOffset,
				transform.byteLength
			);
		}
	};
}

export type GeometryInstanceTables = ReturnType<typeof createGeometryInstanceTables>;
