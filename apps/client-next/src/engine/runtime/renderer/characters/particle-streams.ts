/*
===========================================================================

particle-streams.ts - the CPU half of emitted particle presentation

An emitted primitive's batch draws one instance per particle slot, and
the GPU presentation pass (device/particle-shader.ts) writes every slot's
instance and palette each frame from the slot's tick record
(foundation/animation/particle-records.ts). This module keeps a batch's
records current: it rewrites a slot only when its tick state changed (a
graph tick, a program particle's tick, a birth, a death, a region
crossing or a moving birth matrix) and fills the per-frame actor rows.

Ticks stay native: program particles advance here exactly as before,
only when drawn and only to their whole tick.

A primitive's own emission (no graph, no ribbon) runs its ticks on the
GPU while the pass runs (gpuParticlePrimitive, particle-shader.ts
advanceTicks): the CPU keeps the births (character-emitters.ts
advanceGpuBirths, the random draws in their order) and writes a slot's
record once, at its birth, with the region it was born in and its
reserved random cursor (particle-gpu-program.ts). A row carries the
actor's transform, region and emission end each frame; no particle is
visited per frame.

===========================================================================
*/

import type { CharacterActor, CharacterModel, CharacterPrimitive } from "@/engine/contracts/character";
import type { ParticleGraphImage } from "@/engine/foundation/animation/particle-graph-image";
import { advanceParticle, type ParticleInstance } from "@/engine/foundation/animation/particle-program";
import { gpuProgramFits, particleGpuProgram } from "@/engine/foundation/animation/particle-gpu-program";
import {
	PARTICLE_TICKS_PER_SECOND,
	ROTATION_WORK,
	snapshotParticleTick
} from "@/engine/foundation/animation/particle-presentation";
import {
	ACTOR_FOLLOW,
	ACTOR_FRACTION,
	ACTOR_GRAPH_GENERATION,
	ACTOR_GRAPH_VIEW,
	ACTOR_GRAPH_SLOT,
	ACTOR_OPACITY,
	ACTOR_PALETTE,
	ACTOR_TIME,
	ACTOR_TINT,
	particleTintWord,
	RECORD_RANDOM,
	RECORD_REGION,
	emittedMatrixMatches,
	hideRecord,
	PARTICLE_ACTOR,
	PARTICLE_RECORD,
	particleView,
	recordLive,
	writeEmittedRecord,
	writeRebaseTerms
} from "@/engine/foundation/animation/particle-records";
import { cameraAxes } from "@/engine/foundation/rendering/effect-billboard";
import type { ParticleGraphs, ParticlePresentation } from "../internal/gpu-contract";

// A birth transform's floats and its last one (finite once born); a
// birth's region and random cursor (ParticleHistory born).
const MATRIX_FLOATS = 16;
const MATRIX_LAST = 15;
export const BORN_FLOATS = 2;
export const BORN_REGION = 0;
export const BORN_RANDOM = 1;
// particle-shader.ts Actor.pivot: for a GPU-tick row, the frame's region,
// the emission end and the follow flag.
const ACTOR_PIVOT = ACTOR_FOLLOW + 16;
// A row with no GPU follow or palette (ParticleGpuRows).
export const NO_GPU_ROW = -1;
/*
================
GraphClock

The CPU's side of an actor's GPU particle graph instance
(device/particle-graphs.ts): its id on the executor that holds it, its
model's image and its clock (graphStartTick's start and the last tick it
was stepped to). The instance's state, the holder at its last tick
included, never leaves the GPU.
================
*/
export interface GraphClock {
	readonly id: number;
	readonly graphs: ParticleGraphs;
	readonly image: ParticleGraphImage;
	// Its characters pass's view header (ParticleGraphs claimView).
	readonly view: number;
	startTick: number;
	frame: number;
}

/*
================
ParticleHistory

An actor's particle simulation (characters.ts owns it for the actor's
lifetime): its graph, or its primitives' birth matrices and programs.
================
*/
export interface ParticleHistory {
	readonly graph?: GraphClock;
	readonly matrices: readonly (Float32Array | undefined)[];
	readonly programs: readonly (ParticleInstance | undefined)[][];
	// GPU ticks, per primitive: each birth's region and random cursor
	// (BORN_*), the births not yet written to a record, and the next birth
	// in time order (character-emitters.ts advanceGpuBirths).
	readonly born: readonly (Float64Array | undefined)[];
	readonly fresh: readonly number[][];
	readonly cursors: Int32Array;
}

