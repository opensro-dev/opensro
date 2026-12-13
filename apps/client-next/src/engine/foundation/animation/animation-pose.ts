/*
===========================================================================

animation-pose.ts - a retained character pose: its inputs and when they
become a CPU skeleton

Owns a pose's evaluation inputs (resolved layers, body volume, bone
rotator), their revision, the GPU skeleton pass's view of them, and when
the CPU skeleton is built from them. Layer lifetimes belong to the
presentation producers; this consumer evaluates every live fade without
truncating sparse bone tracks.

A pending pose builds only the nodes its consumers read: a socket settles
its node's ancestor chain, a palette asked for some entries (a cloth step)
the chains of their joints, and a whole palette the rest. Every node gets
the operations of one whole materialization, so every consumer sees its
bytes. The work itself has its own owners:

	pose-clips.ts     the clip catalogue and missing clip names
	pose-channels.ts  one channel's value at a clip time
	pose-local.ts     every node's local TRS
	pose-mixer.ts     native layer mixing into that TRS
	pose-skeleton.ts  hierarchy settlement into global matrices
	pose-palette.ts   skin palettes (body volume, inverse binds)
	pose-sockets.ts   the socket table and compound sockets

===========================================================================
*/
import type {
	CharacterClip,
	CharacterGpuSample,
	CharacterLayer,
	CharacterModel,
	CharacterPrimitive,
	LayerClock
} from "@/engine/contracts/character";
import type { ClipNodeChannelCache } from "./animation-timelines";
import {
	createGpuSampleRequest,
	DEFAULT_BODY_VOLUME,
	gpuPoseRefusal,
	sampled,
	gpuPoseSample,
	type PoseLayer
} from "./gpu-pose-layers";
import { createPoseClips } from "./pose-clips";
import { createChannelSampler, type ChannelClocks } from "./pose-channels";
import { createLocalPose } from "./pose-local";
import { createLayerMixer } from "./pose-mixer";
import { createBoneRotator, createPoseSkeleton } from "./pose-skeleton";
import { createPosePalette, type MatrixAt } from "./pose-palette";
import { createPoseSockets } from "./pose-sockets";

// The clip a layer plays when the model lacks the one it asks for: every
// character model's idle loop.
const MISSING_CLIP_FALLBACK = "stand";
// An effect's age is a difference of clocks in seconds. A loop boundary
// can land a few ulps before birth. Only forgive sub-nanosecond noise.
const BIRTH_ROUNDOFF_SECONDS = 1e-9;
// The name a refused layer request's error carries (invalidAnimationLayer).
const INVALID_LAYER_ERROR = "InvalidAnimationLayer";

// Floats in a rotation quaternion (the rotator's x y z w).
const QUATERNION_FLOATS = 4;
// How far, in seconds of clip time or units of weight, a later frame's
// clocked layer may lie off the line its pose holds and still be on it:
// a producer recomputes its line every frame, so the two differ by f64
// rounding (1e-12), never by a frame (1e-3).
const CLOCK_EPSILON = 1e-6;
// Why a CPU skeleton evaluation began, by the consumer that asked first:
// evaluate without deferral (or with a GPU refusal), a whole palette, a
// palette's entries (cloth), or a socket (held items, effects, mounts).
export const POSE_CPU_REASONS = [ "evaluate", "palette", "entries", "socket" ] as const;
const REASON_EVALUATE = 0;
const REASON_PALETTE = 1;
const REASON_ENTRIES = 2;
const REASON_SOCKET = 3;
export type PoseCpuReason = typeof POSE_CPU_REASONS[number];
// The missing clip limit and the GPU pass's layer limit, re-exported for
// their readers.
export { MAX_GPU_LAYERS } from "./gpu-pose-layers";
export { MAX_MISSING_CLIPS } from "./pose-clips";

