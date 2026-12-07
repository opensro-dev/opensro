/*
===========================================================================

skeletal-samples.ts - one evaluation a skeletal sample, shared by consumers

A skeletal sample is one pose of one admitted model: its owner (the pose
object) and its revision. It is evaluated once a revision, by the skeleton
pass (animation-shader.ts), into a stable range of the bone arena
(bone-arena.ts). Every palette stream of every batch drawing the pose,
body, equipment and cloth alike, holds the sample and reads its bones;
the socket pass reads the same range for held items and effects. None of
them walks the hierarchy again.

Samples are evaluated in one group an admitted model (its skeleton and
clip set bind once): the group's rows are the samples queued this frame,
one workgroup a row. A sample queued twice in one frame keeps one row.

A sample lives while a stream holds it: refs counts the palette streams
whose slots name it, and the last release returns its range to the arena.
Each sample keeps its model admitted (SkeletalModel refs).

Clocked samples (a layer with a LayerClock, contracts/character.ts) are
held instead: their row stays in the group's held set, uploaded only when
the pose takes a new revision, and is evaluated every frame against the
one render clock (clock), so a steady crowd walks, runs and blends with
no CPU pose work and no upload. Times on the GPU are seconds since an
epoch the clock moves every EPOCH_SPAN_SECONDS (rebasing every held row),
so an f32 never holds an hours-long clock.

===========================================================================
*/

import type { CharacterClip, CharacterGpuLayer, CharacterGpuSample } from "@/engine/contracts/character";
import { MAX_GPU_LAYERS } from "@/engine/foundation/animation/gpu-pose-layers";
import { ANIMATION_BINDING } from "./animation-shader";
import { createBoneArena, type BoneRange } from "./bone-arena";
import type { BufferSlice, createStagedSlabs } from "./buffer-slabs";
import type { Retire } from "./retirement";

// One sample's input words (animation-shader.ts): a header of three vec4s
// (bone arena base, layer count, body volume, female; the rotated node;
// the rotator's quaternion), then MAX_GPU_LAYERS layer records of two
// vec4s: time, clip, weight, event lane; then the clock's time rate,
// weight rate, end and loop period (0 for none). An unclocked layer has
// rates 0 and no end, so its time and weight are the words as written.
const SAMPLE_HEADER_WORDS = 12;
const HEADER_BASE = 0;
const HEADER_LAYER_COUNT = 1;
const HEADER_VOLUME = 2;
const HEADER_FEMALE = 3;
const HEADER_ROTATED_NODE = 4;
const HEADER_ROTATION = 8;
const LAYER_WORDS = 8;
const LAYER_TIME = 0;
const LAYER_CLIP = 1;
const LAYER_WEIGHT = 2;
const LAYER_EVENT = 3;
const LAYER_RATE = 4;
const LAYER_WEIGHT_RATE = 5;
const LAYER_END = 6;
const LAYER_PERIOD = 7;
const SAMPLE_WORDS = SAMPLE_HEADER_WORDS + MAX_GPU_LAYERS * LAYER_WORDS;
// A time with no end: under f32's largest finite value, so a shader's
// min against it is exact on every device.
const NO_END = 3e38;
// The clock uniform: the render clock in seconds since the epoch.
const CLOCK_BYTES = 16;
// How far the render clock runs from its epoch before the epoch moves:
// an f32 second at 512 s still resolves 61 microseconds.
const EPOCH_SPAN_SECONDS = 512;
const WORD_BYTES = 4;
// A group's first row capacity; it doubles when a frame queues more.
const INITIAL_ROWS = 8;
// The Configuration uniform of animation-shader.ts.
const CONFIGURATION_BYTES = 48;
// A sample never evaluated: no pose revision is negative.
const UNEVALUATED = -1;
// A sample not queued this frame.
const NO_ROW = -1;

type StagedSlabs = ReturnType<typeof createStagedSlabs>;
type SampleRow = { data: Float32Array; words: Uint32Array; };

/*
================
RowSet

Rows of one group evaluated by one dispatch: the frame set (samples
queued this frame, cleared by dispatch) or the held set (clocked samples,
kept until their pose's next revision; dirty until staged).
================
*/
type RowSet = SampleRow & {
	input: BufferSlice;
	binding: GPUBindGroup | null;
	arena: number;
	count: number;
	queued: Skeleton[];
	dirty: boolean;
};

