/*
===========================================================================

geometry-streams.ts - writes into a live draw's vertex, index and cloth
streams

Only meshes uploaded with dynamicVertices keep a CPU mirror for position
updates (updatePositions, writeVertices); dropMirror gives it up once a
settled scene's positions are final. A terrain layer keeps none: its
members own their packed streams, and streamVertices writes a member's
stream (or a patched range of it) straight to its slot. A shared mesh's
indices never change, and a culled draw's indices are the cull pass's.
A cloth draw's stream lives after its skin entries and slot map
(cloth-stream.ts).

===========================================================================
*/
import { CLOTH_STREAM_WORDS } from "@/engine/foundation/animation/cloth-stream";
import type { GeometryDraw } from "../internal/gpu-contract";
import { DeviceDraw } from "./device-draw";
import type { createObjectCull } from "./object-cull";
import type { SharedMeshes } from "./geometry-meshes";
import type { GeometryStores } from "./geometry-stores";
import {
	COLOR_FLOATS,
	INDEX_BYTES,
	liveMeta,
	POSITION_FLOATS,
	UV_FLOATS,
	VERTEX_BYTES,
	VERTEX_FLOATS,
	WORD_BYTES,
	type DrawRegistry
} from "./geometry-types";

// Where a packed vertex keeps its uv and its colour (geometry-vertices.ts).
const VERTEX_UV = 6;
const VERTEX_COLOR = 8;
// A cloth skin table's stream starts at twice its cloth base: after the
// skin entries and the slot map.
const CLOTH_STREAM_START = 2;

type Span = [number, number];
/*
================
PositionUpdate

One updatePositions transaction: its streams, its ranges (vertex
start/count pairs, all of them when absent) and the vertex slot it
starts at (a whole mesh without one).
================
*/
export type PositionUpdate = {
	positions: Float32Array;
	colors?: Float32Array;
	uvs?: Float32Array;
	ranges?: readonly (readonly [number, number])[];
	slot?: number;
};
/*
================
StreamPorts
================
*/
export type StreamPorts = {
	current: () => GPUDevice;
	registry: DrawRegistry;
	meshes: SharedMeshes;
	stores: GeometryStores;
	objectCull: ReturnType<typeof createObjectCull>;
};

/*
================
finiteRange

Whether values[at, at + count) are all finite.
================
*/
function finiteRange( values: Float32Array | undefined, at: number, count: number ): boolean {
	if ( !values ) return true;
	for ( let c = 0; c < count; c++ ) if ( !Number.isFinite( values[at + c] ) ) return false;
	return true;
}

/*
================
mergedSpans

The ranges as sorted, merged [start, end) spans of count vertices;
throws on a range outside them. Empty ranges drop out.
================
*/
function mergedSpans( ranges: readonly (readonly [number, number])[], count: number ): Span[] {
	const spans: Span[] = [];
	for ( const [start, length] of ranges ) {
		const whole = Number.isInteger( start ) && Number.isInteger( length );
		if ( !whole || start < 0 || length < 0 || start + length > count ) throw Error( "Invalid position range" );
		if ( length ) spans.push( [ start, start + length ] );
	}
	spans.sort( ( a, b ) => a[0] - b[0] );
	let merged = 0;
	for ( const span of spans ) {
		const previous = spans[merged - 1];
		if ( previous && span[0] <= previous[1] ) previous[1] = Math.max( previous[1], span[1] );
		else spans[merged++] = span;
	}
	spans.length = merged;
	return spans;
}

/*
================
validSpanValues

Every position, colour and uv the spans name is finite.
================
*/
function validSpanValues( update: PositionUpdate, spans: readonly Span[] ): boolean {
	for ( const [start, end] of spans ) {
		for ( let i = start; i < end; i++ ) {
			const finite = finiteRange( update.positions, i * POSITION_FLOATS, POSITION_FLOATS ) &&
				finiteRange( update.colors, i * COLOR_FLOATS, COLOR_FLOATS ) &&
				finiteRange( update.uvs, i * UV_FLOATS, UV_FLOATS );
			if ( !finite ) return false;
		}
	}
	return true;
}