/*
================
ParticleRandom

The shared native random table and its cursor; program ticks draw from it.
================
*/
export interface ParticleRandom {
	readonly table: Float32Array;
	index: number;
}

/*
================
ParticleRow

One actor's inputs for writeParticleRow. The caller keeps one
(createParticleRow) and fills it per actor, so the frame allocates nothing.
================
*/
export interface ParticleRow {
	actor: CharacterActor | undefined;
	history: ParticleHistory | undefined;
	// The pose an own-emission particle's palette starts from.
	pose: { palette( primitive: CharacterPrimitive, out: Float32Array, offset: number ): void; } | undefined;
	opacity: number;
	// GPU births: the actor's placement this frame and the frame's region.
	transform: Float32Array | undefined;
	origin: number;
	// The row's socket job, whose GPU world is its follow, and the matrix of
	// the GPU palette that is its emitter palette (ParticleGpuRows); -1: none.
	follow: number;
	gpuPalette: number;
}

/*
================
createParticleRow
================
*/
export function createParticleRow(): ParticleRow {
	return {
		actor: undefined,
		history: undefined,
		pose: undefined,
		opacity: 1,
		transform: undefined,
		origin: 0,
		follow: NO_GPU_ROW,
		gpuPalette: NO_GPU_ROW
	};
}

/*
================
ParticleStream

A batch primitive's presentation input, with what its records were last
written from: per actor, its history. A row whose actor changes (new batch
membership) has a new history and is rewritten. A graph stream's records
are its rows' graph instances' (graphRows), copied on the GPU.
================
*/
export interface ParticleStream extends ParticlePresentation {
	readonly primitive: CharacterPrimitive;
	readonly index: number;
	// Graph particles start from the model's bind scale.
	readonly graphPalette?: Float32Array;
	readonly owners: (ParticleHistory | undefined)[];
	readonly work: Float64Array;
	readonly basis: Float64Array;
	// Live particles the last frame drew (the frame probe's count); a GPU
	// birth row counts its slots.
	live: number;
	// The pass runs this stream's ticks (setTickMode).
	gpuTicks: boolean;
	// Its rows were rewritten since the device last took them (retained
	// graph streams, writeRetainedRow).
	rowsChanged: boolean;
	readonly program?: Float32Array;
	// Births a row's slots cannot hold (past the emission's capacity): never
	// drawn on either path, reported by the frame probe.
	readonly overflow: number;
}

/*
================
createParticleStream

The stream of model's primitive index for rows actors. Every slot starts
empty and every record dirty.
================
*/
export function createParticleStream( model: CharacterModel, index: number, rows: number ): ParticleStream {
	const primitive = model.primitives[index]!, emission = primitive.emission;
	if ( !emission ) throw Error( "Particle stream requires an emission" );
	// The pass writes one palette matrix a slot (particle-shader.ts).
	if ( primitive.joints.length !== 1 ) throw Error( "Emitted primitive must have one joint" );
	const slots = emission.capacity ?? emission.births.length;
	let graphPalette: Float32Array | undefined;
	if ( model.particleGraph ) {
		// The graph's holder transform already carries the program's header
		// scale (characters.ts graphHolderTransform), so every element's
		// record matrix is scaled, a billboard's too: faceEffectMesh replaces
		// the record's rotation but keeps its column lengths. The palette is
		// the identity, so the scale applies once, as the native render sets
		// it once (v1.188 CEFEffect render 0xcabda0: D3D world = diag of the
		// instance scale, the header float the loader keeps at +0x264).
		graphPalette = Float32Array.of( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 );
	}
	return {
		rows,
		slots,
		graph: !!model.particleGraph,
		view: particleView( primitive.billboard ),
		lifetime: emission.lifetime,
		loop: !!emission.loop,
		frames: primitive.materialFrames,
		records: new Float32Array( rows * slots * PARTICLE_RECORD ),
		actors: new Float32Array( rows * PARTICLE_ACTOR ),
		axes: new Float32Array( 12 ),
		dirtyStart: 0,
		dirtyEnd: rows * slots,
		primitive,
		index,
		graphPalette,
		owners: new Array( rows ).fill( undefined ),
		gpuRows: {
			follows: new Int32Array( rows ).fill( NO_GPU_ROW ),
			palettes: new Int32Array( rows ).fill( NO_GPU_ROW ),
			channel: null,
			palette: null
		},
		graphRows: model.particleGraph ?
			{ emitter: primitive.particleEmitter!, instances: new Int32Array( rows ).fill( NO_GPU_ROW ) } :
			undefined,
		work: new Float64Array( ROTATION_WORK ),
		basis: new Float64Array( 9 ),
		live: 0,
		gpuTicks: false,
		retained: !!model.particleGraph,
		rowsChanged: false,
		program: primitive.particleProgram && gpuParticlePrimitive( model, primitive ) ?
			particleGpuProgram( primitive.particleProgram ) :
			undefined,
		overflow: Math.max( 0, emission.births.length - slots )
	};
}

