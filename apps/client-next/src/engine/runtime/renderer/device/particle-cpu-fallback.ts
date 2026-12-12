/*
===========================================================================

particle-cpu-fallback.ts - particle presentation on the CPU

Degraded fallback when the device driver rejects the particle-presentation
compute pipeline: each slot of a stream is evaluated here, as the shader
would (particle-shader.ts), and the stream's own instance and palette
buffers are written directly. The draw then reads its own buffers, not an
arena slice.

===========================================================================
*/
import { followMatrix } from "@/engine/foundation/animation/particle-holder-link";
import { ROTATION_WORK, turnByStep } from "@/engine/foundation/animation/particle-presentation";
import {
	ACTOR_FOLLOW,
	ACTOR_FRACTION,
	ACTOR_OPACITY,
	ACTOR_PALETTE,
	ACTOR_TIME,
	ACTOR_TINT,
	PARTICLE_ACTOR,
	PARTICLE_RECORD,
	PARTICLE_VIEW_NONE,
	PARTICLE_VIEW_V,
	RECORD_BIRTH,
	RECORD_FLAGS,
	RECORD_LIVE,
	RECORD_MATRIX,
	RECORD_MATRIX_STEP,
	RECORD_MOTION,
	RECORD_POSITION,
	RECORD_POSITION_MOTION,
	RECORD_PRESENTED,
	RECORD_ROTATION,
	RECORD_ROTATION_STEP,
	RECORD_SCALE,
	RECORD_SCALE_MOTION,
	RECORD_TICK,
	particleTintChannel,
	RECORD_VELOCITY
} from "@/engine/foundation/animation/particle-records";
import { multiply } from "@/engine/foundation/math/pose-math";
import { faceEffectMesh } from "@/engine/foundation/rendering/effect-billboard";
import type { GpuWork } from "@/engine/foundation/rendering/gpu-work";
import {
	FRAME_FLOATS,
	FRAME_FPS,
	FRAME_FRAMES,
	FRAME_LIFETIME,
	FRAME_LOOP,
	INSTANCE_FLOATS,
	PALETTE_FLOATS,
	PARAMS_FLOATS,
	type Stream,
	streamSize,
	WORD_GRAPH,
	WORD_STEP_SAMPLING,
	WORD_VIEW
} from "./particle-layout";

// Ticks a second: a record's tick fraction is its age in ticks past it.
const TICKS_PER_SECOND = 20;
// A 4x4 matrix's floats, its translation row and the axes it moves.
const MATRIX_FLOATS = 16;
const TRANSLATION = 12;
const AXES = 3;
const ROW = 4;
// The frame's view rows (right, up, eye) and the view matrix columns
// they fill.
const VIEW_RIGHT = 12;
const VIEW_UP = 16;
const VIEW_EYE = 20;
const COLUMN_RIGHT = 0;
const COLUMN_UP = 1;
const COLUMN_EYE = 3;
// A loop flag reads set above one half.
const LOOP_SET = .5;
// An instance's opacity word, material colour and texture window.
const INSTANCE_OPACITY = 16;
const INSTANCE_COLOR = 20;
const INSTANCE_WINDOW = 24;
// The colour channels a tint multiplies.
const RGB = 3;
// Without material frames: white, and the whole texture (its scale).
const PLAIN_COLOR = [ 1, 1, 1, 1 ] as const;
const PLAIN_WINDOW = [ 1, 1 ] as const;

const work = new Float64Array( ROTATION_WORK );
const matrix = new Float32Array( MATRIX_FLOATS );
const rotation = new Float32Array( MATRIX_FLOATS );
const palette = new Float32Array( MATRIX_FLOATS );
const paletteCopy = new Float32Array( MATRIX_FLOATS );
const view = new Float32Array( MATRIX_FLOATS );

/*
================
Slot

One slot being evaluated: its record offset, actor row and timing.
================
*/
type Slot = { at: number; row: number; age: number; fraction: number; presented: boolean; };