/*
================
SampleInput

What writeSample needs beyond the sample: the bone base it evaluates
into, the clip set's indices, and the clock's epoch.
================
*/
type SampleInput = { base: number; index: ReadonlyMap<CharacterClip, number>; epoch: number; };

/*
================
SkeletalModel

What a sample needs of its admitted model: the skeleton and clip set it
binds, its node count and skeleton configuration, and the admission refs
each live sample holds.
================
*/
export type SkeletalModel = {
	readonly buffer: GPUBuffer;
	readonly clips: { readonly buffer: GPUBuffer; };
	readonly nodes: number;
	readonly configuration: Uint32Array;
	refs: number;
};

/*
================
Skeleton

One skeletal sample: its range of the arena, the revision its bones hold
(or are queued at), and its row in this frame's group (NO_ROW otherwise).
stamp orders samples by their last evaluation.
================
*/
export type Skeleton = {
	readonly owner: object;
	readonly model: SkeletalModel;
	readonly range: BoneRange;
	version: number;
	refs: number;
	row: number;
	held: boolean;
	stamp: number;
};

/*
================
Evaluation

An admitted model's group: this frame's queued rows and its held rows.
================
*/
type Evaluation = {
	model: SkeletalModel;
	configuration: GPUBuffer;
	frame: RowSet;
	held: RowSet;
};

/*
================
SkeletonView

A sample's bones for a consumer: node n is the matrix at base + n of
buffer. generation is the sample's range's, arena the buffer's: either
changing means a consumer's binding over the old one is stale.
================
*/
export type SkeletonView = {
	readonly buffer: GPUBuffer;
	readonly base: number;
	readonly nodes: number;
	readonly generation: number;
	readonly arena: number;
};

/*
================
SamplePorts

What the samples owner works through: the device, retirement, the staged
input slabs it shares with the palette streams, the skeleton pipeline's
layout, and the model owner's retirement for a model no sample holds.
================
*/
export type SamplePorts = {
	device: GPUDevice;
	retire: Retire;
	inputs: StagedSlabs;
	layout: () => GPUBindGroupLayout;
	retireModel: ( model: SkeletalModel ) => void;
};

/*
================
writePhase

A clip phase as f32, rounded down: a STEP phase must not round across an
authored f32 key.
================
*/
function writePhase( row: SampleRow, at: number, time: number ) {
	row.data[at] = time;
	if ( row.data[at]! > time ) row.words[at]!--;
}

/*
================
writeSample

One sample's words at at: its bone base and layer count, then each
layer's record (writeLayer).
================
*/
function writeSample( row: SampleRow, at: number, sample: CharacterGpuSample, input: SampleInput ) {
	if ( sample.layers.length > MAX_GPU_LAYERS ) throw Error( "GPU sample has too many layers" );
	row.data[at + HEADER_BASE] = input.base;
	row.data[at + HEADER_LAYER_COUNT] = sample.layers.length;
	row.data[at + HEADER_VOLUME] = sample.volume;
	row.data[at + HEADER_FEMALE] = sample.female ? 1 : 0;
	row.data[at + HEADER_ROTATED_NODE] = sample.rotatedNode;
	row.data.set( sample.rotation, at + HEADER_ROTATION );
	for ( let k = 0; k < sample.layers.length; k++ ) {
		writeLayer( row, at + SAMPLE_HEADER_WORDS + k * LAYER_WORDS, sample.layers[k]!, input );
	}
}

/*
================
writeLayer

One layer's record: an unclocked layer's time (writePhase) and weight as
they are, a clocked one's line (writeClock).
================
*/
function writeLayer( row: SampleRow, at: number, layer: CharacterGpuLayer, input: SampleInput ) {
	row.data[at + LAYER_CLIP] = input.index.get( layer.clip )!;
	row.data[at + LAYER_EVENT] = layer.event ? 1 : 0;
	if ( layer.clock ) {
		writeClock( row, at, layer, input.epoch );
		return;
	}
	writePhase( row, at + LAYER_TIME, layer.time );
	row.data[at + LAYER_WEIGHT] = layer.weight;
	row.data[at + LAYER_RATE] = row.data[at + LAYER_WEIGHT_RATE] = row.data[at + LAYER_PERIOD] = 0;
	row.data[at + LAYER_END] = NO_END;
}

