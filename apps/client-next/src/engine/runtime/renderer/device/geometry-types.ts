/*
===========================================================================

geometry-types.ts - the geometry owner's draw record and stream layout

What every geometry module agrees on: the packed vertex and index
layout, a draw's record (DrawMeta: its bindings, slab ranges, skin and
bone buffers, palette and cloth layout), the registry of live draws, and
the shared mesh and palette records, and liveMeta, the one lookup that
refuses a stale handle.

===========================================================================
*/
import type { BufferSlice } from "./buffer-slabs";
import type { DeviceDraw } from "./device-draw";
import type { GeometryFold } from "./geometry-folds";
import type { GeometryPipelineState } from "./pipelines";
import type { GeometryDraw, ImageDraw } from "../internal/gpu-contract";

// The packed vertex: 14 floats, 56 bytes (geometry-vertices.ts).
export const VERTEX_FLOATS = 14;
export const VERTEX_BYTES = 56;
// A uint32 index and a float word, in bytes.
export const INDEX_BYTES = 4;
export const WORD_BYTES = 4;
// A 4x4 matrix: its floats and bytes.
export const MATRIX_FLOATS = 16;
export const MATRIX_BYTES = 64;
// A position's floats, a colour's and a uv's (updatePositions inputs).
export const POSITION_FLOATS = 3;
export const COLOR_FLOATS = 4;
export const UV_FLOATS = 2;
// A skin entry's words: four joints, then four weights.
export const SKIN_ENTRY_WORDS = 8;
export const SKIN_INFLUENCES = 4;

// A bound slab range: buffer, offset and size are all set.
export type Binding = BufferSlice["binding"];

/*
================
SharedMesh

One GPU copy of an immutable skinned mesh. arrays are the CPU arrays the
copy is made from (geometry-vertices.ts meshArrays); refs counts the draws
using it.
================
*/
export interface SharedMesh {
	readonly arrays: readonly unknown[];
	readonly vertices: GPUBuffer;
	readonly indices: GPUBuffer;
	readonly skin: GPUBuffer;
	refs: number;
}

/*
================
SharedPalette

The GPU palette of one palette source (a batch's bones), shared by the
draws that bind it; revision is the source revision it holds.
================
*/
export type SharedPalette = { source: Float32Array; buffer: GPUBuffer; refs: number; revision: number; };

/*
================
DrawStores

The slab ranges behind a draw's bindings (no transform for a world
draw); owned marks an instance table with a buffer of its own.
================
*/
export type DrawStores = {
	transform?: BufferSlice;
	material: BufferSlice;
	instances: BufferSlice;
	// The row-state table of a rowStates draw (rowStateSlabs).
	rowStates?: BufferSlice;
	owned: boolean;
	// Absent for a skinned draw, whose streams are buffers of its own.
	vertices?: BufferSlice;
	indices?: BufferSlice;
};

/*
================
DrawMeta

Everything the geometry owner keeps about one live draw.
================
*/
export type DrawMeta = {
	water: boolean;
	state: GeometryPipelineState;
	uniform: Binding;
	material: Binding;
	instances: Binding;
	// Binding 16: the row-state table of a rowStates draw.
	rowStates?: Binding;
	// A weather draw's region of the drop pool (binding 17).
	weather?: GPUBufferBinding;
	// The folded shader the scene pass draws it with (geometry-folds.ts).
	fold?: GeometryFold;
	stores: DrawStores;
	image?: ImageDraw;
	environmentImage?: ImageDraw;
	// Uploaded dynamicVertices: its vertices may be written after upload.
	// The retained mirror below serves position updates, which preserve
	// the attributes they do not rewrite; a draw fully overwritten
	// through writeVertices gives it up (geometry-streams.ts).
	dynamic: boolean;
	vertices?: Float32Array;
	// The vertex buffer's length in floats (14 a vertex), the bound of a
	// streamVertices write.
	vertexFloats: number;
	skin: GPUBuffer;
	bones: GPUBuffer;
	// What every pass of the draw binds for its instances and palette
	// (bindings 1 and 7, and the shadow casters): the draw's own
	// buffers, or a particle stream's slice of its arena output
	// (particles.ts ParticleBinding). CPU writes keep going to
	// instances and bones. Stable objects: binding caches compare them.
	drawn: { instances: Binding; bones: GPUBufferBinding; };
	// The stream keeps this callback for every arena relocation.
	bindParticles?: ( binding: DrawMeta["drawn"] ) => void;
	// A GPU-culled character draw's compact tables (instance-cull.ts): the
	// main pass binds these in place of drawn.instances and rowStates;
	// shadows, picking and every writer keep the source tables.
	compacted?: { instances: Binding; rowStates?: Binding; };
	// A cloth mesh's vertex count, where its slot map starts in the skin
	// table, its stream starting at twice that (cloth-stream.ts); 0 for
	// any other draw.
	clothBase: number;
	// The cloth stream's entries: one a slot.
	clothSlots: number;
	// The bone and index buffers' sizes, read once: a GPUBuffer's size
	// crosses into the browser on every read, and updates run every frame.
	boneBytes: number;
	// Particle-capable owned palettes and instances may be written by compute.
	cpuUploads: boolean;
	indexBytes: number;
	palette?: SharedPalette;
	jointMaximum: number;
	// Lightmaps and decals sample with clamped addressing.
	clampedSampling: boolean;
	// The material uniform's TEXTUREFACTOR offset in bytes (its last vec4).
	textureFactorOffset: number;
	// The material's skin.x (geometry-material.ts paletteStride), which the
	// instance cull carries in a job instead of binding the material.
	paletteStride: number;
	// stores.material is a dynamicMaterialSlabs range (Geometry.dynamicMaterial).
	dynamicMaterial: boolean;
	// The draw handle itself, which this owner updates in place.
	selection: DeviceDraw;
};

/*
================
DrawRegistry

The live draws: each one's record and the buffers it owns outright.
================
*/
export type DrawRegistry = {
	readonly metadata: Map<GeometryDraw, DrawMeta>;
	readonly buffers: Map<GeometryDraw, GPUBuffer[]>;
};

/*
================
liveMeta

draw's record, or a thrown message: a stale or foreign handle.
================
*/
export function liveMeta( registry: DrawRegistry, draw: GeometryDraw, message: string ): DrawMeta {
	const meta = registry.metadata.get( draw );
	if ( !meta ) throw Error( message );
	return meta;
}
