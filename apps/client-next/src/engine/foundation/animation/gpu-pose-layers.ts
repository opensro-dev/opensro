/*
===========================================================================

gpu-pose-layers.ts - which of a pose's layers the GPU skeleton pass takes

The GPU skeleton pass (runtime/renderer/device/animation.ts) samples at
most MAX_GPU_LAYERS clips and mixes them as the CPU mixer would
(animation-pose.ts sampleLayers). This module decides whether a pose's
resolved layers fit that pass and, when they do, describes them as the
pass's CharacterGpuSample; animation-pose.ts owns the layers themselves.

===========================================================================
*/
import type { CharacterClip, CharacterGpuLayer, CharacterGpuSample, LayerClock } from "@/engine/contracts/character";

// The layers the GPU skeleton pass mixes (CharacterGpuSample). The mixer
// has no cap of its own: actor-motion.ts stacks a base crossfade (two
// timed), the current action, its wait and every outgoing action still
// fading (action-schedule.ts actionLayers), a hit reaction and an idle
// fidget, so a skill chain under a hit passed four and stopped a
// development renderer. Eight holds all of those at once; each slot is one
// vec4 of a sample record, and the pass loops only over the live ones.
// Past it the faintest are left out of the sample (gpuPoseSample).
export const MAX_GPU_LAYERS = 8;
// The body volume index that scales no bone (body-shape.ts).
export const DEFAULT_BODY_VOLUME = 2;
// A LayerClock's end when its time has none: finite, as every published
// value is (a crowd capture refuses Infinity).
export const NO_CLOCK_END = 1.7976931348623157e308; // Number.MAX_VALUE
// Why the pass declines every stream until its pipelines are compiled: the
// first characters of a page are posed on the CPU meanwhile, which is no fault.
export const GPU_STARTING = "pipeline starting";
// Why the pass declines a stream while its tables are full (animation.ts):
// the resident clip sets, the stream inputs, the bone arena, the samples.
export const GPU_FULL = {
	tables: "static budget",
	inputs: "stream budget",
	bones: "stream unavailable",
	samples: "sample pool full"
} as const;

/*
================
gpuTablesFull

Whether reason only says the pass is full right now. A crowd in enough
different outfits fills it on any build, and the CPU poses the rest until
room frees; every other reason names a model or pose the pass cannot run.
================
*/
export function gpuTablesFull( reason: string ): boolean {
	return Object.values<string>( GPU_FULL ).includes( reason );
}

/*
================
PoseLayer

One resolved layer of a pose: its clip, local time, weight and lane,
whether it loops, and the line its time and weight follow when the
producer gave one (LayerClock).
================
*/
export type PoseLayer = {
	clip: CharacterClip | undefined;
	time: number;
	weight: number;
	lane: "event" | "timed";
	loop: boolean;
	clock: LayerClock | undefined;
};

/*
================
sampled

Whether the GPU pass takes layer: it has a clip, and a weight or a clock
that ramps one in. A clocked layer that has faded to zero (or is still
falling) never contributes again: counted, a chase's spent run, stop and
attack crossfades passed MAX_GPU_LAYERS and the pose was refused.
================
*/
export function sampled( layer: PoseLayer ): layer is PoseLayer & { clip: CharacterClip; } {
	if ( !layer.clip ) return false;
	return layer.weight !== 0 || (layer.clock !== undefined && layer.clock.weightRate > 0);
}