/*
================
loadView

The frame's view rows into the view matrix the billboards face.
================
*/
function loadView( frame: Float32Array ) {
	for ( let k = 0; k < AXES; k++ ) {
		view[k * ROW + COLUMN_RIGHT] = frame[VIEW_RIGHT + k]!;
		view[k * ROW + COLUMN_UP] = frame[VIEW_UP + k]!;
		view[k * ROW + COLUMN_EYE] = frame[VIEW_EYE + k]!;
	}
}

/*
================
slotAge

The slot's age in its loop, or -1 when it shows nothing.
================
*/
function slotAge( stream: Stream, at: number, row: number ): number {
	const frame = stream.frame, data = stream.records, lifetime = frame[FRAME_LIFETIME]!;
	let age = frame[row + ACTOR_TIME]! - data[at + RECORD_BIRTH]!;
	if ( frame[FRAME_LOOP]! > LOOP_SET && age >= 0 && lifetime > 0 ) age %= lifetime;
	if ( !(data[at + RECORD_FLAGS]! & RECORD_LIVE) || age < 0 || age >= lifetime ) return -1;
	return age;
}

/*
================
turn

source turned by its step at fraction, into out.
================
*/
function turn( data: Float32Array, source: number, step: number, fraction: number, out: Float32Array ) {
	const s = data.subarray( source, source + MATRIX_FLOATS );
	turnByStep( s, data[step]!, data[step + 1]!, data[step + 2]!, data[step + 3]!, fraction, out, 0, work );
}

/*
================
placeMatrix

The slot's world matrix: turned, moved and following its holder.
================
*/
function placeMatrix( stream: Stream, slot: Slot ) {
	const data = stream.records, at = slot.at;
	turn( data, at + RECORD_MATRIX, at + RECORD_MATRIX_STEP, slot.fraction, matrix );
	for ( let axis = 0; axis < AXES; axis++ ) {
		const moved = data[at + RECORD_MATRIX + TRANSLATION + axis]! + data[at + RECORD_MOTION + axis]! * slot.fraction;
		matrix[TRANSLATION + axis] = moved;
	}
	followMatrix( data[at + RECORD_FLAGS]!, stream.frame, slot.row + ACTOR_FOLLOW, matrix, 0 );
}

/*
================
scalePalette

A presented slot's palette scaled, and (without a graph) offset.
================
*/
function scalePalette( stream: Stream, slot: Slot, graph: boolean ) {
	const data = stream.records, at = slot.at, f = slot.fraction;
	for ( let axis = 0; axis < AXES; axis++ ) {
		const scale = data[at + RECORD_SCALE + axis]! + data[at + RECORD_SCALE_MOTION + axis]! * f;
		for ( let k = 0; k < AXES; k++ ) palette[axis * ROW + k]! *= scale;
		if ( graph ) continue;
		palette[TRANSLATION + axis]! += data[at + RECORD_POSITION + axis]! +
			data[at + RECORD_POSITION_MOTION + axis]! * f;
	}
}

/*
================
face

The palette turned to face the view (or along the velocity).
================
*/
function face( stream: Stream, slot: Slot, mode: number ) {
	const data = stream.records, at = slot.at + RECORD_VELOCITY;
	const velocity = slot.presented ? [ data[at]!, data[at + 1]!, data[at + 2]! ] as const : undefined;
	faceEffectMesh( palette, 0, matrix, view, mode === PARTICLE_VIEW_V ? "v" : "camera", velocity );
}

/*
================
rotatePalette

A presented slot's own rotation, after the billboard.
================
*/
function rotatePalette( stream: Stream, slot: Slot ) {
	turn( stream.records, slot.at + RECORD_ROTATION, slot.at + RECORD_ROTATION_STEP, slot.fraction, rotation );
	paletteCopy.set( palette );
	multiply( paletteCopy, rotation, palette );
}

