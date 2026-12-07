/*
===========================================================================

particle-graph-image.ts - an EFP element tree's plan and state as GPU words

The particle graph runs on the GPU (runtime/renderer/device/
particle-graph-shader.ts): one invocation ticks one graph instance at the
native 20 Hz, in the native order within its graph. This module lays out
what that invocation reads and writes:

- the plan image: a model's graph (particle-graph-plan.ts) as words, built
  once per model. A header, a fixed record per emitter, then the tables
  the records name (births, parents, keyframes, commands, programs and
  frame tables) by word offset from the image's start; offset 0 names
  none, since the header sits there.
- the state image: one instance's slot storage, initialised as the CPU
  graph state was (the holder alive at the origin, fixed births at their
  authored ticks). The kernel is its only writer after creation.

The layout constants are the shader's too: the kernel source is built
from them, so the two never disagree.

===========================================================================
*/

import type { ParticleProgram, ParticleVectorCommand } from "@/engine/foundation/animation/particle-program";
import type { ParticleEmitter, ParticleGraphPlan } from "@/engine/foundation/animation/particle-graph-plan";
import { PARTICLE_RECORD, RIBBON_TICK } from "@/engine/foundation/animation/particle-records";

// Plan header words.
export const PLAN_EMITTERS = 0;
export const PLAN_TOTAL = 1;
export const PLAN_HORIZON = 2;
export const PLAN_STATE_WORDS = 3;
export const PLAN_COUNTS = 4;
export const PLAN_ORDER_COUNTS = 5;
export const PLAN_SLOTS = 6;
export const PLAN_SNAPSHOTS = 7;
export const PLAN_RECORDS = 8;
export const PLAN_RIBBONS = 9;
export const PLAN_GROUPS = 10;
export const PLAN_ORDERS = 11;
export const PLAN_LATEST = 12;
export const PLAN_LATEST_COUNT = 13;
export const PLAN_HEADER = 16;
// A horizon that never ends (a looping or emitting graph).
export const NO_HORIZON = -1;

// Emitter record words, EMITTER_WORDS a record from PLAN_HEADER.
export const EMITTER_WORDS = 40;
export const E_PARENT = 0;
export const E_FLAGS = 1;
export const E_FRAMES = 2;
export const E_POSITION_DEPTH = 3;
export const E_MATRIX_DEPTH = 4;
export const E_VELOCITY_DEPTH = 5;
export const E_FOLLOW_DEPTH = 6;
export const E_BASE = 7;
export const E_SLOTS = 8;
export const E_DRAWS = 9;
export const E_SNAPSHOTS = 10;
export const E_RECORDS = 11;
export const E_RIBBONS = 12;
export const E_GROUPS = 13;
export const E_ORDERS = 14;
export const E_ROOT_LINK = 15;
export const E_BIRTH_COUNT = 16;
// Births (i32 ticks), then as many parents (i32 slots of the parent emitter).
export const E_BIRTHS = 17;
export const E_EMIT_START = 18;
export const E_EMIT_DURATION = 19;
export const E_EMIT_PERIOD = 20;
export const E_EMIT_LIMIT = 21;
export const E_EMIT_RATE = 22;
export const E_CHILD_COUNT = 23;
export const E_CHILDREN = 24;
export const E_PROGRAM = 25;
export const E_COMMAND_COUNT = 26;
export const E_COMMANDS = 27;
export const E_SCALE_COUNT = 28;
export const E_SCALES = 29;
export const E_POSITION_COUNT = 30;
export const E_POSITIONS = 31;
export const E_ROTATION_COUNT = 32;
export const E_ROTATIONS = 33;
export const E_MATRIX = 34;
export const E_ROTATION_FRAMES = 35;
export const E_SPIN_FRAMES = 36;
export const E_ATTRACTION_FRAMES = 37;

// E_FLAGS bits.
export const F_EMISSION = 1;
export const F_LOOP = 2;
export const F_LOCAL_MOTION = 4;
export const F_SHAPE_MOTION = 8;
export const F_WORLD = 16;
export const F_KEEP_MATRIX = 32;
export const F_KEEP_ORIGIN = 64;
export const F_COMMANDS = 128;
export const F_SIBLING = 256;