/*
================
PoseDeferral

When evaluate builds the CPU skeleton of the inputs it takes: false, at
once; true, at once unless the GPU can sample them (gpuSample), then when
a consumer asks; "consumer", only when a consumer asks (palette, socket),
each building the nodes it reads. An effect whose particles and ribbons
are drawn from its particle graph has no consumer, and its skeleton, a
node an element, was the largest pose cost of a crowd's glows and buffs
(#4692).
================
*/
export type PoseDeferral = boolean | "consumer";

/*
================
CharacterPoseInputs

Everything a pose's skeleton and palettes are a function of: its resolved
layers (clip, wrapped time, weight, lane), its body volume and its bone
rotator. An evaluator of the same model given these (restore) builds the
same skeleton, bit for bit, as the one they were read from (inputs).
================
*/
export type CharacterPoseInputs = {
	readonly layers: PoseLayer[];
	volume: number;
	female: boolean;
	// The rotator's node, or -1, and its rotation (x y z w).
	rotated: number;
	readonly rotation: Float32Array;
};

/*
================
createCharacterPoseInputs
================
*/
export function createCharacterPoseInputs(): CharacterPoseInputs {
	return {
		layers: [],
		volume: DEFAULT_BODY_VOLUME,
		female: false,
		rotated: -1,
		rotation: new Float32Array( QUATERNION_FLOATS )
	};
}

/*
================
LayerRequest

One requested layer before resolution: a layer of the request, or the
single clip evaluate names (full weight, timed lane).
================
*/
type LayerRequest = {
	clip: string;
	time: number;
	weight: number;
	lane: PoseLayer["lane"];
	loop: boolean;
	clock: LayerClock | undefined;
};

/*
================
createLayerRequest
================
*/
function createLayerRequest(): LayerRequest {
	return { clip: "", time: 0, weight: 1, lane: "timed", loop: true, clock: undefined };
}

/*
================
invalidAnimationLayer / isInvalidAnimationLayer

A layer request outside the pose's contract (a missing layer, a time or
weight out of range, an unknown lane). It is thrown before anything is
published, so the retained pose stays whole; the caller decides what one
bad actor costs (character-poses.ts evaluateGuarded). Told apart by its
name, not its text.
================
*/
export function invalidAnimationLayer(): Error {
	const error = new Error( "Invalid animation layer" );
	error.name = INVALID_LAYER_ERROR;
	return error;
}
export function isInvalidAnimationLayer( error: unknown ): boolean {
	return error instanceof Error && error.name === INVALID_LAYER_ERROR;
}

/*
================
readLayerRequest

The i-th layer evaluate asked for, into into; throws on an invalid one.
Every pose evaluates every frame, so nothing here allocates.
================
*/
function readLayerRequest(
	into: LayerRequest,
	layers: readonly CharacterLayer[] | undefined,
	i: number,
	single: LayerRequest
) {
	const source = layers?.[i];
	if ( layers && !source ) throw invalidAnimationLayer();
	const from = source ?? single;
	into.clip = from.clip;
	into.time = from.time < 0 && from.time >= -BIRTH_ROUNDOFF_SECONDS ? 0 : from.time;
	into.weight = from.weight;
	into.lane = from.lane;
	into.loop = from.loop;
	into.clock = from.clock;
	if (
		!Number.isFinite( into.time ) || into.time < 0 || !Number.isFinite( into.weight ) ||
		into.weight < 0 || into.weight > 1 || (into.lane !== "event" && into.lane !== "timed")
	) throw invalidAnimationLayer();
}

/*
================
clipTime

A layer's time within clip: wrapped when it loops, held at the end when it
does not; zero for a missing or empty clip.
================
*/
function clipTime( clip: CharacterClip | undefined, time: number, loop: boolean ): number {
	if ( !clip?.duration ) return 0;
	return loop ? time % clip.duration : Math.min( time, clip.duration );
}