/*
================
writeMaterial

The slot's material colour and texture window, sampled at its age.
================
*/
function writeMaterial( stream: Stream, instances: Float32Array, out: number, age: number ) {
	const frame = stream.frame, count = frame[FRAME_FRAMES]!;
	if ( count <= 0 || !stream.frames ) {
		instances.set( PLAIN_COLOR, out + INSTANCE_COLOR );
		instances.set( PLAIN_WINDOW, out + INSTANCE_WINDOW );
		return;
	}
	const colors = stream.frames.colors, windows = stream.frames.windows;
	const position = Math.max( 0, Math.min( count - 1, age * frame[FRAME_FPS]! ) );
	const index = Math.floor( position ), next = Math.min( count - 1, index + 1 );
	const blend = stream.words[WORD_STEP_SAMPLING] === 1 ? 0 : position - index;
	for ( let c = 0; c < FRAME_FLOATS; c++ ) {
		const color = colors[index * FRAME_FLOATS + c]! * (1 - blend) + colors[next * FRAME_FLOATS + c]! * blend;
		instances[out + INSTANCE_COLOR + c] = color;
		instances[out + INSTANCE_WINDOW + c] = windows[index * FRAME_FLOATS + c]!;
	}
}

/*
================
evaluateSlot

One live slot's instance and palette.
================
*/
function evaluateSlot( stream: Stream, slot: Slot, out: { instances: Float32Array; bones: Float32Array; }, s: number ) {
	const frame = stream.frame, graph = stream.words[WORD_GRAPH] === 1, mode = stream.words[WORD_VIEW]!;
	placeMatrix( stream, slot );
	palette.set( frame.subarray( slot.row + ACTOR_PALETTE, slot.row + ACTOR_PALETTE + MATRIX_FLOATS ) );
	if ( slot.presented ) scalePalette( stream, slot, graph );
	if ( mode !== PARTICLE_VIEW_NONE ) face( stream, slot, mode );
	if ( slot.presented ) rotatePalette( stream, slot );
	const at = s * INSTANCE_FLOATS;
	out.instances.set( matrix, at );
	out.instances[at + INSTANCE_OPACITY] = frame[slot.row + ACTOR_OPACITY]!;
	writeMaterial( stream, out.instances, at, slot.age );
	// particle-shader.ts tintOf: the actor's tint multiplies the colour.
	const tint = frame[slot.row + ACTOR_TINT]!;
	for ( let c = 0; tint && c < RGB; c++ ) out.instances[at + INSTANCE_COLOR + c]! *= particleTintChannel( tint, c );
	out.bones.set( palette, s * PALETTE_FLOATS );
}

/*
================
fraction

The slot's tick fraction: the graph's, or its age past its tick.
================
*/
function fraction( stream: Stream, at: number, row: number, age: number ): number {
	const graph = stream.words[WORD_GRAPH] === 1;
	const raw = graph ?
		stream.frame[row + ACTOR_FRACTION]! :
		age * TICKS_PER_SECOND - stream.records[at + RECORD_TICK]!;
	return Math.max( 0, Math.min( 1, raw ) );
}

/*
================
evaluateCpuStream

Every slot of stream evaluated and its draw's buffers written; the slots
evaluated.
================
*/
export function evaluateCpuStream( device: GPUDevice, stream: Stream, gpuWork: GpuWork | undefined ): number {
	const size = streamSize( stream );
	const out = {
		instances: new Float32Array( size * INSTANCE_FLOATS ),
		bones: new Float32Array( size * PALETTE_FLOATS )
	};
	const slot: Slot = { at: 0, row: 0, age: 0, fraction: 0, presented: false };
	loadView( stream.frame );
	for ( let s = 0; s < size; s++ ) {
		slot.at = s * PARTICLE_RECORD;
		slot.row = PARAMS_FLOATS + Math.floor( s / stream.slots ) * PARTICLE_ACTOR;
		slot.age = slotAge( stream, slot.at, slot.row );
		if ( slot.age < 0 ) continue;
		slot.fraction = fraction( stream, slot.at, slot.row, slot.age );
		slot.presented = (stream.records[slot.at + RECORD_FLAGS]! & RECORD_PRESENTED) !== 0;
		evaluateSlot( stream, slot, out, s );
	}
	device.queue.writeBuffer( stream.instances, 0, out.instances.buffer, 0, out.instances.byteLength );
	gpuWork?.noteUpload( out.instances.byteLength );
	device.queue.writeBuffer( stream.bones, 0, out.bones.buffer, 0, out.bones.byteLength );
	gpuWork?.noteUpload( out.bones.byteLength );
	stream.dirtyStart = size;
	stream.dirtyEnd = 0;
	stream.initialized = true;
	return size;
}