/*
================
writeClock

A clocked layer's line read at the epoch: its time and weight there,
their rates, its end (the producer's and the clip's, none for a loop)
and its loop period. A clip with no duration samples time 0, as the CPU
does (animation-pose.ts clipTime).
================
*/
function writeClock( row: SampleRow, at: number, layer: CharacterGpuLayer, epoch: number ) {
	const clock = layer.clock!, span = epoch - clock.at, duration = layer.clip.duration;
	const moving = duration > 0;
	row.data[at + LAYER_TIME] = moving ? clock.time + clock.rate * span : 0;
	row.data[at + LAYER_RATE] = moving ? clock.rate : 0;
	row.data[at + LAYER_END] = layer.loop || !moving ? NO_END : Math.min( clock.end, duration );
	row.data[at + LAYER_PERIOD] = layer.loop && moving ? duration : 0;
	row.data[at + LAYER_WEIGHT] = clock.weight + clock.weightRate * span;
	row.data[at + LAYER_WEIGHT_RATE] = clock.weightRate;
	settleLayer( row, at );
}

/*
================
settleLayer

Brings a clocked record's words near zero where its clamps hold them: a
looped time wrapped into its period, an ended time or a saturated weight
held with no rate. The record reads the same at every later clock, and
an epoch move never grows its words.
================
*/
function settleLayer( row: SampleRow, at: number ) {
	const data = row.data, period = data[at + LAYER_PERIOD]!, time = data[at + LAYER_TIME]!;
	if ( period > 0 && time >= period ) data[at + LAYER_TIME] = time % period;
	if ( data[at + LAYER_RATE]! >= 0 && time >= data[at + LAYER_END]! ) {
		data[at + LAYER_TIME] = data[at + LAYER_END]!;
		data[at + LAYER_RATE] = 0;
	}
	const weight = data[at + LAYER_WEIGHT]!, weightRate = data[at + LAYER_WEIGHT_RATE]!;
	if ( weightRate >= 0 && weight >= 1 ) data[at + LAYER_WEIGHT] = 1;
	if ( weightRate <= 0 && weight <= 0 ) data[at + LAYER_WEIGHT] = 0;
	if ( weightRate >= 0 && weight >= 1 || weightRate <= 0 && weight <= 0 ) data[at + LAYER_WEIGHT_RATE] = 0;
}

/*
================
rebaseLayer

A held record moved span seconds later along its line (the epoch moved):
read at the new epoch, the same line.
================
*/
function rebaseLayer( row: SampleRow, at: number, span: number ) {
	row.data[at + LAYER_TIME] = row.data[at + LAYER_TIME]! + row.data[at + LAYER_RATE]! * span;
	row.data[at + LAYER_WEIGHT] = row.data[at + LAYER_WEIGHT]! + row.data[at + LAYER_WEIGHT_RATE]! * span;
	settleLayer( row, at );
}

/*
================
clockedSample

Whether any layer of sample runs on a clock.
================
*/
function clockedSample( sample: CharacterGpuSample ): boolean {
	for ( const layer of sample.layers ) if ( layer.clock ) return true;
	return false;
}

/*
================
heldBy

The sample of owner's list evaluated on model, if any.
================
*/
function heldBy( list: readonly Skeleton[] | undefined, model: SkeletalModel ): Skeleton | undefined {
	if ( !list ) return undefined;
	for ( const skeleton of list ) if ( skeleton.model === model ) return skeleton;
	return undefined;
}