/*
================
sameLayer

Whether b is the layer a already holds, for the pose revision: the same
clip at the same effective time, with the same weight and lane. The
times compared are clipTime's output, which has already folded loop in
(wrapped or clamped), so loop itself is not compared: at an equal
effective time the sampled pose is identical however the flag is set,
and wherever loop would change the pose it changes the effective time
first. The frozen evaluator (tests/fixtures, #5917) defines this flag
exactly so. Lines are stricter: sameLine keeps its loop term, because
a clocked line's future reads do depend on how its time wraps.
================
*/
function sameLayer( a: PoseLayer | undefined, b: PoseLayer ): boolean {
	return !!a && a.clip === b.clip && a.time === b.time && a.weight === b.weight && a.lane === b.lane &&
		sameLine( a, b );
}

/*
================
sameLine

Whether b runs on the line a holds (LayerClock): the same clip, lane,
loop, rates and end, and b's clock read back to a's frame gives a's
time and weight. Two unclocked layers are on one line only when equal
(sameLayer compares them); a clock and none never are.
================
*/
function sameLine( a: PoseLayer, b: PoseLayer ): boolean {
	const from = a.clock, to = b.clock;
	if ( !from || !to ) return from === to;
	if ( from === to ) return true;
	if (
		a.clip !== b.clip || a.lane !== b.lane || a.loop !== b.loop || from.rate !== to.rate ||
		from.weightRate !== to.weightRate || from.end !== to.end
	) return false;
	const span = to.at - from.at;
	return Math.abs( from.time + from.rate * span - to.time ) <= CLOCK_EPSILON &&
		Math.abs( from.weight + from.weightRate * span - to.weight ) <= CLOCK_EPSILON;
}

/*
================
drifted

Whether layer i of the request left the line the resolved layer holds:
for unclocked layers, any change does.
================
*/
function drifted( resolved: PoseLayer | undefined, candidate: PoseLayer ): boolean {
	if ( !resolved ) return true;
	if ( !resolved.clock ) return !sameLayer( resolved, candidate );
	return resolved.clip !== candidate.clip || !sameLine( resolved, candidate );
}

/*
================
copyLayer

Copies layer into the slot at i of into, reusing its object.
================
*/
function copyLayer( into: PoseLayer[], i: number, layer: PoseLayer ) {
	const slot = into[i];
	if ( !slot ) {
		into[i] = { ...layer };
		return;
	}
	slot.clip = layer.clip;
	slot.time = layer.time;
	slot.weight = layer.weight;
	slot.lane = layer.lane;
	slot.loop = layer.loop;
	slot.clock = layer.clock;
}