// Program record words.
export const PROGRAM_WORDS = 40;
export const P_BITS = 0;
export const P_SPHERE_FLAGS = 1;
export const P_CONE_FLAGS = 2;
export const P_CONE_POS_FLAGS = 3;
export const P_CONE_FORCE_FLAGS = 4;
export const P_SCALE_FRAMES = 5;
export const P_ATTRACTION = 6;
export const P_SPHERE = 7;
export const P_CONE = 10;
export const P_CONE_POS = 13;
export const P_CONE_FORCE = 16;
export const P_ORDER_COUNT = 19;
export const P_ORDER = 20;
export const P_VECTOR_COUNT = 30;
export const P_VECTORS = 31;
export const P_SCALE_COUNT = 32;
export const P_SCALE = 33;
export const P_RVELOCITY = 34;
export const P_SPIN = 35;
export const P_SHAPE = 36;
// The most birth steps an order holds (particle-program.ts names eight).
const MAX_ORDER = 10;
// P_BITS: which members the program has.
export const PB_VECTORS = 1;
export const PB_SPHERE = 2;
export const PB_CONE = 4;
export const PB_CONE_POS = 8;
export const PB_CONE_FORCE = 16;
export const PB_RVELOCITY = 32;
export const PB_ATTRACTION = 64;
export const PB_SCALE = 128;
export const PB_SPIN = 256;
export const PB_SHAPE = 512;
// A flags word the program leaves unset (`??` falls through it).
export const UNSET = -1;
// Birth step codes (sampleParticle's order); any other step samples nothing.
export const OP_SPHERE = 0;
export const OP_SCALE = 1;
export const OP_CONE = 2;
export const OP_CONE_FORCE = 3;
export const OP_CONE_POS = 4;
export const OP_NONE = 9;
// The program steps' OP codes by name (OP_SPHERE .. OP_CONE_POS), and the
// order a program that names none runs: sphere, scale, cone.
const ORDER_CODES = {
	SetSpherePos: 0,
	SetGraphRandomScale: 1,
	SetConeVel: 2,
	ConeForce: 3,
	SetConePos: 4
} as const;
const DEFAULT_ORDER = [ 0, 1, 2 ] as const;

// Vector command words: kind, flags, value xyz, its frame table.
export const VECTOR_WORDS = 6;
export const V_KIND = 0;
export const V_FLAGS = 1;
export const V_VALUE = 2;
export const V_FRAMES = 5;
export const VK_POSITION = 0;
export const VK_VELOCITY = 1;
export const VK_FORCE = 2;

// Command record words.
export const COMMAND_WORDS = 10;
export const C_FRAMES = 0;
export const C_FLAGS = 1;
export const C_BAN = 2;
export const C_ROTATION_COUNT = 3;
export const C_ROTATIONS = 4;
export const C_POSITION_COUNT = 5;
export const C_POSITIONS = 6;
export const C_PROGRAM = 7;
export const C_SAMPLE = 8;

// A scale graph knot: time, value xyz.
export const KNOT_WORDS = 4;
const MATRIX_WORDS = 16;
const VECTOR3 = 3;

