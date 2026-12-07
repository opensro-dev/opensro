/*
===========================================================================

ui-anchors.ts - the UI's world anchors and view on the device

The rows placed labels name (UiAnchors, world-labels.ts) and the view the
UI vertex stage projects them through. Each is written only where it
differs from what the device already holds, so a still camera over still
actors writes nothing and a drag writes the view's 64 bytes. The table
grows by doubling; the UI owner rebuilds its bind groups then.

===========================================================================
*/
import type { UiAnchors } from "@/engine/contracts/ui";
import { ANCHOR_FLOATS } from "@/engine/foundation/ui/world-labels";
import type { Retire } from "./retirement";

// A float's bytes and a view matrix's floats.
const FLOAT_BYTES = 4;
const MATRIX_FLOATS = 16;
// Rows the table starts with; it doubles past them.
const INITIAL_SLOTS = 256;

/*
================
createUiAnchors
================
*/
export function createUiAnchors( device: GPUDevice, retire: Retire ) {
	let slots = INITIAL_SLOTS, writes = 0, bytes = 0;
	let table = createTable( slots );
	let held = new Float32Array( slots * ANCHOR_FLOATS ).fill( NaN );
	const view = device.createBuffer( {
		label: "ui-anchor-view",
		size: MATRIX_FLOATS * FLOAT_BYTES,
		usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
	} );
	const heldView = new Float32Array( MATRIX_FLOATS ).fill( NaN );

	/*
	================
	createTable
	================
	*/
	function createTable( count: number ): GPUBuffer {
		return device.createBuffer( {
			label: "ui-anchors",
			size: count * ANCHOR_FLOATS * FLOAT_BYTES,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
		} );
	}

	/*
	================
	grow

	A table for count rows; the frame that may still name the old one
	retires it.
	================
	*/
	function grow( count: number ) {
		while ( slots < count ) slots *= 2;
		retire( table );
		table = createTable( slots );
		held = new Float32Array( slots * ANCHOR_FLOATS ).fill( NaN );
	}

	/*
	================
	writeChanged

	The span of source's first floats that differs from held, written to
	buffer.
	================
	*/
	function writeChanged( buffer: GPUBuffer, source: Float32Array, mirror: Float32Array, floats: number ) {
		let first = -1, last = -1;
		for ( let k = 0; k < floats; k++ ) {
			if ( Object.is( source[k], mirror[k] ) ) continue;
			if ( first < 0 ) first = k;
			last = k;
		}
		if ( first < 0 ) return;
		const span = source.subarray( first, last + 1 );
		// The table and the view are never shared memory.
		device.queue.writeBuffer( buffer, first * FLOAT_BYTES, span as Float32Array<ArrayBuffer> );
		mirror.set( span, first );
		writes++;
		bytes += span.byteLength;
	}

	return {
		table: () => table,
		view: () => view,
		/*
		================
		write

		This frame's rows and view; true when the table was replaced.
		================
		*/
		write( anchors: UiAnchors | undefined ): boolean {
			writes = bytes = 0;
			if ( !anchors ) return false;
			const grew = anchors.count > slots;
			if ( grew ) grow( anchors.count );
			writeChanged( table, anchors.table, held, anchors.count * ANCHOR_FLOATS );
			writeChanged( view, anchors.matrix, heldView, MATRIX_FLOATS );
			return grew;
		},
		uploads: () => ({ writes, bytes }),
		/*
		================
		dispose
		================
		*/
		dispose() {
			table.destroy();
			view.destroy();
		}
	};
}