/*
================
gpuPoseRefusal

Why the GPU sampler cannot take these layers (null when it can): it
samples at most MAX_GPU_LAYERS clips, none of them a clip clipRefusals
names (with the clip's cause). Body volume and a bone rotator ride the
sample (CharacterGpuSample).

A pose that samples nothing is no refusal when its model rests in its bind
pose (rests): a guild flag's one-joint skin has no clip at all (#5658), and
a siege engine authors no stand, so the native client starts nothing when it
stops (8E7150). The bind pose is what a pose without a sample draws.
Refused as "no clip", it threw in a development build.
================
*/
export function gpuPoseRefusal(
	layers: readonly PoseLayer[],
	clipRefusals: ReadonlyMap<CharacterClip, string>,
	rests: boolean
): string | null {
	// The mixer skips a layer without a clip or weight (sampleLayers):
	// only the layers that contribute count, and a clocked layer, whose
	// weight the GPU ramps without a new sample.
	// Past MAX_GPU_LAYERS the faintest are left out (gpuPoseSample), not
	// the pose: a chase that reverses run and stand every frame stacks a
	// fade per reversal, and a refused pose drew its bind pose (T-pose).
	let live = 0;
	for ( const layer of layers ) {
		if ( !sampled( layer ) ) continue;
		live++;
		const clipRefusal = clipRefusals.get( layer.clip );
		if ( clipRefusal ) return "clip not on gpu: " + clipRefusal;
	}
	return live || rests ? null : "no clip";
}

/*
================
GpuSampleRequest

A pose's reusable sample (CharacterGpuSample): MAX_GPU_LAYERS layer records
it rewrites, and the list of the live ones.
================
*/
export type GpuSampleRequest = {
	layers: CharacterGpuLayer[];
	// weightFloor's live weights, reused across samples.
	readonly ranked: number[];
	volume: number;
	female: boolean;
	rotatedNode: number;
	readonly rotation: Float32Array;
	readonly slots: {
		clip: CharacterClip;
		time: number;
		weight: number;
		event: boolean;
		loop: boolean;
		clock: LayerClock | undefined;
	}[];
};

/*
================
createGpuSampleRequest
================
*/
export function createGpuSampleRequest( clip: CharacterClip ): GpuSampleRequest {
	const slots = Array.from(
		{ length: MAX_GPU_LAYERS },
		() => ({ clip, time: 0, weight: 0, event: false, loop: false, clock: undefined })
	);
	return {
		layers: [],
		ranked: [],
		slots,
		volume: DEFAULT_BODY_VOLUME,
		female: false,
		rotatedNode: -1,
		rotation: new Float32Array( 4 )
	};
}

/*
================
gpuPoseSample

The layers gpuPoseRefusal accepted, written into request: the live ones,
event layers before timed ones (sampleLayers commits the event lane
first), each lane in its own order.
================
*/
export function gpuPoseSample( layers: readonly PoseLayer[], request: GpuSampleRequest ): CharacterGpuSample {
	request.layers.length = 0;
	const floor = weightFloor( layers, request.ranked );
	writeLane( layers, "event", request, floor );
	writeLane( layers, "timed", request, floor );
	if ( !request.layers.length ) throw Error( "No GPU pose layer" );
	return request;
}

/*
================
weightFloor

The weight a live layer needs to be among the MAX_GPU_LAYERS heaviest
(no floor when every live layer fits). The faintest of a pile of fades
change the mix least; writeLane's room check settles a tie.
================
*/
function weightFloor( layers: readonly PoseLayer[], ranked: number[] ): number {
	ranked.length = 0;
	for ( const layer of layers ) if ( sampled( layer ) ) ranked.push( layer.weight );
	if ( ranked.length <= MAX_GPU_LAYERS ) return -Infinity;
	ranked.sort( ( a, b ) => b - a );
	return ranked[MAX_GPU_LAYERS - 1]!;
}

/*
================
writeLane

Appends lane's live layers at or above floor to request's list, in
their order, while it has room.
================
*/
function writeLane( layers: readonly PoseLayer[], lane: PoseLayer["lane"], request: GpuSampleRequest, floor: number ) {
	for ( const layer of layers ) {
		if ( layer.lane !== lane || !sampled( layer ) || layer.weight < floor ) continue;
		if ( request.layers.length === MAX_GPU_LAYERS ) return;
		const slot = request.slots[request.layers.length]!;
		slot.clip = layer.clip;
		slot.time = layer.time;
		slot.weight = layer.weight;
		slot.event = lane === "event";
		slot.loop = layer.loop;
		slot.clock = layer.clock;
		request.layers.push( slot );
	}
}