// State: header, then counts and order counts per emitter, the slots,
// the snapshots, records, ribbon ticks, group totals, orders and latest.
export const ST_SERIAL = 0;
export const ST_INDEX = 1;
export const STATE_HEADER = 4;
// Slot words.
export const SLOT_WORDS = 108;
export const SL_FLAGS = 0;
export const SL_LINK = 1;
export const SL_SERIAL = 2;
export const SL_PARENT = 3;
export const SL_CHILDREN = 4;
export const SL_BIRTH = 5;
export const SL_CLOCK = 6;
export const SL_AGE = 7;
export const SL_FRAMES = 8;
export const SL_SIBLING = 9;
export const SL_MATRIX = 12;
export const SL_DELTA = 28;
export const SL_LOCAL = 44;
export const SL_SHAPE = 60;
export const SL_ROTATION = 76;
export const SL_POSITION = 92;
export const SL_VELOCITY = 95;
export const SL_SCALE = 98;
export const SL_ORIGIN = 101;
export const SL_PREVIOUS = 104;
// Snapshot entry words: scale, program rotation, element frame.
export const SNAPSHOT_WORDS = 36;
export const SN_SCALE = 0;
export const SN_ROTATION = 3;
export const SN_MATRIX = 19;
// A slot that names no element (as i32), and the holder's slot.
export const NO_SLOT = -1;
export const ROOT_SLOT = 0;
// SL_FLAGS bits (the CPU graph's SLOT_*).
export const SLOT_OCCUPIED = 1;
export const SLOT_ALIVE = 2;
export const SLOT_RELEASED = 4;
export const SLOT_SNAPSHOT = 8;
// The identity's diagonal words.
const DIAGONAL = [ 0, 5, 10, 15 ] as const;
// The bits of 1.0 as a single-precision float: identity diagonals and
// the root's unit scale write it directly, no conversion needed.
const FLOAT_ONE_BITS = 0x3f800000;
// Bytes in one single-precision float word (the f32Bits scratch).
const FLOAT_BYTES = 4;

/*
================
ParticleGraphImage

A model's plan words and the state image one instance starts from.
================
*/
export interface ParticleGraphImage {
	readonly plan: Uint32Array<ArrayBuffer>;
	readonly state: Uint32Array<ArrayBuffer>;
	readonly horizon: number;
}

/*
================
Writer

The plan words being laid out in their final typed storage: fixed
records first, tables appended. The scratch is two views of one word,
so reading a float's bits through it allocates nothing; it belongs to
the writer because a layout pass is synchronous and never re-enters
another.
================
*/
type Writer = {
	words: Uint32Array;
	length: number;
	scratchFloat: Float32Array;
	scratchBits: Uint32Array;
};

// Words a fresh writer holds before it grows. Growth doubles, so the
// largest authored graphs (tens of thousands of words) cost a few
// copies of the final size, never a per-word allocation.
const INITIAL_WORDS = 8192;

/*
================
createWriter

A fresh layout pass over no words.
================
*/
function createWriter(): Writer {
	const scratch = new ArrayBuffer( FLOAT_BYTES );
	return {
		words: new Uint32Array( INITIAL_WORDS ),
		length: 0,
		scratchFloat: new Float32Array( scratch ),
		scratchBits: new Uint32Array( scratch )
	};
}

/*
================
grow

Room for count more words at the end, doubling the storage.
================
*/
function grow( writer: Writer, count: number ): void {
	const needed = writer.length + count;
	if ( needed <= writer.words.length ) return;
	let capacity = writer.words.length * 2;
	while ( capacity < needed ) capacity *= 2;
	const words = new Uint32Array( capacity );
	words.set( writer.words.subarray( 0, writer.length ) );
	writer.words = words;
}

/*
================
f32Bits

A float's single-precision bits, read through the writer's scratch.
================
*/
function f32Bits( writer: Writer, value: number ): number {
	writer.scratchFloat[0] = value;
	return writer.scratchBits[0]!;
}

/*
================
i32Bits
================
*/
function i32Bits( value: number ): number {
	return value >>> 0;
}

/*
================
append

floats at the end of the image; their offset.
================
*/
function append( writer: Writer, values: readonly number[] ): number {
	const at = writer.length;
	grow( writer, values.length );
	for ( const value of values ) writer.words[writer.length++] = f32Bits( writer, value );
	return at;
}

/*
================
appendInts
================
*/
function appendInts( writer: Writer, values: readonly number[] ): number {
	const at = writer.length;
	grow( writer, values.length );
	for ( const value of values ) writer.words[writer.length++] = i32Bits( value );
	return at;
}

/*
================
reserve

count zero words at the end of the image; their offset.
================
*/
function reserve( writer: Writer, count: number ): number {
	const at = writer.length;
	grow( writer, count );
	writer.length += count;
	return at;
}

/*
================
frameTable

A frame table (particle-graph-plan.ts frameTable): its length, then a
word a frame, 1 where the table holds it.
================
*/
function frameTable( writer: Writer, table: Uint8Array ): number {
	return appendInts( writer, [ table.length, ...table ] );
}

