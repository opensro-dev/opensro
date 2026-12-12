/*
===========================================================================

particle-records.ts - the tick state an emitted particle is drawn from

Emitted particles tick at 20 Hz (particle-presentation.ts) and are drawn
at the display rate. Everything a frame needs to draw a particle that the
tick does not change, it changes only at a tick: so the CPU writes one
record per particle slot when its tick state changes, and the GPU
presentation pass (runtime/renderer/device/particle-shader.ts) turns the
records into instance matrices, palettes and appearance every frame.

A record holds a tick's values and the motion of its last tick; the pass
continues that motion by the frame's fraction of the next tick: linearly
for position and scale, by turnByStep for rotation (as
ribbonElementFrames does on the CPU). Rotation motion is a step (axis
and angle, tickRotationStep), found once a tick.

A particle graph's records are written by its tick on the GPU
(runtime/renderer/device/particle-graph-shader.ts), once per tick, into
the instance's state; a stream copies them there as a block. The ribbon
tick frames beside them are the same tick values, which the GPU ribbon
pass continues (particle-ribbon-shader.ts).

The layout is the WGSL Record struct: vec3 members are followed by one
scalar, so every group fills 16 bytes.

===========================================================================
*/

import type { ParticleInstance } from "@/engine/foundation/animation/particle-program";
import { tickRotationStep } from "@/engine/foundation/animation/particle-presentation";

// Floats in one slot's record.
export const PARTICLE_RECORD = 64;
// The instance matrix at the tick (graph: the element frame at its
// position; otherwise the birth matrix), its rotation step and its motion.
export const RECORD_MATRIX = 0;
export const RECORD_MATRIX_STEP = 16;
export const RECORD_MOTION = 20;
export const RECORD_FLAGS = 23;
// The particle program's own pose: position, scale and rotation with
// their last tick motion, its velocity (ViewVBillboard), its tick and its
// birth in seconds (the age the draw is timed by).
export const RECORD_POSITION = 24;
export const RECORD_TICK = 27;
export const RECORD_POSITION_MOTION = 28;
export const RECORD_BIRTH = 31;
export const RECORD_SCALE = 32;
export const RECORD_SCALE_MOTION = 36;
export const RECORD_ROTATION = 40;
export const RECORD_ROTATION_STEP = 56;
export const RECORD_VELOCITY = 60;
// GPU ticks (device/particle-shader.ts advanceTicks): the random cursor a
// particle's reserved scale draws continue from, beside the scale; the
// region it was born in, beside the velocity.
export const RECORD_RANDOM = 35;
export const RECORD_REGION = 63;

// Floats of one ribbon tick frame (beside a graph's records): the element
// frame's last tick rotation step (axis xyz, angle), its own last tick
// motion, 1 while its element is live (word 7).
export const RIBBON_TICK = 8;
export const RIBBON_STEP = 0;
export const RIBBON_MOTION = 4;

// RECORD_FLAGS bits. LIVE: the slot holds a particle. PRESENTED: it has a
// program pose (a plain emitted mesh has none and keeps its palette). The
// holder links (particle-holder-link.ts LINK_*) take bits 4, 8 and 16.
export const RECORD_LIVE = 1;
export const RECORD_PRESENTED = 2;
// A GPU-tick birth recorded at the CPU's transform, which the pass moves
// onto the actor's GPU follow at its first draw (particle-shader.ts
// rebaseBirth). Until then the matrix step and motion words hold the
// birth's transform terms (writeRebaseTerms), and the flags above
// REBASE_POINT_SHIFT count its position terms that are points.
export const RECORD_REBASE = 32;
export const REBASE_POINT_SHIFT = 6;
// Words of the step and motion vec4s the terms take: velocity terms and
// their point count, then position terms (RECORD_MATRIX_STEP, its fourth
// word, RECORD_MOTION).
const TERMS_VELOCITY = 16;
const TERMS_VELOCITY_POINTS = 19;
const TERMS_POSITION = 20;