/*
================
createSkeletalSamples
================
*/
export function createSkeletalSamples( ports: SamplePorts ) {
	const device = ports.device;
	const retire = ports.retire;
	const inputs = ports.inputs;
	const arena = createBoneArena( device, retire );
	const owners = new Map<object, Skeleton[]>(),
		evaluations = new Map<SkeletalModel, Evaluation>(),
		pending = new Set<Evaluation>(),
		clocked = new Set<Evaluation>();
	const clockBuffer = device.createBuffer( {
		label: "animation-clock",
		size: CLOCK_BYTES,
		usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
	} );
	const clockWords = new Float32Array( CLOCK_BYTES / WORD_BYTES );
	const input: SampleInput = { base: 0, index: new Map(), epoch: 0 };
	let stamp = 0, evaluated = 0, epoch: number | undefined, clockWritten = Number.NaN;
	// Owners whose range was taken or given back since the last takeMoved:
	// the actor table (actor-table.ts) writes their bone words again.
	let moved: object[] = [], movedSpare: object[] = [];

	/*
	================
	createRowSet
	================
	*/
	function createRowSet(): RowSet {
		const data = new Float32Array( INITIAL_ROWS * SAMPLE_WORDS );
		return {
			data,
			words: new Uint32Array( data.buffer ),
			input: inputs.allocate( data.byteLength ),
			binding: null,
			arena: 0,
			count: 0,
			queued: [],
			dirty: false
		};
	}

	/*
	================
	evaluationFor

	model's group, made with its configuration on first use.
	================
	*/
	function evaluationFor( model: SkeletalModel ): Evaluation {
		const held = evaluations.get( model );
		if ( held ) return held;
		const configuration = device.createBuffer( {
			label: "animation-configuration",
			size: CONFIGURATION_BYTES,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
		} );
		const config = model.configuration;
		device.queue.writeBuffer( configuration, 0, config.buffer, config.byteOffset, config.byteLength );
		const evaluation: Evaluation = { model, configuration, frame: createRowSet(), held: createRowSet() };
		evaluations.set( model, evaluation );
		return evaluation;
	}

	/*
	================
	reserveRow

	Room for one more row in set: a full set doubles its rows and input
	range, keeping the rows written so far.
	================
	*/
	function reserveRow( set: RowSet ) {
		if ( (set.count + 1) * SAMPLE_WORDS <= set.data.length ) return;
		const data = new Float32Array( set.data.length * 2 );
		data.set( set.data );
		inputs.free( set.input );
		set.input = inputs.allocate( data.byteLength );
		set.data = data;
		set.words = new Uint32Array( data.buffer );
		set.binding = null;
		set.dirty = true;
	}

	/*
	================
	unqueue

	Drops skeleton's row from its set: the last row takes its place, so a
	freed range is never written by a stale row.
	================
	*/
	function unqueue( skeleton: Skeleton ) {
		const evaluation = evaluations.get( skeleton.model );
		if ( skeleton.row === NO_ROW || !evaluation ) return;
		const set = skeleton.held ? evaluation.held : evaluation.frame;
		const last = set.queued.pop()!;
		set.count--;
		if ( last !== skeleton ) {
			const from = set.count * SAMPLE_WORDS;
			set.data.copyWithin( skeleton.row * SAMPLE_WORDS, from, from + SAMPLE_WORDS );
			set.queued[skeleton.row] = last;
			last.row = skeleton.row;
		}
		skeleton.row = NO_ROW;
		set.dirty = true;
		if ( !evaluation.frame.count ) pending.delete( evaluation );
		if ( !evaluation.held.count ) clocked.delete( evaluation );
	}

	/*
	================
	bind

	set's bind group, made again when the arena's buffer changed.
	================
	*/
	function bind( evaluation: Evaluation, set: RowSet ): GPUBindGroup {
		if ( set.binding && set.arena === arena.generation() ) return set.binding;
		set.arena = arena.generation();
		set.binding = device.createBindGroup( {
			layout: ports.layout(),
			entries: [
				{ binding: ANIMATION_BINDING.skeleton, resource: { buffer: evaluation.model.buffer } },
				{ binding: ANIMATION_BINDING.clips, resource: { buffer: evaluation.model.clips.buffer } },
				{ binding: ANIMATION_BINDING.actors, resource: set.input.binding },
				{ binding: ANIMATION_BINDING.configuration, resource: { buffer: evaluation.configuration } },
				{ binding: ANIMATION_BINDING.bones, resource: { buffer: arena.buffer() } },
				{ binding: ANIMATION_BINDING.clock, resource: { buffer: clockBuffer } }
			]
		} );
		return set.binding;
	}

	/*
	================
	rebase

	Moves every held row span seconds later along its lines: the epoch
	moved by span.
	================
	*/
	function rebase( span: number ) {
		for ( const evaluation of clocked ) {
			const set = evaluation.held;
			for ( let row = 0; row < set.count; row++ ) rebaseRow( set, row * SAMPLE_WORDS, span );
			set.dirty = true;
		}
	}

	/*
	================
	rebaseRow
	================
	*/
	function rebaseRow( set: RowSet, at: number, span: number ) {
		const layers = set.data[at + HEADER_LAYER_COUNT]!;
		for ( let k = 0; k < layers; k++ ) rebaseLayer( set, at + SAMPLE_HEADER_WORDS + k * LAYER_WORDS, span );
	}

	/*
	================
	dispatchSet

	One dispatch of set's rows, a workgroup a row.
	================
	*/
	function dispatchSet( pass: GPUComputePassEncoder, evaluation: Evaluation, set: RowSet ): number {
		if ( !set.count ) return 0;
		pass.setBindGroup( 0, bind( evaluation, set ) );
		pass.dispatchWorkgroups( set.count );
		evaluated += set.count;
		return 1;
	}

	/*
	================
	stageClock

	The render clock's words, written when they changed and a held row
	reads them.
	================
	*/
	function stageClock() {
		const seconds = clockWords[0]!;
		if ( !clocked.size || seconds === clockWritten ) return;
		clockWritten = seconds;
		device.queue.writeBuffer( clockBuffer, 0, clockWords );
	}

	return {
		/*
		================
		acquire

		The sample of owner on model, held once more; a new one takes an arena
		range and holds model admitted. Null when the arena is full.
		================
		*/
		acquire( owner: object, model: SkeletalModel ): Skeleton | null {
			const list = owners.get( owner );
			const held = heldBy( list, model );
			if ( held ) {
				held.refs++;
				return held;
			}
			const range = arena.allocate( model.nodes );
			if ( !range ) return null;
			const skeleton: Skeleton = {
				owner,
				model,
				range,
				version: UNEVALUATED,
				refs: 1,
				row: NO_ROW,
				held: false,
				stamp: 0
			};
			if ( list ) list.push( skeleton );
			else owners.set( owner, [ skeleton ] );
			model.refs++;
			moved.push( owner );
			return skeleton;
		},
		/*
		================
		release

		Lets go of skeleton once; the last hold returns its range and its
		model's admission.
		================
		*/
		release( skeleton: Skeleton ) {
			if ( --skeleton.refs ) return;
			unqueue( skeleton );
			arena.release( skeleton.range );
			const list = owners.get( skeleton.owner )!;
			list.splice( list.indexOf( skeleton ), 1 );
			if ( !list.length ) owners.delete( skeleton.owner );
			moved.push( skeleton.owner );
			if ( !--skeleton.model.refs ) ports.retireModel( skeleton.model );
		},
		/*
		================
		clock

		The frame's render clock, in presentation seconds (the clock every
		LayerClock's at is in). The first clock, a clock that ran back, or one
		EPOCH_SPAN_SECONDS past the epoch sets the epoch at it, moving every
		held row with it.
		================
		*/
		clock( seconds: number ) {
			if ( epoch === undefined || seconds < epoch || seconds - epoch > EPOCH_SPAN_SECONDS ) {
				const from = epoch;
				epoch = seconds;
				if ( from !== undefined ) rebase( epoch - from );
			}
			clockWords[0] = seconds - epoch;
		},
		/*
		================
		queue

		Evaluates skeleton at version, once: a revision its bones already
		hold, or are queued at, queues nothing. A clocked sample's row is
		held, evaluated every frame until its next revision; any other is
		this frame's alone.
		================
		*/
		queue(
			skeleton: Skeleton,
			sample: CharacterGpuSample,
			version: number,
			index: ReadonlyMap<CharacterClip, number>
		) {
			if ( skeleton.version === version ) return;
			skeleton.version = version;
			const evaluation = evaluationFor( skeleton.model ), held = clockedSample( sample );
			if ( skeleton.row !== NO_ROW && skeleton.held !== held ) unqueue( skeleton );
			const set = held ? evaluation.held : evaluation.frame;
			if ( skeleton.row === NO_ROW ) {
				reserveRow( set );
				skeleton.row = set.count++;
				skeleton.held = held;
				set.queued.push( skeleton );
			}
			input.base = skeleton.range.base;
			input.index = index;
			// A row written before the first clock reads epoch 0, and that
			// clock moves it like any other.
			epoch ??= 0;
			input.epoch = epoch;
			writeSample( set, skeleton.row * SAMPLE_WORDS, sample, input );
			set.dirty = true;
			skeleton.stamp = ++stamp;
			(held ? clocked : pending).add( evaluation );
		},
		/*
		================
		held

		Whether skeleton's row is held (evaluated every frame from the clock).
		================
		*/
		held: ( skeleton: Skeleton ): boolean => skeleton.held && skeleton.row !== NO_ROW,
		/*
		================
		view

		The newest evaluated sample of owner, for a consumer that knows only
		the pose (the socket pass); null when the GPU never evaluated it.
		================
		*/
		view( owner: object ): SkeletonView | null {
			let newest: Skeleton | undefined;
			for ( const skeleton of owners.get( owner ) ?? [] ) {
				if ( skeleton.version !== UNEVALUATED && (!newest || skeleton.stamp > newest.stamp) ) newest = skeleton;
			}
			if ( !newest ) return null;
			return {
				buffer: arena.buffer(),
				base: newest.range.base,
				nodes: newest.model.nodes,
				generation: newest.range.generation,
				arena: arena.generation()
			};
		},
		/*
		================
		forget

		Drops the group of a model leaving admission.
		================
		*/
		forget( model: SkeletalModel ) {
			const evaluation = evaluations.get( model );
			if ( !evaluation ) return;
			pending.delete( evaluation );
			clocked.delete( evaluation );
			inputs.free( evaluation.frame.input );
			inputs.free( evaluation.held.input );
			retire( evaluation.configuration );
			evaluations.delete( model );
		},
		/*
		================
		stage

		Before the frame's input flush: carries a grown arena's bones across,
		stages every queued group's rows and every changed held set, and the
		clock.
		================
		*/
		stage( encoder: GPUCommandEncoder ) {
			arena.encode( encoder );
			for ( const evaluation of pending ) {
				const set = evaluation.frame;
				inputs.write( set.input, set.data, set.count * SAMPLE_WORDS * WORD_BYTES );
			}
			for ( const evaluation of clocked ) {
				const set = evaluation.held;
				if ( !set.dirty ) continue;
				inputs.write( set.input, set.data, set.count * SAMPLE_WORDS * WORD_BYTES );
				set.dirty = false;
			}
			stageClock();
		},
		queued: () => pending.size > 0 || clocked.size > 0,
		/*
		================
		dispatch

		One dispatch a queued set (a workgroup a sample), on pass with the
		skeleton pipeline set: every held set, then this frame's. Returns the
		dispatches.
		================
		*/
		dispatch( pass: GPUComputePassEncoder ): number {
			let dispatches = 0;
			for ( const evaluation of clocked ) dispatches += dispatchSet( pass, evaluation, evaluation.held );
			for ( const evaluation of pending ) {
				const set = evaluation.frame;
				dispatches += dispatchSet( pass, evaluation, set );
				for ( const skeleton of set.queued ) skeleton.row = NO_ROW;
				set.queued.length = 0;
				set.count = 0;
			}
			pending.clear();
			return dispatches;
		},
		/*
		================
		takeMoved

		The owners whose bones moved since the last call (a new range, or
		the last one released); the next call reuses the list.
		================
		*/
		takeMoved(): readonly object[] {
			const taken = moved;
			moved = movedSpare;
			moved.length = 0;
			movedSpare = taken;
			return taken;
		},
		bones: () => arena.buffer(),
		generation: () => arena.generation(),
		stats: () => ({ skeletons: arena.live(), boneBytes: arena.bytes(), evaluated }),
		/*
		================
		dispose
		================
		*/
		dispose() {
			for ( const evaluation of evaluations.values() ) evaluation.configuration.destroy();
			clockBuffer.destroy();
			evaluations.clear();
			pending.clear();
			clocked.clear();
			owners.clear();
			arena.dispose();
		}
	};
}

export type SkeletalSamples = ReturnType<typeof createSkeletalSamples>;