/*
================
membershipTable

The frame table of authored frames (particle-graph-plan.ts frameTable).
================
*/
function membershipTable( frames: readonly number[] ): Uint8Array {
	let length = 0;
	for ( const frame of frames ) {
		if ( Number.isSafeInteger( frame ) && frame >= 0 ) length = Math.max( length, frame + 1 );
	}
	const table = new Uint8Array( length );
	for ( const frame of frames ) if ( Number.isSafeInteger( frame ) && frame >= 0 ) table[frame] = 1;
	return table;
}

/*
================
flagsWord

An optional program flags word: UNSET when the program leaves it out.
================
*/
function flagsWord( value: number | undefined ): number {
	return i32Bits( value ?? UNSET );
}

/*
================
programBits
================
*/
function programBits( program: ParticleProgram ): number {
	return (program.vectors ? PB_VECTORS : 0) | (program.sphere ? PB_SPHERE : 0) | (program.cone ? PB_CONE : 0) |
		(program.conePos ? PB_CONE_POS : 0) | (program.coneForce ? PB_CONE_FORCE : 0) |
		(program.rVelocity ? PB_RVELOCITY : 0) | (program.attraction !== undefined ? PB_ATTRACTION : 0) |
		(program.scale ? PB_SCALE : 0) | (program.spin ? PB_SPIN : 0) | (program.shape ? PB_SHAPE : 0);
}

/*
================
writeVectors

A program's vector commands, each with its own frame table.
================
*/
function writeVectors( writer: Writer, vectors: readonly ParticleVectorCommand[] ): number {
	const at = reserve( writer, vectors.length * VECTOR_WORDS );
	for ( let o = 0; o < vectors.length; o++ ) {
		const op = vectors[o]!, to = at + o * VECTOR_WORDS;
		const kind = op.name === "SetPosition" ? VK_POSITION : op.name === "SetVelocity" ? VK_VELOCITY : VK_FORCE;
		writer.words[to + V_KIND] = kind;
		writer.words[to + V_FLAGS] = op.flags;
		for ( let i = 0; i < VECTOR3; i++ ) writer.words[to + V_VALUE + i] = f32Bits( writer, op.value[i]! );
		writer.words[to + V_FRAMES] = frameTable( writer, membershipTable( op.frames ) );
	}
	return at;
}

/*
================
writeProgram

A program record and its tables; 0 for none.
================
*/
function writeProgram( writer: Writer, program: ParticleProgram | undefined ): number {
	if ( !program ) return 0;
	const at = reserve( writer, PROGRAM_WORDS ), words = writer.words;
	words[at + P_BITS] = programBits( program );
	words[at + P_SPHERE_FLAGS] = flagsWord( program.sphereFlags );
	words[at + P_CONE_FLAGS] = flagsWord( program.coneFlags );
	words[at + P_CONE_POS_FLAGS] = flagsWord( program.conePosFlags );
	words[at + P_CONE_FORCE_FLAGS] = flagsWord( program.coneForceFlags );
	let mask = 0;
	for ( const frame of program.scaleFrames ?? [] ) mask |= 1 << frame;
	words[at + P_SCALE_FRAMES] = mask;
	words[at + P_ATTRACTION] = f32Bits( writer, program.attraction ?? 0 );
	const vector3 = ( field: number, value: readonly number[] | undefined ) => {
		for ( let i = 0; value && i < VECTOR3; i++ ) words[at + field + i] = f32Bits( writer, value[i]! );
	};
	vector3( P_SPHERE, program.sphere );
	vector3( P_CONE, program.cone );
	vector3( P_CONE_POS, program.conePos );
	vector3( P_CONE_FORCE, program.coneForce );
	const order = program.order ?
		program.order.map( op => (ORDER_CODES as Readonly<Record<string, number>>)[op] ?? OP_NONE ) :
		DEFAULT_ORDER;
	if ( order.length > MAX_ORDER ) throw Error( "Particle program order too long" );
	words[at + P_ORDER_COUNT] = order.length;
	for ( let o = 0; o < order.length; o++ ) words[at + P_ORDER + o] = order[o]!;
	words[at + P_VECTOR_COUNT] = program.vectors?.length ?? 0;
	if ( program.vectors ) words[at + P_VECTORS] = writeVectors( writer, program.vectors );
	words[at + P_SCALE_COUNT] = program.scale?.length ?? 0;
	if ( program.scale ) words[at + P_SCALE] = append( writer, program.scale.flatMap( p => [ p.time, ...p.value ] ) );
	if ( program.rVelocity ) words[at + P_RVELOCITY] = append( writer, program.rVelocity );
	if ( program.spin ) words[at + P_SPIN] = append( writer, program.spin );
	if ( program.shape ) words[at + P_SHAPE] = append( writer, program.shape );
	return at;
}