/*
================
createCharacterPose

nodeChannels is the shared per-clip channel index (clipNodeChannels); the
character renderer passes its plan caches' one. Without it the pose keeps
its own, built only for a clip it samples in part.
================
*/
export function createCharacterPose( model: CharacterModel, nodeChannels: ClipNodeChannelCache = new WeakMap() ) {
	const rotator = createBoneRotator();
	const local = createLocalPose( model );
	const skeleton = createPoseSkeleton( model, local, rotator );
	const clips = createPoseClips( skeleton.markAnimated );
	const sampler = createChannelSampler( model );
	const mixer = createLayerMixer( { model, local, sampler, nodeChannels } );
	const palette = createPosePalette( model, skeleton.globals );
	const sockets = createPoseSockets( model );
	for ( let clipIndex = 0, clipList = model.clips; clipIndex < clipList.length; clipIndex++ ) {
		const clip = clipList[clipIndex]!;
		clips.register( clip );
	}
	const sampleRequest = createGpuSampleRequest( model.clips[0]! );
	let volume = DEFAULT_BODY_VOLUME, female = false;
	let resolved: PoseLayer[] = [], pendingLayers: PoseLayer[] = [], hasPose = false;
	let hasSample = false;
	let poseVersion = 0, cpuPending = false, cpuEvaluations = 0;
	const cpuReasons = new Uint32Array( POSE_CPU_REASONS.length );
	// A direct evaluation's clip clocks, prepared once by begin for all its
	// node groups; undefined for a blended one or a direct one with no clip.
	let directClocks: ChannelClocks | undefined;
	// Reused per evaluate: the single clip's request, one layer's request
	// and its resolution before it is copied into pendingLayers.
	const single = createLayerRequest(), request = createLayerRequest();
	const candidate: PoseLayer = { clip: undefined, time: 0, weight: 0, lane: "timed", loop: false, clock: undefined };
	// Whether the last resolveLayers left a line its pose holds (drifted),
	// and whether this pose's clocks are evaluated on the GPU (setClock).
	let lineChanged = false, clockLive = false;

	/*
	================
	gpuRefusal / gpuSample

	The GPU skeleton pass's view of this pose (gpu-pose-layers.ts).
	================
	*/
	function gpuRefusal(): string | null {
		return gpuPoseRefusal( resolved, clips.refusals, clips.size() );
	}
	function gpuSample(): CharacterGpuSample | null {
		if ( clips.size() === 0 || gpuRefusal() ) return null;
		sampleRequest.volume = volume;
		sampleRequest.female = female;
		sampleRequest.rotatedNode = rotator.node;
		sampleRequest.rotation.set( rotator.rotation );
		return gpuPoseSample( resolved, sampleRequest );
	}

	/*
	================
	begin

	Starts materializing the pending evaluation for reason (an index of
	POSE_CPU_REASONS). A direct pass (one
	full-weight layer with one channel per node/path) prepares its clock; a
	blended pass clears its commit headroom. Either way each group of nodes
	samples its own channels before it settles.
	================
	*/
	function begin( reason: number ) {
		const layer = resolved[0];
		const direct = resolved.length === 1 && layer!.weight === 1 &&
			(!layer!.clip || clips.isSingleTrack( layer!.clip ));
		skeleton.begin( direct );
		directClocks = direct && layer!.clip ? sampler.clocks( layer!.clip, layer!.time ) : undefined;
		if ( !direct ) mixer.beginBlended();
		cpuEvaluations++;
		cpuReasons[reason]!++;
	}

	/*
	================
	publishSettled

	Publishes a fully settled evaluation.
	================
	*/
	function publishSettled() {
		if ( skeleton.publish() ) palette.invalidate();
		rotator.released = -1;
		cpuPending = false;
	}

	/*
	================
	settleGathered

	Mixes and settles chain[0..count) of the begun evaluation; the rest
	stays pending for a later request. The last node settled publishes the
	evaluation, as materialize does.
	================
	*/
	function settleGathered( count: number ) {
		if ( !skeleton.direct() ) mixer.blendChain( resolved, skeleton.chain, count );
		else if ( directClocks ) mixer.directChain( resolved[0]!, directClocks, skeleton.chain, count );
		skeleton.settleChain( count );
		if ( skeleton.complete() ) publishSettled();
	}

	/*
	================
	materializeNode

	Settles only node n's ancestor chain of the pending evaluation. A socket
	of a GPU-sampled pose needs no more.
	================
	*/
	function materializeNode( n: number ) {
		if ( !cpuPending ) return;
		if ( !skeleton.begun() ) begin( REASON_SOCKET );
		settleGathered( skeleton.gather( n, 0 ) );
	}

	/*
	================
	materializeEntries

	Settles only the ancestor chains of the joints behind palette entries
	entries of a primitive with joints. A cloth step reads no others.
	================
	*/
	function materializeEntries( joints: readonly number[], entries: Int32Array ) {
		if ( !cpuPending ) return;
		if ( !skeleton.begun() ) begin( REASON_ENTRIES );
		let end = 0;
		for ( let i = 0; i < entries.length; i++ ) end = skeleton.gather( joints[entries[i]!]!, end );
		settleGathered( end );
	}

	/*
	================
	materialize

	Settles every node of the pending evaluation not yet settled; reason
	names who asked, should that begin it.
	================
	*/
	function materialize( reason: number ) {
		if ( !cpuPending ) return;
		if ( !skeleton.begun() ) begin( reason );
		if ( !skeleton.direct() ) mixer.blendRemaining( resolved, skeleton.ready );
		else if ( directClocks ) mixer.directRemaining( resolved[0]!, skeleton.ready, directClocks );
		skeleton.settleAll();
		publishSettled();
	}

	/*
	================
	settleBegun

	A begun evaluation settles with the inputs and catalogue it began under,
	as one whole materialization before a change to them did.
	================
	*/
	function settleBegun() {
		if ( skeleton.begun() ) materialize( REASON_EVALUATE );
	}

	/*
	================
	takeLayers

	Publishes pendingLayers as the pose's inputs: a new revision whose CPU
	skeleton is still to build.
	================
	*/
	function takeLayers() {
		const previous = resolved;
		resolved = pendingLayers;
		pendingLayers = previous;
		rotator.changed = false;
		hasPose = true;
		poseVersion++;
		cpuPending = true;
		skeleton.abandon();
	}

	/*
	================
	resolveLayers

	Resolves the requested layers into pendingLayers; true when they differ
	from the resolved ones. Validates the entire request before anything is
	published: a bad later layer must not poison the retained pose.
	================
	*/
	function resolveLayers( count: number, layers: readonly CharacterLayer[] | undefined ) {
		hasSample = false;
		let changed = !hasPose || count !== resolved.length || rotator.changed;
		lineChanged = changed;
		for ( let i = 0; i < count; i++ ) {
			readLayerRequest( request, layers, i, single );
			const named = clips.get( request.clip );
			if ( !named ) clips.noteMissing( request.clip );
			// A clip the model lacks stands in with its idle loop: with no
			// clip the layer sampled nothing, and a pose of such layers drew
			// the bind pose (a T-pose; live 12-06 gpu-pose-refused "no clip").
			const clip = named ?? (request.clip ? clips.get( MISSING_CLIP_FALLBACK ) : undefined);
			const loop = named ? request.loop : true;
			candidate.clip = clip;
			candidate.time = clipTime( clip, request.time, loop );
			candidate.weight = request.weight;
			candidate.lane = request.lane;
			candidate.loop = loop;
			candidate.clock = clockLive ? request.clock : undefined;
			hasSample ||= sampled( candidate );
			if ( !sameLayer( resolved[i], candidate ) ) changed = true;
			if ( drifted( resolved[i], candidate ) ) lineChanged = true;
			copyLayer( pendingLayers, i, candidate );
		}
		return changed;
	}

	/*
	================
	advanceClocked

	Takes pendingLayers' times and weights as the resolved layers' while
	every layer stays on the line it holds: no new revision, so nothing is
	sampled or uploaded again (the GPU reads the line from the render
	clock), but a CPU consumer builds at this frame's values. Each layer
	keeps the clock it was sampled with, so the next frame is compared
	with the line the GPU holds, never one that crept.
	================
	*/
	function advanceClocked() {
		for ( let i = 0; i < resolved.length; i++ ) {
			const into = resolved[i]!, from = pendingLayers[i]!;
			into.time = from.time;
			into.weight = from.weight;
		}
		cpuPending = true;
		skeleton.abandon();
	}

	/*
	================
	setBodyVolume
	================
	*/
	function setBodyVolume( index = DEFAULT_BODY_VOLUME, isFemale = false ) {
		if ( volume === index && female === isFemale ) return;
		volume = index;
		female = isFemale;
		poseVersion++;
		palette.setBody( index, isFemale );
	}

	/*
	================
	releaseRotator

	Drops the bone rotator; its node recomposes once.
	================
	*/
	function releaseRotator() {
		if ( rotator.node < 0 ) return;
		settleBegun();
		rotator.released = rotator.node;
		rotator.node = -1;
		rotator.changed = true;
	}

	/*
	================
	sameRotation
	================
	*/
	function sameRotation( node: number, rotation: readonly number[] ): boolean {
		if ( node !== rotator.node ) return false;
		for ( let i = 0; i < QUATERNION_FLOATS; i++ ) {
			if ( rotator.rotation[i] !== rotation[i] ) return false;
		}
		return true;
	}

	return {
		/*
		================
		takeMissingClips

		The clip names evaluate found missing since the last take, each once per
		evaluator lifetime (MAX_MISSING_CLIPS at most).
		================
		*/
		takeMissingClips: (): string[] => clips.take(),
		/*
		================
		admitClip

		Appends a validated bound clip without retiring active playback or
		palettes. Names are immutable once admitted, matching renderer clip
		admission. Longer quaternion scratch is charged and allocated only when
		playback needs it.
		================
		*/
		admitClip( clip: CharacterClip ) {
			if ( clips.get( clip.name ) ) return false;
			settleBegun();
			clips.register( clip );
			// A newly animated node has no retained direct sample.
			skeleton.forbidReuse();
			return true;
		},
		bodyVolume: setBodyVolume,
		revision: () => poseVersion,
		/*
		================
		setBoneRotation

		Installs, updates or drops the named bone's rotator rotation (x y z w
		in model space) before the next evaluate. A bone the model lacks is
		ignored, as CAnimTrack_FindMarkerByName fails in A9C370.
		================
		*/
		setBoneRotation( bone: string, rotation: readonly number[] | null ) {
			const node = rotation ? sockets.node( bone ) ?? -1 : -1;
			if ( node < 0 ) return releaseRotator();
			if ( sameRotation( node, rotation! ) ) return;
			settleBegun();
			if ( rotator.node >= 0 && rotator.node !== node ) rotator.released = rotator.node;
			rotator.node = node;
			rotator.rotation.set( rotation! );
			rotator.changed = true;
		},
		/*
		================
		evaluate

		Takes the pose's inputs; true when they changed. defer says when the
		CPU skeleton is built from them (PoseDeferral): the inputs alone cost
		a few comparisons a layer, the skeleton every node. Several producers
		may each retain outgoing fades, so the layer count is not bounded by
		the GPU's eight: the CPU mixer keeps every live sparse track.
		================
		*/
		evaluate(
			name: string,
			seconds: number,
			loop = true,
			layers?: readonly CharacterLayer[],
			defer: PoseDeferral = false
		) {
			let count = layers?.length ?? 1;
			single.clip = name;
			single.time = seconds;
			single.loop = loop;
			let changed = resolveLayers( count, layers );
			// A companion transition can drop every layer for a frame. Use
			// the authored idle loop for the whole pose, including its CPU
			// fallback. Explicit rest-pose queries still get the bind pose.
			if ( defer && !hasSample && clips.get( MISSING_CLIP_FALLBACK ) ) {
				single.clip = MISSING_CLIP_FALLBACK;
				single.loop = true;
				single.clock = undefined;
				count = 1;
				changed = resolveLayers( count, undefined );
			}
			single.clock = undefined;
			if ( !changed ) {
				if ( defer === false ) materialize( REASON_EVALUATE );
				return false;
			}
			pendingLayers.length = count;
			if ( !lineChanged && defer !== false && clips.size() > 0 && !gpuRefusal() ) {
				advanceClocked();
				return false;
			}
			takeLayers();
			if ( defer === false || defer === true && !gpuSample() ) materialize( REASON_EVALUATE );
			return true;
		},
		/*
		================
		setClock

		For the next evaluate: whether the GPU skeleton pass evaluates this
		pose's clocked layers from the render clock (live; without it every
		clock is ignored and each frame's time is a new revision, as the CPU
		palettes need), and the line its single clip follows.
		================
		*/
		setClock( live: boolean, clock?: LayerClock ) {
			clockLive = live;
			single.clock = clock;
		},
		gpuSample,
		gpuRefusal,
		cpuEvaluations: () => cpuEvaluations,
		/*
		================
		addCpuReasons

		Adds this pose's CPU evaluations, by POSE_CPU_REASONS, into into: a
		census sums every pose without allocating one record each.
		================
		*/
		addCpuReasons( into: Record<PoseCpuReason, number> ) {
			for ( let i = 0; i < POSE_CPU_REASONS.length; i++ ) into[POSE_CPU_REASONS[i]!] += cpuReasons[i]!;
		},
		/*
		================
		inputs

		Copies the inputs of the skeleton this pose holds, or would build on
		its next palette, into into (CharacterPoseInputs). Cheap: a few
		numbers a layer, no skeleton. False for a pose never evaluated.
		================
		*/
		inputs( into: CharacterPoseInputs ): boolean {
			if ( !hasPose || rotator.changed ) return false;
			into.layers.length = resolved.length;
			for ( let i = 0; i < resolved.length; i++ ) copyLayer( into.layers, i, resolved[i]! );
			into.volume = volume;
			into.female = female;
			into.rotated = rotator.node;
			into.rotation.set( rotator.rotation );
			return true;
		},
		/*
		================
		restore

		Takes the inputs another evaluator of this model read (inputs): the
		next palette or socket is the skeleton that evaluator held then. A
		clip this evaluator has not admitted is registered first, so it
		samples it as the other did.
		================
		*/
		restore( inputs: CharacterPoseInputs ) {
			setBodyVolume( inputs.volume, inputs.female );
			if ( rotator.node >= 0 && rotator.node !== inputs.rotated ) rotator.released = rotator.node;
			rotator.node = inputs.rotated;
			rotator.rotation.set( inputs.rotation );
			pendingLayers.length = inputs.layers.length;
			for ( let i = 0; i < inputs.layers.length; i++ ) {
				const layer = inputs.layers[i]!;
				if ( layer.clip && clips.get( layer.clip.name ) !== layer.clip ) {
					clips.register( layer.clip );
					skeleton.forbidReuse();
				}
				pendingLayers[i] = { ...layer };
			}
			takeLayers();
		},
		/*
		================
		palette

		primitive's skin palette into out at offset (pose-palette.ts). entries
		(ascending palette indices) asks for those alone: only their joints'
		ancestor chains are built and only they are written.
		================
		*/
		palette( primitive: CharacterPrimitive, out: Float32Array, offset = 0, entries?: Int32Array ) {
			const bound = palette.bind( primitive );
			if ( entries ) {
				materializeEntries( bound.joints, entries );
				return palette.writeEntries( bound, out, offset, entries );
			}
			materialize( REASON_PALETTE );
			palette.writeWhole( bound, out, offset );
		},
		/*
		================
		paletteJoints

		The nodes primitive's palette entries read, in entry order.
		================
		*/
		paletteJoints: ( primitive: CharacterPrimitive ): readonly number[] => palette.bind( primitive ).joints,
		/*
		================
		paletteEntryFrom

		primitive's palette entry i from the global matrix bone (a GPU bone
		read back), into target: no CPU skeleton.
		================
		*/
		paletteEntryFrom( primitive: CharacterPrimitive, i: number, bone: MatrixAt, target: MatrixAt ) {
			palette.writeFrom( palette.bind( primitive ), i, bone, target );
		},
		/*
		================
		socket

		The first compound marker's sampled matrix, or a named private branch
		when the caller supplies an explicit equipment handle. A missing
		marker falls back to the holder or mount, a lookup that needs no CPU
		bones; a GPU-owned pose stays lazy until a marker is read, and then
		builds only the marker's ancestor chain.
		================
		*/
		/*
		================
		socketNode

		The node socket name reads, if the model has it: no bones are built.
		================
		*/
		socketNode: ( name: string ): number | undefined => sockets.node( name ),
		/*
		================
		compoundRight

		Node index's compound socket as a right factor (pose-sockets.ts).
		================
		*/
		compoundRight: ( index: number ): Float32Array => sockets.compoundRight( index ),
		/*
		================
		gpuOwned

		Whether the GPU skeletal pass samples this pose's current inputs: it
		has clips and nothing refuses them (gpuRefusal). Builds nothing.
		================
		*/
		gpuOwned: (): boolean => clips.size() > 0 && !gpuRefusal(),
		socket( name: string, compound = false ) {
			const index = sockets.node( name );
			if ( index === undefined ) return null;
			materializeNode( index );
			const current = skeleton.globals[index]!;
			return compound ? sockets.compound( index, current ) : current.slice();
		}
	};
}
