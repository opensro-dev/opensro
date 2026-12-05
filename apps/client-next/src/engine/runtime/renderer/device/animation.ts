/*
===========================================================================

animation.ts - GPU skeletal animation: admission, streams and encoding

Admits a model's animation inputs to the GPU once, keeps one input stream
per palette source, and encodes the compute pass that evaluates the
bones. Models the GPU path cannot run fall back to CPU poses.

A stream's inputs (one 16-byte row a pose) are a range of a staged slab
set (buffer-slabs.ts), not a buffer of its own: every pending stream's
rows reach the GPU in one write an encode, not one write a stream. The
range binds with the size the stream's own buffer had, so the shader reads
the same bytes it did. That size is the stream's capacity, never its row
count: a recycled range still holds an earlier stream's rows past this
frame's (a buffer of its own began zeroed), and only the dispatch, one
workgroup a row, says how many rows are read.

A model's inputs are two buffers (gpu-animation-plan.ts): its skeleton,
owned by the model, and its clip set, shared by every admitted model with
the same clips. An assembled character therefore uploads a few kilobytes,
not its body's whole keyframe set again.

===========================================================================
*/

import type {
	CharacterClip,
	CharacterGpuSample,
	CharacterModel,
	CharacterPrimitive
} from "@/engine/contracts/character";
import {
	createGpuClipPlan,
	createGpuSkeletonPlan,
	type GpuClipPlan,
	type GpuClipPlanSource,
	type GpuSkeletonPlan
} from "@/engine/foundation/animation/gpu-animation-plan";
import type { GpuTimingFrame } from "../internal/gpu-contract";
import { animationShader } from "./animation-shader";
import { destroyNow, type Retire } from "./retirement";
import { createStagedSlabs, type BufferSlice } from "./buffer-slabs";
import { isCharacterAnimationExtension } from "@/engine/foundation/animation/character-render-plan";
import { MAX_GPU_LAYERS } from "@/engine/foundation/animation/gpu-pose-layers";
type Sample = CharacterGpuSample;
// One sample's input words (animation-shader.ts): a header of three vec4s
// (palette slot, layer count, body volume, female; the rotated node; the
// rotator's quaternion), then MAX_GPU_LAYERS layer records (time, clip,
// weight, event lane), four words each.
const SAMPLE_HEADER_WORDS = 12;
const HEADER_ROTATED_NODE = 4;
const HEADER_ROTATION = 8;
const LAYER_WORDS = 4;
const SAMPLE_WORDS = SAMPLE_HEADER_WORDS + MAX_GPU_LAYERS * LAYER_WORDS;
/*
================
ClipSet

A resident clip set; refs counts the admitted models that bind it.
================
*/
type ClipSet = {
	clips: readonly CharacterClip[];
	buffer: GPUBuffer;
	bytes: number;
	refs: number;
	plan: GpuClipPlan;
};
/*
================
Model

A resident skeleton; refs counts the streams that bind it.
================
*/
type Model = {
	source: CharacterModel;
	buffer: GPUBuffer;
	bytes: number;
	refs: number;
	clips: ClipSet;
	configurations: ReadonlyMap<CharacterPrimitive, Uint32Array>;
};
/*
================
Stream
================
*/
type Stream = {
	model: Model;
	primitive: CharacterPrimitive;
	output: GPUBuffer;
	input: BufferSlice;
	configuration: GPUBuffer;
	binding: GPUBindGroup;
	data: Float32Array;
	words: Uint32Array;
	count: number;
};
const STATIC_BYTES = 32 << 20, STREAM_BYTES = 8 << 20;
// The Configuration uniform of animation-shader.ts.
const CONFIGURATION_BYTES = 48;

/*
================
createGpuAnimationResources

Device owns every GPU reference. Geometry owns output palettes; this owner
borrows them only while their source stream is live. No readback is needed.
================
*/
/*
================
writePhase

A clip phase as f32, rounded down: a STEP phase must not round across an
authored f32 key.
================
*/
function writePhase( row: { data: Float32Array; words: Uint32Array; }, at: number, time: number ) {
	row.data[at] = time;
	if ( row.data[at]! > time ) row.words[at]!--;
}

/*
================
validSample

Whether the pass can take sample: one to MAX_GPU_LAYERS layers, each at a
finite, non-negative time with a finite, positive weight.
================
*/
function validSample( sample: Sample ): boolean {
	if ( !sample.layers.length || sample.layers.length > MAX_GPU_LAYERS ) return false;
	if ( !Number.isFinite( sample.volume ) || !Array.from( sample.rotation ).every( Number.isFinite ) ) return false;
	return sample.layers.every( layer =>
		Number.isFinite( layer.time ) && layer.time >= 0 && Number.isFinite( layer.weight ) && layer.weight > 0
	);
}