/*
================
writeCommands

An emitter's commands, each with its frame table, keyframes, program and
the program a random-sample command samples (particle-graph-plan.ts
samples).
================
*/
function writeCommands( writer: Writer, plan: ParticleGraphPlan, n: number ): number {
	const list = plan.graph[n]!.commands ?? [];
	if ( !list.length ) return 0;
	const at = reserve( writer, list.length * COMMAND_WORDS );
	for ( let c = 0; c < list.length; c++ ) {
		const command = list[c]!, to = at + c * COMMAND_WORDS;
		const frames = frameTable( writer, plan.commandFrames[n]![c]! );
		const rotations = command.rotations?.length ? append( writer, command.rotations.flat() ) : 0;
		const positions = command.positions?.length ? append( writer, command.positions.flat() ) : 0;
		const program = writeProgram( writer, command.program ), sample = writeProgram( writer, plan.samples[n]![c] );
		const words = writer.words;
		words[to + C_FRAMES] = frames;
		words[to + C_FLAGS] = command.flags ?? 0;
		words[to + C_BAN] = command.name === "SetBANRot" ? 1 : 0;
		words[to + C_ROTATION_COUNT] = command.rotations?.length ?? 0;
		words[to + C_ROTATIONS] = rotations;
		words[to + C_POSITION_COUNT] = command.positions?.length ?? 0;
		words[to + C_POSITIONS] = positions;
		words[to + C_PROGRAM] = program;
		words[to + C_SAMPLE] = sample;
	}
	return at;
}

/*
================
emitterFlags
================
*/
function emitterFlags( def: ParticleEmitter, sibling: boolean ): number {
	return (def.emission ? F_EMISSION : 0) | (def.loop ? F_LOOP : 0) | (def.localMotion ? F_LOCAL_MOTION : 0) |
		(def.shapeMotion ? F_SHAPE_MOTION : 0) | (def.worldSpace ? F_WORLD : 0) |
		(def.keepMatrix ? F_KEEP_MATRIX : 0) | (def.keepOrigin ? F_KEEP_ORIGIN : 0) |
		(def.commands ? F_COMMANDS : 0) | (sibling ? F_SIBLING : 0);
}

/*
================
writeTables

Emitter n's tables, their offsets into its record at record.
================
*/
function writeTables( writer: Writer, plan: ParticleGraphPlan, n: number, record: number ): void {
	const def = plan.graph[n]!, program = def.program;
	const births = appendInts( writer, [ ...def.births, ...def.births.map( ( _, b ) => def.parents[b] ?? NO_SLOT ) ] );
	const children = appendInts( writer, plan.emittingChildren[n]! );
	const programAt = writeProgram( writer, program );
	const commands = writeCommands( writer, plan, n );
	const scales = def.scales.length ? append( writer, def.scales.flat() ) : 0;
	const positions = def.positions.length ? append( writer, def.positions.flat() ) : 0;
	const rotations = def.rotations.length ? append( writer, def.rotations.flat() ) : 0;
	const matrix = def.matrix ? append( writer, def.matrix ) : 0;
	const rotationFrames = frameTable( writer, plan.rotationFrames[n]! );
	const spinFrames = frameTable( writer, plan.spinFrames[n]! );
	const attractionFrames = frameTable( writer, plan.attractionFrames[n]! );
	const words = writer.words;
	words[record + E_BIRTHS] = births;
	words[record + E_CHILDREN] = children;
	words[record + E_PROGRAM] = programAt;
	words[record + E_COMMANDS] = commands;
	words[record + E_SCALES] = scales;
	words[record + E_POSITIONS] = positions;
	words[record + E_ROTATIONS] = rotations;
	words[record + E_MATRIX] = matrix;
	words[record + E_ROTATION_FRAMES] = rotationFrames;
	words[record + E_SPIN_FRAMES] = spinFrames;
	words[record + E_ATTRACTION_FRAMES] = attractionFrames;
}

