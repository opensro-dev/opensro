/*
===========================================================================

animation.ts - GPU skeletal animation: admission, palettes and encoding

Admits a model's animation inputs to the GPU once, keeps one palette
stream per palette source, and encodes the two compute passes: the
skeleton pass evaluates each skeletal sample once (skeletal-samples.ts),
then the palette pass turns its bones into each stream's skin palette.
Models the GPU path cannot run fall back to CPU poses.

A model's inputs are two buffers (gpu-animation-plan.ts): its skeleton,
owned by the model, and its clip set, shared by every admitted model with
the same clips. An assembled character therefore uploads a few kilobytes,
not its body's whole keyframe set again.

Hierarchy evaluation is separate from palette generation. A palette
stream's slot names its skeletal sample (the pose, GpuBonesRequest
owners); every stream, primitive and batch drawing that pose reads the one
evaluation's bones, at the sample's stable range of the bone arena
(bone-arena.ts), and only multiplies the inverse binds. A stream's rows
(one vec4 a slot: bone base, palette slot, body volume, female) are a
range of a staged slab set (buffer-slabs.ts): every pending stream's rows
reach the GPU in one write an encode. The skin palette belongs to geometry
and only skinning reads it; the bones are the shared skeletal provider for
held items, effects and cloth (skeleton), read on the GPU with no
readback.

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
import type { GpuBonesRequest, GpuTimingFrame } from "../internal/gpu-contract";
import { animationShader, PALETTE_BINDING, paletteShader } from "./animation-shader";
import {
	createSkeletalSamples,
	type SkeletalModel,
	type SkeletalSamples,
	type Skeleton,
	type SkeletonView
} from "./skeletal-samples";
import { destroyNow, type Retire } from "./retirement";
import { createStagedSlabs, type BufferSlice } from "./buffer-slabs";
import { isCharacterAnimationExtension } from "@/engine/foundation/animation/character-render-plan";
import { GPU_FULL, GPU_STARTING, MAX_GPU_LAYERS } from "@/engine/foundation/animation/gpu-pose-layers";

// One palette row's words (animation-shader.ts paletteShader): bone base,
// palette slot, body volume, female.
const ROW_WORDS = 4;
const ROW_BASE = 0;
const ROW_SLOT = 1;
const ROW_VOLUME = 2;
const ROW_FEMALE = 3;
const WORD_BYTES = 4;
const MATRIX_FLOATS = 16;
// Budgets: admitted skeletons and clip sets, stream inputs, bone transforms.
// One resident clip set of a shipped body or mob measures 1.2-1.5 MiB
// packed (the europewoman_devil and snakedemon.material-3 tables), so the
// static budget holds some forty sets: a town or tomb screen fields more
// distinct models than the twenty-odd the first sizing held, and every
// model past it declined. The bone arena's own cap (bone-arena.ts) stays.
const MIB = 1 << 20;
const STATIC_BYTES = 64 * MIB;
const STREAM_BYTES = 8 * MIB;
// The Configuration uniform of animation-shader.ts and its node count word.
const CONFIGURATION_BYTES = 48;
const CONFIGURATION_NODES = 0;
// The data of a plan whose packed bytes the GPU buffer now holds: the
// CPU keeps the plan's metadata (index, eligibility, nodes) and rebuilds
// the bytes only if the set is admitted again after retiring. Identity
// marks the light plan; a real plan for zero clips is indistinguishable
// by length alone.
const NO_PLAN_DATA = new Float32Array( 0 );

type Sample = CharacterGpuSample;
type AnimationRequest = GpuBonesRequest;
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

A resident skeleton; refs counts the streams and skeletal samples that
bind it. nodes and configuration are its skeleton's (any primitive's
configuration: the hierarchy words are the same for each).
================
*/
type Model = SkeletalModel & {
	source: CharacterModel;
	bytes: number;
	clips: ClipSet;
	configurations: ReadonlyMap<CharacterPrimitive, Uint32Array>;
};
/*
================
Stream

One palette source's rows and output. held[i] is slot i's skeletal
sample (null for a CPU slot); spare is the array the next prepare fills.
binding is made again when the bone arena's buffer changed (arena).
================
*/
type Stream = {
	model: Model;
	primitive: CharacterPrimitive;
	output: GPUBuffer;
	input: BufferSlice;
	data: Float32Array;
	configuration: GPUBuffer;
	binding: GPUBindGroup | null;
	arena: number;
	count: number;
	held: (Skeleton | null)[];
	spare: (Skeleton | null)[];
};
/*
================
StreamRequest

What openStream needs to make a new stream.
================
*/
type StreamRequest = {
	source: Float32Array;
	output: GPUBuffer;
	admitted: Model;
	primitive: CharacterPrimitive;
	config: Uint32Array;
	capacity: number;
};
/*
================
SkeletonTransforms

A pose's bones as the shared skeletal provider gives them (SkeletonView):
node n is the matrix at (base + n) * MATRIX_BYTES of buffer.
================
*/
export type SkeletonTransforms = SkeletonView;