// Floats in one actor row: time, opacity, graph tick fraction, padding,
// the palette every particle of the actor starts from, then a graph's
// holder follow (particle-holder-link.ts) its linked elements ride this frame.
export const ACTOR_TIME = 0;
export const ACTOR_OPACITY = 1;
export const ACTOR_FRACTION = 2;
export const ACTOR_PALETTE = 4;
export const ACTOR_FOLLOW = 20;
// ACTOR_FOLLOW + HOLDER_FOLLOW (particle-holder-link.ts); the shader's ACTOR_ROW
// is this in vec4s.
export const PARTICLE_ACTOR = 40;
// A retained graph row (particle-streams.ts writeRetainedRow) names its
// graph's frame (device/particle-graph-frames.ts) in place of the clock:
// its slot in ACTOR_TIME's word and the slot's generation in
// ACTOR_FRACTION's, beside its opacity and the palette.
export const ACTOR_GRAPH_SLOT = 0;
export const ACTOR_GRAPH_GENERATION = 2;
// And the view header of its characters pass (ParticleGraphs claimView) in
// the padding word: the portrait's camera never faces the world's rows.
export const ACTOR_GRAPH_VIEW = 3;
// Its record source, in the pivot's words (the graph frame carries the
// pivot): the word its records start at in its graph state page, the page,
// and how many records it reads (device/particle-graphs.ts recordSource),
// as u32 words; written by the device when the row changes owner.
export const ACTOR_GRAPH_RECORDS = 36;
export const ACTOR_GRAPH_PAGE = 37;
export const ACTOR_GRAPH_COUNT = 38;
// Port-only, custom: the row's last word (the pivot's w, free in both row
// kinds) is the actor's particle tint (CharacterActor.particleTint), packed
// by particleTintWord; zero leaves the particles their own colour.
export const ACTOR_TINT = 39;
// particleTintWord's packing: 8 bits a channel, red highest, plus one so
// that zero means no tint; at most 2^24, exact in a float.
const TINT_LEVELS = 255;
const TINT_RED = 65536;
const TINT_GREEN = 256;

// The EFP view modes (effect-billboard.ts) as the pass numbers them.
export const PARTICLE_VIEW_NONE = 0;
export const PARTICLE_VIEW_CAMERA = 1;
export const PARTICLE_VIEW_Y = 2;
export const PARTICLE_VIEW_V = 3;

/*
================
particleView
================
*/
export function particleView( mode: "camera" | "y" | "v" | undefined ): number {
	return mode === "camera" ?
		PARTICLE_VIEW_CAMERA :
		mode === "y" ?
		PARTICLE_VIEW_Y :
		mode === "v" ?
		PARTICLE_VIEW_V :
		PARTICLE_VIEW_NONE;
}

/*
================
writeTickPose

The program pose part of a record: the state at its latest tick and the
motion of that tick (none before the first tick), of an emitted
particle (the GPU graph tick writes a graph element's).
================
*/
function writeTickPose( records: Float32Array, at: number, state: ParticleInstance, work: Float64Array ): void {
	const previous = state.previous;
	for ( let axis = 0; axis < 3; axis++ ) {
		const position = state.position[axis]!, scale = state.scale[axis]!;
		records[at + RECORD_POSITION + axis] = position;
		records[at + RECORD_SCALE + axis] = scale;
		records[at + RECORD_POSITION_MOTION + axis] = previous ? position - previous.position[axis]! : 0;
		records[at + RECORD_SCALE_MOTION + axis] = previous ? scale - previous.scale[axis]! : 0;
		records[at + RECORD_VELOCITY + axis] = state.velocity[axis]!;
	}
	records[at + RECORD_TICK] = state.frame;
	records.set( state.rotation, at + RECORD_ROTATION );
	if ( previous ) tickRotationStep( previous.rotation, state.rotation, records, at + RECORD_ROTATION_STEP, work );
	else records.fill( 0, at + RECORD_ROTATION_STEP, at + RECORD_ROTATION_STEP + 4 );
}