/*
================
writeEmitter

Emitter n's fixed record.
================
*/
function writeEmitter( writer: Writer, plan: ParticleGraphPlan, n: number ): void {
	const def = plan.graph[n]!, record = PLAN_HEADER + n * EMITTER_WORDS, words = writer.words;
	const emission = def.emission;
	const ints: [number, number][] = [
		[ E_PARENT, def.parent ],
		[ E_FLAGS, emitterFlags( def, plan.sibling[n] === 1 ) ],
		[ E_FRAMES, def.frames ],
		[ E_POSITION_DEPTH, def.positionDepth ],
		[ E_MATRIX_DEPTH, def.matrixDepth ],
		[ E_VELOCITY_DEPTH, def.velocityDepth ],
		[ E_FOLLOW_DEPTH, def.followDepth ],
		[ E_BASE, plan.base[n]! ],
		[ E_SLOTS, plan.slots[n]! ],
		[ E_DRAWS, plan.draws[n]! ],
		[ E_SNAPSHOTS, plan.snapshots[n]! ],
		[ E_RECORDS, plan.records[n]! ],
		[ E_RIBBONS, plan.ribbons[n]! ],
		[ E_GROUPS, plan.groups[n]! ],
		[ E_ORDERS, plan.orders[n]! ],
		[ E_ROOT_LINK, plan.rootLink[n]! ],
		[ E_BIRTH_COUNT, def.births.length ],
		[ E_EMIT_START, emission?.start ?? 0 ],
		[ E_EMIT_DURATION, emission?.duration ?? 0 ],
		[ E_EMIT_PERIOD, emission?.period ?? 0 ],
		[ E_EMIT_LIMIT, emission?.limit ?? 0 ],
		[ E_CHILD_COUNT, plan.emittingChildren[n]!.length ],
		[ E_COMMAND_COUNT, def.commands?.length ?? 0 ],
		[ E_SCALE_COUNT, def.scales.length ],
		[ E_POSITION_COUNT, def.positions.length ],
		[ E_ROTATION_COUNT, def.rotations.length ]
	];
	for ( const [field, value] of ints ) words[record + field] = i32Bits( value );
	words[record + E_EMIT_RATE] = f32Bits( writer, emission?.rate ?? 0 );
	writeTables( writer, plan, n, record );
}

/*
================
StateLayout

Where each block of an instance's state starts, in words.
================
*/
type StateLayout = {
	counts: number;
	orderCounts: number;
	slots: number;
	snapshots: number;
	records: number;
	ribbons: number;
	groups: number;
	orders: number;
	latest: number;
	words: number;
};

/*
================
stateLayout
================
*/
function stateLayout( plan: ParticleGraphPlan ): StateLayout {
	const emitters = plan.graph.length, counts = STATE_HEADER, orderCounts = counts + emitters;
	const slots = orderCounts + emitters, snapshots = slots + plan.total * SLOT_WORDS;
	const records = snapshots + plan.snapshotTotal * SNAPSHOT_WORDS;
	const ribbons = records + plan.recordTotal * PARTICLE_RECORD;
	const groups = ribbons + plan.ribbonTotal * RIBBON_TICK;
	const orders = groups + plan.groupTotal, latest = orders + plan.orderTotal;
	return {
		counts,
		orderCounts,
		slots,
		snapshots,
		records,
		ribbons,
		groups,
		orders,
		latest,
		words: latest + plan.latest
	};
}