/*
================
gpuParticlePrimitive

Whether primitive's ticks can run on the GPU: its own emission (no
graph, no ribbon strip), with a program whose frames fit the pass
(gpuProgramFits) or none.
================
*/
export function gpuParticlePrimitive( model: CharacterModel, primitive: CharacterPrimitive ): boolean {
	if ( !primitive.emission || model.particleGraph || primitive.ribbon ) return false;
	return !primitive.particleProgram || gpuProgramFits( primitive.particleProgram );
}

/*
================
setTickMode

The stream's ticks on the GPU (gpu) or the CPU, from this frame. A change
rewrites every row (the emitters restart their histories with it).
================
*/
export function setTickMode( stream: ParticleStream, gpu: boolean ): void {
	if ( stream.gpuTicks === gpu ) return;
	stream.gpuTicks = gpu;
	stream.owners.fill( undefined );
}

/*
================
writeGpuSlot

Birth b of row index's history as its slot's birth record: the birth
matrix, its program's state at birth, its region and random cursor; an
unborn birth (or a slot past the births) is empty.
================
*/
function writeGpuSlot(
	stream: ParticleStream,
	index: number,
	b: number,
	history: ParticleHistory,
	rebase: boolean
): void {
	const slot = index * stream.slots + b, at = slot * PARTICLE_RECORD, birth = stream.primitive.emission!.births[b];
	const matrices = history.matrices[stream.index]!, born = history.born[stream.index]!;
	markDirty( stream, slot, slot + 1 );
	if ( birth === undefined || !Number.isFinite( matrices[b * MATRIX_FLOATS + MATRIX_LAST] ) ) {
		stream.records.fill( 0, at, at + PARTICLE_RECORD );
		return;
	}
	const particle = history.programs[stream.index]![b];
	writeEmittedRecord( stream.records, slot, matrices, b * MATRIX_FLOATS, birth, particle, stream.work );
	stream.records[at + RECORD_REGION] = born[b * BORN_FLOATS + BORN_REGION]!;
	stream.records[at + RECORD_RANDOM] = born[b * BORN_FLOATS + BORN_RANDOM]!;
	// A birth this frame moves onto the GPU's follow at its first draw; a
	// rewrite of an older one keeps the transform it was recorded at.
	if ( rebase ) writeRebaseTerms( stream.records, slot, particle?.terms );
}

/*
================
writeGpuRow

A GPU-tick row: the actor's clock, palette, transform, region, emission
end and follow flag (particle-shader.ts Actor); every slot's record when
the row changed owner, else only the births since the last write.
================
*/
function writeGpuRow( stream: ParticleStream, index: number, row: ParticleRow ): void {
	const actor = row.actor!, history = row.history!, at = index * PARTICLE_ACTOR, actors = stream.actors;
	const fresh = history.fresh[stream.index]!;
	actors[at + ACTOR_FRACTION] = 0;
	if ( row.gpuPalette === NO_GPU_ROW ) row.pose!.palette( stream.primitive, actors, at + ACTOR_PALETTE );
	if ( row.transform ) actors.set( row.transform, at + ACTOR_FOLLOW );
	actors[at + ACTOR_PIVOT] = row.origin;
	actors[at + ACTOR_PIVOT + 1] = actor.emissionEnd ?? Infinity;
	actors[at + ACTOR_PIVOT + 2] = stream.primitive.emission!.follow ? 1 : 0;
	stream.live += stream.slots;
	if ( stream.owners[index] !== history ) {
		stream.owners[index] = history;
		for ( let b = 0; b < stream.slots; b++ ) writeGpuSlot( stream, index, b, history, fresh.includes( b ) );
		fresh.length = 0;
		return;
	}
	for ( const b of fresh ) if ( b < stream.slots ) writeGpuSlot( stream, index, b, history, true );
	fresh.length = 0;
}