/*
================
releaseHeld

Lets go of each sample of held, emptying it.
================
*/
function releaseHeld( samples: SkeletalSamples, held: (Skeleton | null)[] ) {
	for ( let skeletonIndex = 0, skeletonList = held; skeletonIndex < skeletonList.length; skeletonIndex++ ) {
		const skeleton = skeletonList[skeletonIndex]!;
		if ( skeleton ) samples.release( skeleton );
	}
	held.length = 0;
}

/*
================
decline

Record why this submission uses CPU palettes without allocating a result.
================
*/
function decline( request: AnimationRequest, reason: string ): false {
	request.refusal = reason;
	return false;
}

/*
================
validSample

Whether the pass can take sample: one to MAX_GPU_LAYERS layers, each at a
finite, non-negative time with a finite weight, positive unless a clock
ramps it (validLayer).
================
*/
function validSample( sample: Sample ): boolean {
	if ( !sample.layers.length || sample.layers.length > MAX_GPU_LAYERS ) return false;
	if ( !Number.isFinite( sample.volume ) ) return false;
	for ( let i = 0; i < sample.rotation.length; i++ ) {
		if ( !Number.isFinite( sample.rotation[i] ) ) return false;
	}
	return sample.layers.every( validLayer );
}

/*
================
validLayer

A layer's time and weight, and a clock's every number, finite; its time
non-negative and its weight positive, or zero on a clock.
================
*/
function validLayer( layer: Sample["layers"][number] ): boolean {
	if ( !Number.isFinite( layer.time ) || layer.time < 0 || !Number.isFinite( layer.weight ) ) return false;
	const clock = layer.clock;
	if ( !clock ) return layer.weight > 0;
	return layer.weight >= 0 && Number.isFinite( clock.at ) && Number.isFinite( clock.time ) &&
		Number.isFinite( clock.rate ) && Number.isFinite( clock.weight ) && Number.isFinite( clock.weightRate ) &&
		!Number.isNaN( clock.end );
}

/*
================
lightClipPlan / lightSkeletonPlan

A plan without its packed bytes (NO_PLAN_DATA): everything the CPU
reads after the upload - the clip index and eligibility, the skeleton
configurations - over none of the bulk. The retained per-body source in
latestClipPlans keeps its bytes: a catalog extension packs against
them. Any other plan the caches hold is light once its buffer exists.
================
*/
function lightClipPlan( plan: GpuClipPlan ): GpuClipPlan {
	return { data: NO_PLAN_DATA, nodes: plan.nodes, index: plan.index, eligible: plan.eligible };
}

function lightSkeletonPlan( plan: GpuSkeletonPlan ): GpuSkeletonPlan {
	return { data: NO_PLAN_DATA, configurations: plan.configurations };
}