/*
================
writeHeader
================
*/
function writeHeader( words: Uint32Array, plan: ParticleGraphPlan, layout: StateLayout ): void {
	const header: [number, number][] = [
		[ PLAN_EMITTERS, plan.graph.length ],
		[ PLAN_TOTAL, plan.total ],
		[ PLAN_HORIZON, Number.isFinite( plan.horizon ) ? plan.horizon : NO_HORIZON ],
		[ PLAN_STATE_WORDS, layout.words ],
		[ PLAN_COUNTS, layout.counts ],
		[ PLAN_ORDER_COUNTS, layout.orderCounts ],
		[ PLAN_SLOTS, layout.slots ],
		[ PLAN_SNAPSHOTS, layout.snapshots ],
		[ PLAN_RECORDS, layout.records ],
		[ PLAN_RIBBONS, layout.ribbons ],
		[ PLAN_GROUPS, layout.groups ],
		[ PLAN_ORDERS, layout.orders ],
		[ PLAN_LATEST, layout.latest ],
		[ PLAN_LATEST_COUNT, plan.latest ]
	];
	for ( const [field, value] of header ) words[field] = i32Bits( value );
}

/*
================
setIdentity
================
*/
function setIdentity( state: Uint32Array, at: number ): void {
	for ( const d of DIAGONAL ) state[at + d] = FLOAT_ONE_BITS;
}

/*
================
initialState

createParticleGraph's state as words: every slot empty with no parent,
fixed births at their authored ticks, the holder alive at the origin with
identity frames and unit scale.
================
*/
function initialState( plan: ParticleGraphPlan, layout: StateLayout ): Uint32Array<ArrayBuffer> {
	const state = new Uint32Array( layout.words );
	for ( let s = 0; s < plan.total; s++ ) {
		const at = layout.slots + s * SLOT_WORDS;
		state[at + SL_PARENT] = i32Bits( NO_SLOT );
		state[at + SL_SIBLING] = i32Bits( NO_SLOT );
	}
	for ( let n = 0; n < plan.graph.length; n++ ) {
		const def = plan.graph[n]!;
		if ( def.emission ) continue;
		for ( let b = 0; b < def.births.length; b++ ) {
			state[layout.slots + (plan.base[n]! + b) * SLOT_WORDS + SL_BIRTH] = i32Bits( def.births[b]! );
		}
	}
	for ( let i = 0; i < plan.latest; i++ ) state[layout.latest + i] = i32Bits( NO_SLOT );
	const root = layout.slots + ROOT_SLOT * SLOT_WORDS;
	state[root + SL_FLAGS] = SLOT_OCCUPIED | SLOT_ALIVE;
	state[root + SL_PARENT] = ROOT_SLOT;
	for ( const block of [ SL_MATRIX, SL_DELTA, SL_LOCAL, SL_SHAPE, SL_ROTATION ] ) setIdentity( state, root + block );
	for ( let axis = 0; axis < VECTOR3; axis++ ) state[root + SL_SCALE + axis] = FLOAT_ONE_BITS;
	return state;
}

/*
================
createParticleGraphImage

A model's plan image and the state image its instances start from. The
image carries every table the kernel reads, so a plan is uploaded once.
================
*/
export function createParticleGraphImage( plan: ParticleGraphPlan ): ParticleGraphImage {
	const layout = stateLayout( plan ), writer = createWriter();
	reserve( writer, PLAN_HEADER + plan.graph.length * EMITTER_WORDS );
	writeHeader( writer.words, plan, layout );
	for ( let n = 0; n < plan.graph.length; n++ ) writeEmitter( writer, plan, n );
	return { plan: writer.words.slice( 0, writer.length ), state: initialState( plan, layout ), horizon: plan.horizon };
}

/*
================
graphRecordStart

The state word of emitter n's first record (its plan records block),
which a particle stream copies its rows from.
================
*/
export function graphRecordStart( image: ParticleGraphImage, n: number ): number {
	const first = image.plan[PLAN_HEADER + n * EMITTER_WORDS + E_RECORDS]! | 0;
	if ( first < 0 ) throw Error( "Particle graph emitter without its records" );
	return image.plan[PLAN_RECORDS]! + first * PARTICLE_RECORD;
}