/*
================
markDirty
================
*/
function markDirty( stream: ParticleStream, start: number, end: number ): void {
	stream.dirtyStart = Math.min( stream.dirtyStart, start );
	stream.dirtyEnd = Math.max( stream.dirtyEnd, end );
}

/*
================
advanceToTick

A drawn program particle advanced to its whole tick at age, when that is
a new tick: to the tick before, recorded, then the last step (the same
sequential steps as one call). Whether it advanced.
================
*/
function advanceToTick(
	particle: ParticleInstance,
	program: NonNullable<CharacterPrimitive["particleProgram"]>,
	age: number,
	random: ParticleRandom
): boolean {
	const tick = Math.floor( age * PARTICLE_TICKS_PER_SECOND );
	if ( tick <= particle.frame ) return false;
	if ( tick - 1 > particle.frame ) {
		random.index = advanceParticle( particle, program, tick - 1, random.table, random.index );
	}
	snapshotParticleTick( particle );
	random.index = advanceParticle( particle, program, tick, random.table, random.index );
	return true;
}

/*
================
writeEmittedRow

A primitive's own emission: births at fixed times, each drawn at its
birth matrix. A drawn program particle advances to its whole tick here
(the last step after a snapshot, so the pass can continue it).
================
*/
function writeEmittedRow(
	stream: ParticleStream,
	index: number,
	actor: CharacterActor,
	history: ParticleHistory,
	random: ParticleRandom
): void {
	const primitive = stream.primitive, emission = primitive.emission!, program = primitive.particleProgram;
	const base = index * stream.slots, records = stream.records;
	const matrices = history.matrices[stream.index]!, programs = history.programs[stream.index]!;
	const fresh = stream.owners[index] !== history;
	stream.owners[index] = history;
	for ( let b = 0; b < stream.slots; b++ ) {
		const slot = base + b, birth = emission.births[b], at = b * 16;
		const elapsed = birth === undefined ? -1 : actor.time - birth,
			age = emission.loop && elapsed >= 0 ? elapsed % emission.lifetime : elapsed;
		if (
			birth === undefined || age < 0 || age >= emission.lifetime || !Number.isFinite( matrices[at + 15] ) ||
			actor.emissionEnd !== undefined && birth >= actor.emissionEnd
		) {
			if ( recordLive( records, slot ) ) {
				hideRecord( records, slot );
				markDirty( stream, slot, slot + 1 );
			}
			continue;
		}
		stream.live++;
		const particle = programs[b];
		const advanced = !!particle && !!program && advanceToTick( particle, program, age, random );
		if (
			!fresh && !advanced && recordLive( records, slot ) && emittedMatrixMatches( records, slot, matrices, at )
		) {
			continue;
		}
		writeEmittedRecord( records, slot, matrices, at, birth, particle, stream.work );
		markDirty( stream, slot, slot + 1 );
	}
}

/*
================
writeParticleRow

Actor index's row for this frame, and its slots' records where their tick
state changed.
================
*/
export function writeParticleRow(
	stream: ParticleStream,
	index: number,
	row: ParticleRow,
	random: ParticleRandom
): void {
	const actor = row.actor, history = row.history;
	if ( !actor || !history ) throw Error( "Incomplete particle row" );
	// A graph stream is retained (writeRetainedRow).
	if ( stream.retained ) throw Error( "Retained particle stream takes retained rows" );
	const at = index * PARTICLE_ACTOR, actors = stream.actors;
	stream.gpuRows!.follows[index] = row.follow;
	stream.gpuRows!.palettes[index] = row.gpuPalette;
	actors[at + ACTOR_TIME] = actor.time;
	actors[at + ACTOR_OPACITY] = row.opacity;
	actors[at + ACTOR_TINT] = particleTintWord( actor.particleTint );
	if ( !row.pose ) throw Error( "Emitted particle stream without its pose" );
	if ( stream.gpuTicks ) {
		stream.random = random.table;
		writeGpuRow( stream, index, row );
		return;
	}
	actors[at + ACTOR_FRACTION] = 0;
	if ( row.gpuPalette === NO_GPU_ROW ) row.pose.palette( stream.primitive, actors, at + ACTOR_PALETTE );
	writeEmittedRow( stream, index, actor, history, random );
}

