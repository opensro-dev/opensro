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

===========================================================================
*/

import type { CharacterClip, CharacterGpuSample } from "@/engine/contracts/character";
import { MAX_GPU_LAYERS } from "@/engine/foundation/animation/gpu-pose-layers";
import { ANIMATION_BINDING } from "./animation-shader";
import { createBoneArena, type BoneRange } from "./bone-arena";
import type { BufferSlice, createStagedSlabs } from "./buffer-slabs";
import type { Retire } from "./retirement";

// One sample's input words (animation-shader.ts): a header of three vec4s
// (bone arena base, layer count, body volume, female; the rotated node;
// the rotator's quaternion), then MAX_GPU_LAYERS layer records (time,
// clip, weight, event lane), four words each.
const SAMPLE_HEADER_WORDS = 12;
const HEADER_BASE = 0;
const HEADER_LAYER_COUNT = 1;
const HEADER_VOLUME = 2;
const HEADER_FEMALE = 3;
const HEADER_ROTATED_NODE = 4;
const HEADER_ROTATION = 8;
const LAYER_WORDS = 4;
const LAYER_TIME = 0;
const LAYER_CLIP = 1;
const LAYER_WEIGHT = 2;
const LAYER_EVENT = 3;
const SAMPLE_WORDS = SAMPLE_HEADER_WORDS + MAX_GPU_LAYERS * LAYER_WORDS;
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
	stamp: number;
};