/*
================
writeSample

One sample's words at at: its palette slot and layer count, then each
layer's time (writePhase), clip index, weight and event lane.
================
*/
function writeSample(
	row: { data: Float32Array; words: Uint32Array; },
	at: number,
	slot: number,
	sample: Sample,
	index: ReadonlyMap<CharacterClip, number>
) {
	if ( sample.layers.length > MAX_GPU_LAYERS ) throw Error( "GPU sample has too many layers" );
	row.data[at] = slot;
	row.data[at + 1] = sample.layers.length;
	row.data[at + 2] = sample.volume;
	row.data[at + 3] = sample.female ? 1 : 0;
	row.data[at + HEADER_ROTATED_NODE] = sample.rotatedNode;
	row.data.set( sample.rotation, at + HEADER_ROTATION );
	for ( let k = 0; k < sample.layers.length; k++ ) {
		const layer = sample.layers[k]!, base = at + SAMPLE_HEADER_WORDS + k * LAYER_WORDS;
		writePhase( row, base, layer.time );
		row.data[base + 1] = index.get( layer.clip )!;
		row.data[base + 2] = layer.weight;
		row.data[base + 3] = layer.event ? 1 : 0;
	}
}

export function createGpuAnimationResources( device: GPUDevice, retire: Retire = destroyNow ) {
	let failure: string | null = null;
	let disposed = false,
		pipeline: GPUComputePipeline | undefined,
		staticBytes = 0,
		streamBytes = 0,
		dispatches = 0,
		inputUploads = 0,
		poses = 0;
	const models = new Map<CharacterModel, Model>(),
		clipSets = new Map<readonly CharacterClip[], ClipSet>(),
		streams = new Map<Float32Array, Stream>(),
		pending = new Set<Stream>(),
		unsupported = new WeakSet<CharacterModel>(),
		inputs = createStagedSlabs(
			device,
			"animation-inputs",
			GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
			retire
		);
	// CPU-side plans. A model whose current clip is not GPU-eligible is refused
	// before admission; without these it rebuilt its plan every frame. A null
	// entry records a clip set or skeleton the GPU must not run.
	const clipPlans = new WeakMap<readonly CharacterClip[], GpuClipPlan | null>(),
		skeletonPlans = new WeakMap<CharacterModel, GpuSkeletonPlan | null>();
	// A body's latest clip plan, by its first clip: an admitted native clip
	// makes a new array of the old clips plus it (characters.ts animation),
	// and its plan extends this one instead of packing every clip again.
	const latestClipPlans = new WeakMap<CharacterClip, GpuClipPlanSource>();
	const ready = Promise.resolve()
		.then( () =>
			device.createComputePipelineAsync( {
				label: "skeletal-animation",
				layout: "auto",
				compute: {
					module: device.createShaderModule( { label: "skeletal-animation", code: animationShader } ),
					entryPoint: "main"
				}
			} )
		)
		.then( value => {
			if ( !disposed ) pipeline = value;
		} )
		.catch( error => {
			if ( !disposed ) failure = String( error );
		} );

	/*
	================
	clipPlanFor
	================
	*/
	function clipPlanFor( clips: readonly CharacterClip[] ): GpuClipPlan | null {
		let plan = clipPlans.get( clips );
		if ( plan !== undefined ) return plan;
		const first = clips[0];
		plan = createGpuClipPlan( clips, first ? latestClipPlans.get( first ) : undefined );
		clipPlans.set( clips, plan );
		if ( first && plan ) latestClipPlans.set( first, { clips, plan } );
		return plan;
	}

	/*
	================
	skeletonPlanFor
	================
	*/
	function skeletonPlanFor( model: CharacterModel, clipNodes: number ): GpuSkeletonPlan | null {
		let plan = skeletonPlans.get( model );
		if ( plan === undefined ) {
			plan = createGpuSkeletonPlan( model, clipNodes );
			skeletonPlans.set( model, plan );
		}
		return plan;
	}

	/*
	================
	staticBuffer

	A storage buffer holding data, destroyed again if the write throws.
	================
	*/
	function staticBuffer( label: string, data: Float32Array ): GPUBuffer {
		const buffer = device.createBuffer( {
			label,
			size: data.byteLength,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
		} );
		try {
			device.queue.writeBuffer( buffer, 0, data.buffer, data.byteOffset, data.byteLength );
		} catch ( error ) {
			buffer.destroy();
			throw error;
		}
		return buffer;
	}

	/*
	================
	retireModel

	Destroys an admitted model's skeleton and lets go of its clip set.
	================
	*/
	function retireModel( key: CharacterModel, model: Model ) {
		retire( model.buffer );
		staticBytes -= model.bytes;
		models.delete( key );
		if ( !--model.clips.refs ) {
			retire( model.clips.buffer );
			staticBytes -= model.clips.bytes;
			clipSets.delete( model.clips.clips );
		}
	}

	/*
	================
	admit

	The resident inputs of model, admitting its skeleton and, when no other
	model holds it, its clip set. Null when the GPU must not run the model
	or the static budget is full.
	================
	*/
	function admit( model: CharacterModel ): Model | null {
		const admitted = models.get( model );
		if ( admitted ) return admitted;
		const clipPlan = clipPlanFor( model.clips );
		const skeletonPlan = clipPlan ? skeletonPlanFor( model, clipPlan.nodes ) : null;
		if ( !clipPlan || !skeletonPlan ) {
			unsupported.add( model );
			return null;
		}
		const shared = clipSets.get( model.clips );
		const bytes = skeletonPlan.data.byteLength + (shared ? 0 : clipPlan.data.byteLength);
		if ( staticBytes + bytes > STATIC_BYTES ) {
			unsupported.add( model );
			return null;
		}
		let clips = shared;
		if ( !clips ) {
			clips = {
				clips: model.clips,
				buffer: staticBuffer( "animation-clips", clipPlan.data ),
				bytes: clipPlan.data.byteLength,
				refs: 0,
				plan: clipPlan
			};
			clipSets.set( model.clips, clips );
			staticBytes += clips.bytes;
		}
		let buffer: GPUBuffer;
		try {
			buffer = staticBuffer( "animation-skeleton", skeletonPlan.data );
		} catch ( error ) {
			if ( !clips.refs ) {
				clips.buffer.destroy();
				staticBytes -= clips.bytes;
				clipSets.delete( model.clips );
			}
			throw error;
		}
		const entry: Model = {
			source: model,
			buffer,
			bytes: skeletonPlan.data.byteLength,
			refs: 0,
			clips,
			configurations: skeletonPlan.configurations
		};
		clips.refs++;
		models.set( model, entry );
		staticBytes += entry.bytes;
		return entry;
	}

	/*
	================
	release
	================
	*/
	function release( source: Float32Array ) {
		const row = streams.get( source );
		if ( !row ) return;
		pending.delete( row );
		// A pass encoded earlier this frame may still bind the row.
		inputs.free( row.input );
		retire( row.configuration );
		streamBytes -= row.data.byteLength + CONFIGURATION_BYTES;
		streams.delete( source );
		if ( !--row.model.refs ) {
			for ( const [model, value] of models ) {
				if ( value === row.model ) {
					retireModel( model, value );
					break;
				}
			}
		}
	}
	return {
		ready,
		/*
		================
		prepare

		Queues the bones of samples into source's palette; false leaves them to
		the CPU path.
		================
		*/
		prepare(
			source: Float32Array,
			output: GPUBuffer,
			model: CharacterModel,
			primitive: CharacterPrimitive,
			samples: readonly (Sample | null)[]
		): boolean {
			if ( disposed ) throw Error( "Disposed GPU animation owner" );
			if (
				!pipeline || unsupported.has( model ) || !samples.some( s => s !== null ) || !primitive.joints.length
			) return false;
			const capacity = source.length / (primitive.joints.length * 16);
			// A row keeps its output (checked below on every prepare), so the
			// output's size is read for a new row only: reading it crosses into
			// the browser. Either way it is refused before anything is admitted.
			if (
				!Number.isInteger( capacity ) || samples.length > capacity ||
				!streams.has( source ) && source.byteLength > output.size
			) throw Error( "GPU animation palette capacity exceeded" );
			if (
				samples.some( s => s !== null && !validSample( s ) )
			) return false;
			if ( !model.primitives.includes( primitive ) ) throw Error( "Unknown GPU palette binding" );
			if (
				!streams.has( source ) && streamBytes + capacity * SAMPLE_WORDS * 4 + CONFIGURATION_BYTES > STREAM_BYTES
			) {
				return false;
			}
			// Eligibility belongs to the clip set; check it before admitting anything.
			const clipPlan = models.get( model )?.clips.plan ?? clipPlanFor( model.clips );
			if ( !clipPlan ) {
				unsupported.add( model );
				return false;
			}
			if (
				samples.some( s => s !== null && s.layers.some( layer => !clipPlan.eligible.has( layer.clip ) ) )
			) {
				return false;
			}
			const previous = streams.get( source );
			if ( previous && previous.model.source !== model ) {
				if (
					previous.primitive !== primitive || previous.output !== output ||
					!isCharacterAnimationExtension( previous.model.source, model )
				) throw Error( "GPU animation stream identity changed" );
				// Catalog packing may change skeleton offsets. Rebind only compute
				// inputs; the geometry-owned output and all mesh buffers stay live.
				release( source );
			}
			const admitted = admit( model );
			if ( !admitted ) return false;
			const config = admitted.configurations.get( primitive );
			if ( !config ) throw Error( "Unknown GPU palette binding" );
			let row = streams.get( source );
			if ( !row ) {
				const data = new Float32Array( capacity * SAMPLE_WORDS );
				if ( streamBytes + data.byteLength + CONFIGURATION_BYTES > STREAM_BYTES ) return false;
				let input: BufferSlice | undefined, configuration: GPUBuffer | undefined;
				try {
					input = inputs.allocate( data.byteLength );
					configuration = device.createBuffer( {
						label: "animation-configuration",
						size: CONFIGURATION_BYTES,
						usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
					} );
					device.queue.writeBuffer( configuration, 0, config.buffer, config.byteOffset, config.byteLength );
					const binding = device.createBindGroup( {
						layout: pipeline.getBindGroupLayout( 0 ),
						entries: [
							{ binding: 0, resource: { buffer: admitted.buffer } },
							{ binding: 1, resource: { buffer: admitted.clips.buffer } },
							{ binding: 2, resource: input.binding },
							{ binding: 3, resource: { buffer: output } },
							{ binding: 4, resource: { buffer: configuration } }
						]
					} );
					row = {
						model: admitted,
						primitive,
						output,
						input,
						configuration,
						binding,
						data,
						words: new Uint32Array( data.buffer ),
						count: 0
					};
					streams.set( source, row );
					admitted.refs++;
					streamBytes += data.byteLength + CONFIGURATION_BYTES;
				} catch ( error ) {
					if ( input ) inputs.free( input );
					configuration?.destroy();
					if ( !admitted.refs ) retireModel( model, admitted );
					throw error;
				}
			}
			if ( row.model !== admitted || row.primitive !== primitive || row.output !== output ) {
				throw Error( "GPU animation stream identity changed" );
			}
			let count = 0;
			for ( let i = 0; i < samples.length; i++ ) {
				const sample = samples[i];
				if ( !sample ) continue;
				writeSample( row, count++ * SAMPLE_WORDS, i, sample, clipPlan.index );
			}
			row.count = count;
			inputs.write( row.input, row.data, count * SAMPLE_WORDS * 4 );
			pending.add( row );
			return true;
		},
		/*
		================
		cancel
		================
		*/
		cancel( source: Float32Array ) {
			const row = streams.get( source );
			if ( row ) pending.delete( row );
		},
		/*
		================
		encode

		One write carries every pending stream's rows before the pass. A
		stream prepared again after an earlier encode this frame is pending
		again; its rows go up in the next encode's write. Both writes precede
		the frame's submit, so an earlier pass of the same command buffer
		reads the new rows too, as it did from the stream's own buffer.
		================
		*/
		encode( encoder: GPUCommandEncoder, timing?: GpuTimingFrame ) {
			if ( disposed ) throw Error( "Disposed GPU animation owner" );
			if ( !pending.size ) return;
			inputUploads += inputs.flush();
			const pass = encoder.beginComputePass( {
				label: "skeletal-animation",
				timestampWrites: timing?.pass( "skeletal-animation" )
			} );
			pass.setPipeline( pipeline! );
			for ( const row of pending ) {
				pass.setBindGroup( 0, row.binding );
				pass.dispatchWorkgroups( row.count );
				dispatches++;
				poses += row.count;
			}
			pass.end();
			pending.clear();
		},
		release,
		stats: () => ({
			enabled: !disposed,
			ready: !!pipeline,
			failure,
			models: models.size,
			clipSets: clipSets.size,
			streams: streams.size,
			staticBytes,
			streamBytes,
			dispatches,
			inputUploads,
			poses
		}),
		/*
		================
		dispose
		================
		*/
		dispose() {
			if ( disposed ) return;
			disposed = true;
			for ( const source of streams.keys() ) release( source );
			for ( const [model, row] of [ ...models ] ) retireModel( model, row );
			inputs.dispose();
			models.clear();
			clipSets.clear();
			pending.clear();
			staticBytes = streamBytes = 0;
			pipeline = undefined;
		}
	};
}