/*
================
particleTintWord

The ACTOR_TINT word of an RGB tint (each channel in [0, 1]), or zero for
none. particle-shader.ts tintOf and the CPU fallback unpack it.
================
*/
export function particleTintWord( tint: readonly [number, number, number] | undefined ): number {
	if ( !tint ) return 0;
	const r = Math.round( tint[0] * TINT_LEVELS ), g = Math.round( tint[1] * TINT_LEVELS );
	return 1 + r * TINT_RED + g * TINT_GREEN + Math.round( tint[2] * TINT_LEVELS );
}

/*
================
particleTintChannel

Channel c (0 red, 1 green, 2 blue) of an ACTOR_TINT word, in [0, 1]; one
for the zero word.
================
*/
export function particleTintChannel( word: number, c: number ): number {
	if ( word < 1 ) return 1;
	const packed = word - 1, shift = c === 0 ? TINT_RED : c === 1 ? TINT_GREEN : 1;
	return Math.floor( packed / shift ) % (TINT_LEVELS + 1) / TINT_LEVELS;
}

/*
================
writeEmittedRecord

A live emitted particle of a primitive's own emission: drawn at its birth
matrix (matrices at matrixAt), with its program pose when it has one.
================
*/
export function writeEmittedRecord(
	records: Float32Array,
	slot: number,
	matrices: Float32Array,
	matrixAt: number,
	birth: number,
	state: ParticleInstance | undefined,
	work: Float64Array
): void {
	const at = slot * PARTICLE_RECORD;
	for ( let i = 0; i < 16; i++ ) records[at + RECORD_MATRIX + i] = matrices[matrixAt + i]!;
	records.fill( 0, at + RECORD_MATRIX_STEP, at + RECORD_MATRIX_STEP + 7 );
	if ( state ) writeTickPose( records, at, state, work );
	records[at + RECORD_BIRTH] = birth;
	records[at + RECORD_FLAGS] = state ? RECORD_LIVE | RECORD_PRESENTED : RECORD_LIVE;
}

/*
================
writeRebaseTerms

Marks slot's fresh birth for the GPU's rebase (RECORD_REBASE) with the
terms its program sampled through the CPU transform (ParticleTransformTerms).
A GPU-tick birth's step and motion are zero, so they carry the terms.
================
*/
export function writeRebaseTerms(
	records: Float32Array,
	slot: number,
	terms: import("./particle-program").ParticleTransformTerms | undefined
): void {
	const at = slot * PARTICLE_RECORD;
	let points = 0;
	if ( terms ) {
		for ( let i = 0; i < 3; i++ ) records[at + TERMS_VELOCITY + i] = terms.velocity[i]!;
		for ( let i = 0; i < 3; i++ ) records[at + TERMS_POSITION + i] = terms.position[i]!;
		records[at + TERMS_VELOCITY_POINTS] = terms.velocityPoints;
		points = terms.positionPoints;
	}
	records[at + RECORD_FLAGS] = records[at + RECORD_FLAGS]! + RECORD_REBASE + (points << REBASE_POINT_SHIFT);
}

/*
================
emittedMatrixMatches

True when the record already holds the birth matrix at matrices[matrixAt]:
a following emitter or a region crossing moves it without a tick.
================
*/
export function emittedMatrixMatches(
	records: Float32Array,
	slot: number,
	matrices: Float32Array,
	matrixAt: number
): boolean {
	const at = slot * PARTICLE_RECORD + RECORD_MATRIX;
	for ( let i = 0; i < 16; i++ ) if ( records[at + i] !== matrices[matrixAt + i] ) return false;
	return true;
}

/*
================
hideRecord

An empty slot: the pass draws it as a zero matrix.
================
*/
export function hideRecord( records: Float32Array, slot: number ): void {
	records[slot * PARTICLE_RECORD + RECORD_FLAGS] = 0;
}

/*
================
recordLive
================
*/
export function recordLive( records: Float32Array, slot: number ): boolean {
	return records[slot * PARTICLE_RECORD + RECORD_FLAGS] !== 0;
}