/*
================
createGpuAnimationResources

Device owns every GPU reference. Geometry owns output palettes; this owner
borrows them only while their source stream is live. The skeletal samples
(skeletal-samples.ts) own the bone transforms. No readback is needed.
================
*/
export function createGpuAnimationResources( device: GPUDevice, retire: Retire = destroyNow ) {
	let failure: string | null = null;
	let disposed = false,
		pipeline: GPUComputePipeline | undefined,
		palettePipeline: GPUComputePipeline | undefined,
		staticBytes = 0,
		streamBytes = 0,
		dispatches = 0,
		inputUploads = 0,
		poses = 0;
	const models = new Map<CharacterModel, Model>(),
		clipSets = new Map<readonly CharacterClip[], ClipSet>(),
		streams = new Map<Float32Array, Stream>(),
		pending = new Set<Stream>(),
		// Streams holding a held (clocked) sample: their palettes follow
		// bones the skeleton pass writes every frame, so they run every
		// frame from rows uploaded once.
		clockedStreams = new Set<Stream>(),
		unsupported = new WeakSet<CharacterModel>(),
		inputs = createStagedSlabs(
			device,
			"animation-inputs",
			GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
			retire
		);
	const samples = createSkeletalSamples( {
		device,
		retire,
		inputs,
		layout: () => pipeline!.getBindGroupLayout( 0 ),
		retireModel: model => retireModel( model as Model )
	} );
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
			Promise.all( [
				computePipeline( "skeletal-animation", animationShader ),
				computePipeline( "skeletal-palettes", paletteShader )
			] )
		)
		.then( ( [skeletal, palette] ) => {
			if ( disposed ) return;
			pipeline = skeletal;
			palettePipeline = palette;
		} )
		.catch( error => {
			if ( !disposed ) failure = String( error );
		} );

	/*
	================
	computePipeline
	================
	*/
	function computePipeline( label: string, code: string ): Promise<GPUComputePipeline> {
		return device.createComputePipelineAsync( {
			label,
			layout: "auto",
			compute: { module: device.createShaderModule( { label, code } ), entryPoint: "main" }
		} );
	}

	/*
	================
	clipPlanFor

	The clip plan of clips: its index and eligibility, which is all a
	per-frame caller reads. A light plan (its bytes uploaded, then given
	up) answers as it stands: rebuilding the packed bytes here made every
	frame of a model the static budget had refused - never admitted,
	never marked unsupported - repack its whole clip set (the fight heap
	window's largest churn). Only an admission uploading a set that is
	not resident needs the bytes (clipPlanBytes).
	================
	*/
	function clipPlanFor( clips: readonly CharacterClip[] ): GpuClipPlan | null {
		const plan = clipPlans.get( clips );
		if ( plan !== undefined ) return plan;
		return buildClipPlan( clips );
	}

	/*
	================
	clipPlanBytes

	The clip plan of clips with its packed bytes: a light plan rebuilds
	when a caller needs the bytes again - an admission after retirement,
	once per admission, never per frame.
	================
	*/
	function clipPlanBytes( clips: readonly CharacterClip[] ): GpuClipPlan | null {
		const plan = clipPlans.get( clips );
		if ( plan && plan.data !== NO_PLAN_DATA ) return plan;
		if ( plan === null ) return null;
		// Retirement removes the GPU buffer. The most recent catalog's
		// packed data is still held for extensions. Reuse an exact match.
		const latest = clips[0] && latestClipPlans.get( clips[0] );
		if ( latest?.clips === clips && latest.plan.data !== NO_PLAN_DATA ) return latest.plan;
		return buildClipPlan( clips );
	}

	/*
	================
	buildClipPlan

	Packs clips (extending the body's latest plan when it can) and
	caches the result, full bytes and all.
	================
	*/
	function buildClipPlan( clips: readonly CharacterClip[] ): GpuClipPlan | null {
		const first = clips[0];
		const plan = createGpuClipPlan( clips, first ? latestClipPlans.get( first ) : undefined );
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
		if ( plan && plan.data !== NO_PLAN_DATA ) return plan;
		if ( plan === null ) return null;
		plan = createGpuSkeletonPlan( model, clipNodes );
		skeletonPlans.set( model, plan );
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
	function retireModel( model: Model ) {
		samples.forget( model );
		retire( model.buffer );
		staticBytes -= model.bytes;
		models.delete( model.source );
		if ( --model.clips.refs ) return;
		retire( model.clips.buffer );
		staticBytes -= model.clips.bytes;
		clipSets.delete( model.clips.clips );
	}

	/*
	================
	dropUnboundClips

	Forgets a clip set no model came to bind (admit's skeleton write threw).
	================
	*/
	function dropUnboundClips( clips: ClipSet ) {
		if ( clips.refs ) return;
		clips.buffer.destroy();
		staticBytes -= clips.bytes;
		clipSets.delete( clips.clips );
	}

	/*
	================
	residentClips

	The clip set of model, uploading it when no admitted model holds it.
	================
	*/
	function residentClips( model: CharacterModel, plan: GpuClipPlan ): ClipSet {
		const shared = clipSets.get( model.clips );
		if ( shared ) return shared;
		const clips: ClipSet = {
			clips: model.clips,
			buffer: staticBuffer( "animation-clips", plan.data ),
			bytes: plan.data.byteLength,
			refs: 0,
			plan
		};
		clipSets.set( model.clips, clips );
		staticBytes += clips.bytes;
		// The bytes live in the GPU buffer now; the CPU copies in this set
		// and the plan cache keep only the metadata. The latest-plan
		// source keeps its bytes for the next catalog extension.
		const light = lightClipPlan( plan );
		clips.plan = light;
		clipPlans.set( model.clips, light );
		return clips;
	}

	/*
	================
	admit

	The resident inputs of model, admitting its skeleton and, when no other
	model holds it, its clip set. Null when the GPU must not run the model
	or the static budget is full. A budget refusal is not a verdict on the
	model: residents retire as their crowds leave, so a model declined
	while the tables are full is admitted by a later ask. Only a model the
	GPU cannot run at all is remembered in unsupported.
	================
	*/
	function admit( model: CharacterModel ): Model | null {
		const admitted = models.get( model );
		if ( admitted ) return admitted;
		// A resident set is only read (its light plan); a new one is
		// uploaded, so only that path may rebuild packed bytes.
		const shared = clipSets.has( model.clips );
		const clipPlan = shared ? clipPlanFor( model.clips ) : clipPlanBytes( model.clips );
		const skeletonPlan = clipPlan ? skeletonPlanFor( model, clipPlan.nodes ) : null;
		if ( !clipPlan || !skeletonPlan || !skeletonPlan.configurations.size ) {
			unsupported.add( model );
			return null;
		}
		const bytes = skeletonPlan.data.byteLength + (shared ? 0 : clipPlan.data.byteLength);
		if ( staticBytes + bytes > STATIC_BYTES ) return null;
		const clips = residentClips( model, clipPlan );
		let buffer: GPUBuffer;
		try {
			buffer = staticBuffer( "animation-skeleton", skeletonPlan.data );
		} catch ( error ) {
			dropUnboundClips( clips );
			throw error;
		}
		const configuration = skeletonPlan.configurations.values().next().value!;
		const entry: Model = {
			source: model,
			buffer,
			bytes: skeletonPlan.data.byteLength,
			refs: 0,
			clips,
			configurations: skeletonPlan.configurations,
			nodes: configuration[CONFIGURATION_NODES]!,
			configuration
		};
		clips.refs++;
		models.set( model, entry );
		staticBytes += entry.bytes;
		// The skeleton bytes are in the model's buffer; keep the cached
		// plan's configurations only.
		skeletonPlans.set( model, lightSkeletonPlan( skeletonPlan ) );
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
		clockedStreams.delete( row );
		// A pass encoded earlier this frame may still bind the row.
		inputs.free( row.input );
		retire( row.configuration );
		streamBytes -= row.data.byteLength + CONFIGURATION_BYTES;
		streams.delete( source );
		releaseHeld( samples, row.held );
		if ( !--row.model.refs ) retireModel( row.model );
	}

	/*
	================
	eligibleClipPlan

	The clip plan of model when every layer of samples is GPU-eligible;
	null leaves them to the CPU, marking a model whose clip set the GPU
	cannot run. Eligibility belongs to the clip set, so it is checked
	before anything is admitted.
	================
	*/
	function eligibleClipPlan( model: CharacterModel, samples: readonly (Sample | null)[] ): GpuClipPlan | null {
		const clipPlan = models.get( model )?.clips.plan ?? clipPlanFor( model.clips );
		if ( !clipPlan ) {
			unsupported.add( model );
			return null;
		}
		const refused = samples.some( s =>
			s !== null && s.layers.some( layer => !clipPlan.eligible.has( layer.clip ) )
		);
		return refused ? null : clipPlan;
	}

	/*
	================
	rebindExtension

	A stream whose body admitted a native clip (a catalog extension of its
	model) releases its compute inputs; any other model change is a broken
	stream identity. Packing may move skeleton offsets, so only compute
	inputs rebind; the geometry-owned output and all mesh buffers stay live.
	================
	*/
	function rebindExtension(
		source: Float32Array,
		output: GPUBuffer,
		model: CharacterModel,
		primitive: CharacterPrimitive
	) {
		const previous = streams.get( source );
		if ( !previous || previous.model.source === model ) return;
		if (
			previous.primitive !== primitive || previous.output !== output ||
			!isCharacterAnimationExtension( previous.model.source, model )
		) throw Error( "GPU animation stream identity changed" );
		release( source );
	}

	/*
	================
	openStream

	A new stream for request; null when the stream or bone budget is full.
	================
	*/
	function openStream( request: StreamRequest ): Stream | null {
		const { source, output, admitted, primitive, config, capacity } = request;
		const data = new Float32Array( capacity * ROW_WORDS );
		if ( streamBytes + data.byteLength + CONFIGURATION_BYTES > STREAM_BYTES ) return null;
		let input: BufferSlice | undefined, configuration: GPUBuffer | undefined;
		try {
			input = inputs.allocate( data.byteLength );
			configuration = device.createBuffer( {
				label: "animation-configuration",
				size: CONFIGURATION_BYTES,
				usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
			} );
			device.queue.writeBuffer( configuration, 0, config.buffer, config.byteOffset, config.byteLength );
		} catch ( error ) {
			if ( input ) inputs.free( input );
			configuration?.destroy();
			if ( !admitted.refs ) retireModel( admitted );
			throw error;
		}
		const row: Stream = {
			model: admitted,
			primitive,
			output,
			input,
			data,
			configuration,
			binding: null,
			arena: 0,
			count: 0,
			held: [],
			spare: []
		};
		streams.set( source, row );
		admitted.refs++;
		streamBytes += data.byteLength + CONFIGURATION_BYTES;
		return row;
	}

	/*
	================
	bindStream

	row's palette bind group, made again when the bone arena's buffer
	changed: the palette pass reads every sample's bones from it.
	================
	*/
	function bindStream( row: Stream ): GPUBindGroup {
		if ( row.binding && row.arena === samples.generation() ) return row.binding;
		row.arena = samples.generation();
		row.binding = device.createBindGroup( {
			layout: palettePipeline!.getBindGroupLayout( 0 ),
			entries: [
				{ binding: PALETTE_BINDING.skeleton, resource: { buffer: row.model.buffer } },
				{ binding: PALETTE_BINDING.rows, resource: row.input.binding },
				{ binding: PALETTE_BINDING.palettes, resource: { buffer: row.output } },
				{ binding: PALETTE_BINDING.configuration, resource: { buffer: row.configuration } },
				{ binding: PALETTE_BINDING.bones, resource: { buffer: samples.bones() } }
			]
		} );
		return row.binding;
	}

	/*
	================
	holdSamples

	Holds the skeletal sample of each GPU slot of request (its owner on
	row's model) and lets go of those the row held before; false, holding
	nothing new, when the bone arena is full.
	================
	*/
	function holdSamples( row: Stream, request: AnimationRequest ): boolean {
		const next = row.spare;
		next.length = 0;
		let full = false;
		for ( let i = 0; i < request.samples.length; i++ ) {
			const skeleton = request.samples[i] ? samples.acquire( request.owners[i]!, row.model ) : null;
			full ||= !!request.samples[i] && !skeleton;
			next.push( skeleton );
		}
		if ( full ) {
			releaseHeld( samples, next );
			return false;
		}
		releaseHeld( samples, row.held );
		row.spare = row.held;
		row.held = next;
		return true;
	}

	/*
	================
	writeRows

	row's palette rows, one a GPU slot (bone base, slot, volume, female),
	queuing each slot's sample at its pose revision: a sample another
	stream already queued or evaluated at that revision is not run again.
	================
	*/
	function writeRows( row: Stream, request: AnimationRequest, index: ReadonlyMap<CharacterClip, number> ) {
		let count = 0;
		for ( let i = 0; i < request.samples.length; i++ ) {
			const sample = request.samples[i], skeleton = row.held[i];
			if ( !sample || !skeleton ) continue;
			samples.queue( skeleton, sample, request.versions[i]!, index );
			const at = count++ * ROW_WORDS;
			row.data[at + ROW_BASE] = skeleton.range.base;
			row.data[at + ROW_SLOT] = i;
			row.data[at + ROW_VOLUME] = sample.volume;
			row.data[at + ROW_FEMALE] = sample.female ? 1 : 0;
		}
		row.count = count;
	}

	/*
	================
	holdsClock

	Whether row holds a sample the skeleton pass evaluates every frame.
	================
	*/
	function holdsClock( row: Stream ): boolean {
		for (
			let skeletonIndex2 = 0, skeletonList2 = row.held;
			skeletonIndex2 < skeletonList2.length;
			skeletonIndex2++
		) {
			const skeleton = skeletonList2[skeletonIndex2]!;
			if ( skeleton && samples.held( skeleton ) ) return true;
		}
		return false;
	}

	/*
	================
	dispatchStream
	================
	*/
	function dispatchStream( pass: GPUComputePassEncoder, row: Stream ) {
		pass.setBindGroup( 0, bindStream( row ) );
		pass.dispatchWorkgroups( row.count );
		dispatches++;
		poses += row.count;
	}

	/*
	================
	streamCapacity

	The palette slots source holds for primitive. A row keeps its output
	(checked on every prepare), so the output's size is read for a new row
	only: reading it crosses into the browser. Either way an overflow is
	refused before anything is admitted.
	================
	*/
	function streamCapacity(
		source: Float32Array,
		output: GPUBuffer,
		primitive: CharacterPrimitive,
		samples: readonly (Sample | null)[]
	): number {
		const capacity = source.length / (primitive.joints.length * MATRIX_FLOATS);
		if (
			!Number.isInteger( capacity ) || samples.length > capacity ||
			!streams.has( source ) && source.byteLength > output.size
		) throw Error( "GPU animation palette capacity exceeded" );
		return capacity;
	}

	return {
		ready,
		/*
		================
		prepare

		Queues request's skin palette into output, and each of its skeletal
		samples once a revision; false leaves the stream to the CPU path.
		================
		*/
		prepare( request: AnimationRequest, output: GPUBuffer ): boolean {
			if ( disposed ) throw Error( "Disposed GPU animation owner" );
			const { source, model, primitive } = request;
			const sampled = request.samples;
			if ( !pipeline || !palettePipeline ) return decline( request, failure ? "pipeline failed" : GPU_STARTING );
			if ( unsupported.has( model ) ) return decline( request, "unsupported model" );
			if ( !sampled.some( s => s !== null ) ) return decline( request, "no samples" );
			if ( !primitive.joints.length ) return decline( request, "no joints" );
			const capacity = streamCapacity( source, output, primitive, sampled );
			if ( sampled.some( s => s !== null && !validSample( s ) ) ) return decline( request, "invalid sample" );
			if ( !model.primitives.includes( primitive ) ) throw Error( "Unknown GPU palette binding" );
			const fresh = !streams.has( source );
			if ( fresh && streamBytes + capacity * ROW_WORDS * WORD_BYTES + CONFIGURATION_BYTES > STREAM_BYTES ) {
				return decline( request, GPU_FULL.inputs );
			}
			const clipPlan = eligibleClipPlan( model, sampled );
			if ( !clipPlan ) {
				return decline( request, unsupported.has( model ) ? "clip plan unavailable" : "layer clip ineligible" );
			}
			rebindExtension( source, output, model, primitive );
			const admitted = admit( model );
			if ( !admitted ) return decline( request, unsupported.has( model ) ? "rig unsupported" : GPU_FULL.tables );
			const config = admitted.configurations.get( primitive );
			if ( !config ) throw Error( "Unknown GPU palette binding" );
			const row = streams.get( source ) ??
				openStream( { source, output, admitted, primitive, config, capacity } );
			if ( !row ) return decline( request, GPU_FULL.bones );
			if ( row.model !== admitted || row.primitive !== primitive || row.output !== output ) {
				throw Error( "GPU animation stream identity changed" );
			}
			if ( !holdSamples( row, request ) ) return decline( request, GPU_FULL.samples );
			writeRows( row, request, clipPlan.index );
			inputs.write( row.input, row.data, row.count * ROW_WORDS * WORD_BYTES );
			pending.add( row );
			if ( holdsClock( row ) ) clockedStreams.add( row );
			else clockedStreams.delete( row );
			return true;
		},
		/*
		================
		skeleton

		The bones of owner's skeletal sample (SkeletonTransforms), or null when
		the GPU never evaluated it. Read it again every frame: a catalog
		extension or a grown arena names other bytes.
		================
		*/
		skeleton: ( owner: object ): SkeletonTransforms | null => samples.view( owner ),
		/*
		================
		park
		================
		*/
		park( source: Float32Array ) {
			const row = streams.get( source );
			if ( !row ) return;
			// A retained draw still owns the output and configuration.
			// Its old poses must leave both the palette and sample queues.
			pending.delete( row );
			clockedStreams.delete( row );
			releaseHeld( samples, row.held );
		},
		/*
		================
		cancel
		================
		*/
		cancel( source: Float32Array ) {
			const row = streams.get( source );
			if ( !row ) return;
			pending.delete( row );
			clockedStreams.delete( row );
		},
		/*
		================
		clock

		The frame's render clock (skeletal-samples.ts clock), before any
		prepare: the clocked layers read it.
		================
		*/
		clock: ( seconds: number ) => samples.clock( seconds ),
		/*
		================
		encode

		Carries a grown arena across, then one write carries every queued
		sample's and pending stream's rows before the pass: the skeleton
		dispatches (one a model, a workgroup a sample) precede the palette
		dispatches (one a stream, a workgroup a slot), which read their bones.
		A stream prepared again after an earlier encode this frame is pending
		again; its rows go up in the next encode's write.
		================
		*/
		encode( encoder: GPUCommandEncoder, timing?: GpuTimingFrame ) {
			if ( disposed ) throw Error( "Disposed GPU animation owner" );
			samples.stage( encoder );
			if ( !pending.size && !clockedStreams.size && !samples.queued() ) return;
			inputUploads += inputs.flush();
			const pass = encoder.beginComputePass( {
				label: "skeletal-animation",
				timestampWrites: timing?.pass( "skeletal-animation" )
			} );
			if ( samples.queued() ) {
				pass.setPipeline( pipeline! );
				dispatches += samples.dispatch( pass );
			}
			if ( pending.size || clockedStreams.size ) pass.setPipeline( palettePipeline! );
			for ( const row of clockedStreams ) dispatchStream( pass, row );
			for ( const row of pending ) {
				if ( !clockedStreams.has( row ) ) dispatchStream( pass, row );
			}
			pass.end();
			pending.clear();
		},
		release,
		stats: () => {
			const skeletal = samples.stats();
			return {
				enabled: !disposed,
				ready: !!pipeline && !!palettePipeline,
				failure,
				models: models.size,
				clipSets: clipSets.size,
				streams: streams.size,
				skeletons: skeletal.skeletons,
				// CPU bytes held in live clip sets' plan data: zero since
				// the sets keep metadata only (their buffers hold the
				// bytes); a regression here is retained plan bulk.
				clipPlanBytes: [ ...clipSets.values() ].reduce( ( sum, set ) => sum + set.plan.data.byteLength, 0 ),
				staticBytes,
				streamBytes,
				boneBytes: skeletal.boneBytes,
				dispatches,
				inputUploads,
				poses,
				evaluations: skeletal.evaluated
			};
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			if ( disposed ) return;
			disposed = true;
			for ( const source of streams.keys() ) release( source );
			for ( const row of [ ...models.values() ] ) retireModel( row );
			samples.dispose();
			inputs.dispose();
			models.clear();
			clipSets.clear();
			pending.clear();
			clockedStreams.clear();
			staticBytes = streamBytes = 0;
			pipeline = palettePipeline = undefined;
		}
	};
}