/*
================
copyVertex

Vertex i's position, colour and uv from update into vertices. Plain
loops: a ribbon updates its positions every frame, and a view a vertex
would allocate.
================
*/
function copyVertex( vertices: Float32Array, update: PositionUpdate, i: number ) {
	const at = i * VERTEX_FLOATS, { positions, colors, uvs } = update;
	for ( let c = 0; c < POSITION_FLOATS; c++ ) vertices[at + c] = positions[i * POSITION_FLOATS + c]!;
	for ( let c = 0; colors && c < COLOR_FLOATS; c++ ) vertices[at + VERTEX_COLOR + c] = colors[i * COLOR_FLOATS + c]!;
	for ( let c = 0; uvs && c < UV_FLOATS; c++ ) vertices[at + VERTEX_UV + c] = uvs[i * UV_FLOATS + c]!;
}

/*
================
createGeometryStreams
================
*/
export function createGeometryStreams( ports: StreamPorts ) {
	// One read a port (not a destructuring), so the execution map follows each
	// callback the ports carry (tools/execution/facts.mjs).
	const current = ports.current;
	const registry = ports.registry;
	const meshes = ports.meshes;
	const stores = ports.stores;
	const objectCull = ports.objectCull;

	/*
	================
	vertexOffset

	The byte offset of vertex base in draw's vertex buffer.
	================
	*/
	function vertexOffset( draw: GeometryDraw, base: number ): number {
		return ((draw.baseVertex ?? 0) + base) * VERTEX_BYTES;
	}

	/*
	================
	checkVertexWrite

	A packed write of vertices at vertex base fits floats.
	================
	*/
	function checkVertexWrite( base: number, vertices: Float32Array, floats: number ) {
		const whole = Number.isInteger( base ) && base >= 0 && vertices.length % VERTEX_FLOATS === 0;
		if ( !whole || base * VERTEX_FLOATS + vertices.length > floats ) throw Error( "Invalid vertex write" );
	}

	return {
		/*
		================
		updateIndices
		================
		*/
		updateIndices( draw: GeometryDraw, indices: Uint32Array ) {
			if ( draw.indirect ) throw new Error( "A culled draw's indices are the cull pass's" );
			const gpu = current(), meta = registry.metadata.get( draw );
			// Other draws read a shared mesh's indices.
			if ( meshes.shared( draw ) ) throw new Error( "A shared mesh's indices do not change" );
			if ( !registry.buffers.has( draw ) || !meta || indices.byteLength > meta.indexBytes ) {
				throw new Error( "Invalid index selection" );
			}
			if ( indices.byteLength ) {
				const at = (draw.firstIndex ?? 0) * INDEX_BYTES;
				const words = indices.buffer as ArrayBuffer;
				gpu.queue.writeBuffer( draw.indices, at, words, indices.byteOffset, indices.byteLength );
			}
			DeviceDraw.select( meta.selection, indices.length, 1 );
			objectCull.refresh( meta.selection );
		},
		/*
		================
		updatePositions

		Ranges are vertex start/count pairs. The complete transaction is
		validated before the retained CPU mirror changes or any GPU write is
		submitted. A whole mesh (no slot) covers its draw exactly; a layer
		member at any slot, the first one included, fits inside it.
		================
		*/
		updatePositions( draw: GeometryDraw, update: PositionUpdate ) {
			const meta = registry.metadata.get( draw ), count = update.positions.length / POSITION_FLOATS;
			current();
			if ( !meta ) throw Error( "Invalid position update" );
			const mirror = meta.vertices;
			if ( !mirror ) throw Error( "Geometry was uploaded without dynamicVertices" );
			const base = update.slot ?? 0, slots = mirror.length / VERTEX_FLOATS;
			const fits = update.slot === undefined ? count === slots : base + count <= slots;
			const shaped = (!update.colors || update.colors.length === count * COLOR_FLOATS) &&
				(!update.uvs || update.uvs.length === count * UV_FLOATS);
			if ( !Number.isInteger( base ) || base < 0 || !fits || !shaped ) throw Error( "Invalid position update" );
			const vertices = mirror.subarray( base * VERTEX_FLOATS, (base + count) * VERTEX_FLOATS );
			const spans = mergedSpans( update.ranges ?? [ [ 0, count ] ], count );
			if ( !validSpanValues( update, spans ) ) throw Error( "Invalid position update" );
			for ( const [start, end] of spans ) {
				for ( let i = start; i < end; i++ ) copyVertex( vertices, update, i );
				const bytes = vertexOffset( draw, base ) + start * VERTEX_BYTES;
				const span = vertices.subarray( start * VERTEX_FLOATS, end * VERTEX_FLOATS );
				stores.writeStream( draw.vertices, bytes, span );
			}
		},
		/*
		================
		writeClothStream

		Writes entries of a cloth draw's stream (CLOTH_STREAM_WORDS words a
		slot) from slot first on, after the skin entries and the slot map.
		Only an upload with a clothStream has a stream.
		================
		*/
		writeClothStream( draw: GeometryDraw, first: number, entries: Uint32Array ) {
			const meta = liveMeta( registry, draw, "Unknown geometry draw" );
			if ( !meta.clothBase ) throw Error( "Geometry was uploaded without a cloth stream" );
			const whole = Number.isInteger( first ) && first >= 0 && entries.length % CLOTH_STREAM_WORDS === 0;
			if ( !whole || first + entries.length / CLOTH_STREAM_WORDS > meta.clothSlots ) {
				throw Error( "Invalid cloth stream write" );
			}
			// The writer copies bytes, so the words travel as they are.
			const words = new Float32Array( entries.buffer, entries.byteOffset, entries.length );
			const at = (CLOTH_STREAM_START * meta.clothBase + first) * CLOTH_STREAM_WORDS * WORD_BYTES;
			stores.writeStream( meta.skin, at, words, meta.cpuUploads );
		},
		/*
		================
		writeVertices

		An interleaved overwrite (the cloth solvers' per-frame write):
		the caller's words upload as they are, with no staging through
		the mirror. A partial write still composes into the mirror, so a
		later position update (which preserves the attributes it does
		not rewrite) sees it. A write covering the whole draw replaces
		every attribute, so the mirror has nothing left to preserve and
		is given up; a position update after one is refused like a
		static draw's.
		================
		*/
		writeVertices( draw: GeometryDraw, base: number, vertices: Float32Array ) {
			const meta = registry.metadata.get( draw );
			if ( !meta?.dynamic ) throw Error( "Geometry was uploaded without dynamicVertices" );
			checkVertexWrite( base, vertices, meta.vertexFloats );
			stores.writeStream( draw.vertices, vertexOffset( draw, base ), vertices );
			if ( base === 0 && vertices.length === meta.vertexFloats ) meta.vertices = undefined;
			else if ( meta.vertices ) meta.vertices.set( vertices, base * VERTEX_FLOATS );
		},
		/*
		================
		dropMirror

		The mirror is the stream the draw was uploaded from: a settled scene's
		terrain gives it up so the scene's packed arena can be collected.
		================
		*/
		dropMirror( draw: GeometryDraw ) {
			liveMeta( registry, draw, "Stale geometry handle" ).vertices = undefined;
		},
		/*
		================
		streamVertices

		Writes a packed stream at vertex base with no CPU mirror: the caller
		keeps the stream (a terrain layer member's Geometry.vertices). Bounds
		and stride are checked as writeVertices checks them; the upload arena
		copies the bytes at admission, so the caller may change them after.
		================
		*/
		streamVertices( draw: GeometryDraw, base: number, vertices: Float32Array ) {
			const meta = liveMeta( registry, draw, "Stale geometry handle" );
			checkVertexWrite( base, vertices, meta.vertexFloats );
			stores.writeStream( draw.vertices, vertexOffset( draw, base ), vertices );
		}
	};
}

export type GeometryStreams = ReturnType<typeof createGeometryStreams>;