/*
================
retainedRowChanged

Whether retained row index no longer holds history at opacity and tint
(an ACTOR_TINT word): another history or graph instance took it, or its
opacity or tint moved. A tick changes nothing a row holds: its graph
frame carries the clock and the follow.
================
*/
export function retainedRowChanged(
	stream: ParticleStream,
	index: number,
	history: ParticleHistory,
	look: RetainedLook
): boolean {
	if ( stream.owners[index] !== history || stream.graphRows!.instances[index] !== history.graph!.id ) return true;
	const at = index * PARTICLE_ACTOR;
	return stream.actors[at + ACTOR_OPACITY] !== Math.fround( look.opacity ) ||
		stream.actors[at + ACTOR_TINT] !== Math.fround( look.tint );
}

/*
================
RetainedLook

What a retained row shows beside its graph: its opacity and its tint
word (particle-records.ts particleTintWord). The caller keeps one and
refills it each row.
================
*/
export interface RetainedLook {
	opacity: number;
	tint: number;
}

/*
================
writeRetainedRow

Retained graph row index (particle-records.ts ACTOR_GRAPH_SLOT): its
graph's frame slot and that slot's generation, its opacity and tint and
the graph palette. It stays until another history takes the row or the
opacity or tint moves.
================
*/
export function writeRetainedRow(
	stream: ParticleStream,
	index: number,
	history: ParticleHistory,
	look: RetainedLook
) {
	const graph = history.graph!, actors = stream.actors, at = index * PARTICLE_ACTOR;
	actors.fill( 0, at, at + PARTICLE_ACTOR );
	actors[at + ACTOR_GRAPH_SLOT] = graph.graphs.slot( graph.id );
	actors[at + ACTOR_OPACITY] = look.opacity;
	actors[at + ACTOR_TINT] = look.tint;
	actors[at + ACTOR_GRAPH_GENERATION] = graph.graphs.generation( graph.id );
	actors[at + ACTOR_GRAPH_VIEW] = graph.view;
	actors.set( stream.graphPalette!, at + ACTOR_PALETTE );
	stream.gpuRows!.follows[index] = NO_GPU_ROW;
	stream.gpuRows!.palettes[index] = NO_GPU_ROW;
	stream.graphRows!.instances[index] = graph.id;
	stream.owners[index] = history;
	stream.rowsChanged = true;
}

/*
================
beginParticleFrame

Start a frame: no particles counted yet, and the view mode's camera basis
from view (the world view matrix the billboards face).
================
*/
export function beginParticleFrame(
	stream: ParticleStream,
	view: Float32Array | undefined,
	activeRows = stream.rows
): void {
	hideRetiredRows( stream, activeRows );
	stream.live = 0;
	const mode = stream.primitive.billboard;
	if ( mode !== "camera" && mode !== "y" ) return;
	if ( !view ) throw Error( "Missing effect camera basis" );
	cameraAxes( view, mode, stream.basis );
	for ( let column = 0; column < 3; column++ ) {
		for ( let row = 0; row < 3; row++ ) stream.axes[column * 4 + row] = stream.basis[column * 3 + row]!;
	}
}

/*
================
hideRetiredRows

The rows past activeRows lose their records: retained capacity must never
keep a retired actor visible.
================
*/
export function hideRetiredRows( stream: ParticleStream, activeRows: number ): void {
	if ( !Number.isInteger( activeRows ) || activeRows < 0 || activeRows > stream.rows ) {
		throw Error( "Particle rows outside retained capacity" );
	}
	// Retained capacity must never keep a retired actor visible. Empty records
	// produce zero matrices in the existing GPU pass, including opaque effects.
	for ( let row = activeRows; row < stream.rows; row++ ) hideRow( stream, row );
}

/*
================
hideRow

Row loses its records and its owner; a retained row names no graph
instance. Nothing to do for a row that holds none.
================
*/
export function hideRow( stream: ParticleStream, row: number ): void {
	if ( !stream.owners[row] ) return;
	const first = row * stream.slots, end = first + stream.slots;
	for ( let slot = first; slot < end; slot++ ) hideRecord( stream.records, slot );
	stream.owners[row] = undefined;
	markDirty( stream, first, end );
	if ( !stream.graphRows ) return;
	// A retained row reads its graph's state in place: it names none now.
	stream.graphRows.instances[row] = NO_GPU_ROW;
	stream.rowsChanged = true;
}

/*
================
endParticleFrame

The device has taken this frame's dirty records.
================
*/
export function endParticleFrame( stream: ParticleStream ): void {
	stream.dirtyStart = stream.rows * stream.slots;
	stream.dirtyEnd = 0;
}