/*
================
Evaluation

An admitted model's group: this frame's queued rows and their samples.
================
*/
type Evaluation = SampleRow & {
	model: SkeletalModel;
	input: BufferSlice;
	configuration: GPUBuffer;
	binding: GPUBindGroup | null;
	arena: number;
	count: number;
	queued: Skeleton[];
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
layer's time (writePhase), clip index, weight and event lane.
================
*/
function writeSample(
	row: SampleRow,
	at: number,
	base: number,
	sample: CharacterGpuSample,
	index: ReadonlyMap<CharacterClip, number>
) {
	if ( sample.layers.length > MAX_GPU_LAYERS ) throw Error( "GPU sample has too many layers" );
	row.data[at + HEADER_BASE] = base;
	row.data[at + HEADER_LAYER_COUNT] = sample.layers.length;
	row.data[at + HEADER_VOLUME] = sample.volume;
	row.data[at + HEADER_FEMALE] = sample.female ? 1 : 0;
	row.data[at + HEADER_ROTATED_NODE] = sample.rotatedNode;
	row.data.set( sample.rotation, at + HEADER_ROTATION );
	for ( let k = 0; k < sample.layers.length; k++ ) {
		const layer = sample.layers[k]!, at2 = at + SAMPLE_HEADER_WORDS + k * LAYER_WORDS;
		writePhase( row, at2 + LAYER_TIME, layer.time );
		row.data[at2 + LAYER_CLIP] = index.get( layer.clip )!;
		row.data[at2 + LAYER_WEIGHT] = layer.weight;
		row.data[at2 + LAYER_EVENT] = layer.event ? 1 : 0;
	}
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
		pending = new Set<Evaluation>();
	let stamp = 0, evaluated = 0;
	// Owners whose range was taken or given back since the last takeMoved:
	// the actor table (actor-table.ts) writes their bone words again.
	let moved: object[] = [], movedSpare: object[] = [];

	/*
	================
	evaluationFor

	model's group, made with its configuration on first use.
	================
	*/
	function evaluationFor( model: SkeletalModel ): Evaluation {
		const held = evaluations.get( model );
		if ( held ) return held;
		const data = new Float32Array( INITIAL_ROWS * SAMPLE_WORDS );
		const configuration = device.createBuffer( {
			label: "animation-configuration",
			size: CONFIGURATION_BYTES,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
		} );
		const config = model.configuration;
		device.queue.writeBuffer( configuration, 0, config.buffer, config.byteOffset, config.byteLength );
		const evaluation: Evaluation = {
			model,
			data,
			words: new Uint32Array( data.buffer ),
			input: inputs.allocate( data.byteLength ),
			configuration,
			binding: null,
			arena: 0,
			count: 0,
			queued: []
		};
		evaluations.set( model, evaluation );
		return evaluation;
	}

	/*
	================
	reserveRow

	Room for one more row in evaluation: a full group doubles its rows and
	input range, keeping the rows queued so far.
	================
	*/
	function reserveRow( evaluation: Evaluation ) {
		if ( (evaluation.count + 1) * SAMPLE_WORDS <= evaluation.data.length ) return;
		const data = new Float32Array( evaluation.data.length * 2 );
		data.set( evaluation.data );
		inputs.free( evaluation.input );
		evaluation.input = inputs.allocate( data.byteLength );
		evaluation.data = data;
		evaluation.words = new Uint32Array( data.buffer );
		evaluation.binding = null;
	}

	/*
	================
	unqueue

	Drops skeleton's row from its group: the last row takes its place, so a
	freed range is never written by a stale row.
	================
	*/
	function unqueue( skeleton: Skeleton ) {
		const evaluation = evaluations.get( skeleton.model );
		if ( skeleton.row === NO_ROW || !evaluation ) return;
		const last = evaluation.queued.pop()!;
		evaluation.count--;
		if ( last !== skeleton ) {
			const from = evaluation.count * SAMPLE_WORDS;
			evaluation.data.copyWithin( skeleton.row * SAMPLE_WORDS, from, from + SAMPLE_WORDS );
			evaluation.queued[skeleton.row] = last;
			last.row = skeleton.row;
		}
		skeleton.row = NO_ROW;
		if ( !evaluation.count ) pending.delete( evaluation );
	}

	/*
	================
	bind

	evaluation's bind group, made again when the arena's buffer changed.
	================
	*/
	function bind( evaluation: Evaluation ): GPUBindGroup {
		if ( evaluation.binding && evaluation.arena === arena.generation() ) return evaluation.binding;
		evaluation.arena = arena.generation();
		evaluation.binding = device.createBindGroup( {
			layout: ports.layout(),
			entries: [
				{ binding: ANIMATION_BINDING.skeleton, resource: { buffer: evaluation.model.buffer } },
				{ binding: ANIMATION_BINDING.clips, resource: { buffer: evaluation.model.clips.buffer } },
				{ binding: ANIMATION_BINDING.actors, resource: evaluation.input.binding },
				{ binding: ANIMATION_BINDING.configuration, resource: { buffer: evaluation.configuration } },
				{ binding: ANIMATION_BINDING.bones, resource: { buffer: arena.buffer() } }
			]
		} );
		return evaluation.binding;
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
			const skeleton: Skeleton = { owner, model, range, version: UNEVALUATED, refs: 1, row: NO_ROW, stamp: 0 };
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
		queue

		Evaluates skeleton at version this frame, once: a revision its bones
		already hold, or are queued at, queues nothing.
		================
		*/
		queue( skeleton: Skeleton, sample: CharacterGpuSample, version: number, index: ReadonlyMap<CharacterClip, number> ) {
			if ( skeleton.version === version ) return;
			skeleton.version = version;
			const evaluation = evaluationFor( skeleton.model );
			if ( skeleton.row === NO_ROW ) {
				reserveRow( evaluation );
				skeleton.row = evaluation.count++;
				evaluation.queued.push( skeleton );
			}
			writeSample( evaluation, skeleton.row * SAMPLE_WORDS, skeleton.range.base, sample, index );
			skeleton.stamp = ++stamp;
			pending.add( evaluation );
		},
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
			inputs.free( evaluation.input );
			retire( evaluation.configuration );
			evaluations.delete( model );
		},
		/*
		================
		stage

		Before the frame's input flush: carries a grown arena's bones across
		and stages every queued group's rows.
		================
		*/
		stage( encoder: GPUCommandEncoder ) {
			arena.encode( encoder );
			for ( const evaluation of pending ) {
				inputs.write( evaluation.input, evaluation.data, evaluation.count * SAMPLE_WORDS * WORD_BYTES );
			}
		},
		queued: () => pending.size > 0,
		/*
		================
		dispatch

		One dispatch a queued group, a workgroup a sample, on pass with the
		skeleton pipeline set. Returns the dispatches.
		================
		*/
		dispatch( pass: GPUComputePassEncoder ): number {
			let dispatches = 0;
			for ( const evaluation of pending ) {
				pass.setBindGroup( 0, bind( evaluation ) );
				pass.dispatchWorkgroups( evaluation.count );
				evaluated += evaluation.count;
				dispatches++;
				for ( const skeleton of evaluation.queued ) skeleton.row = NO_ROW;
				evaluation.queued.length = 0;
				evaluation.count = 0;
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
			evaluations.clear();
			pending.clear();
			owners.clear();
			arena.dispose();
		}
	};
}

export type SkeletalSamples = ReturnType<typeof createSkeletalSamples>;
