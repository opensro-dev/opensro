/*
===========================================================================

character-poses.ts - every actor's evaluated pose for the frame

Owns the pose evaluators: the pose each actor of the frame resolved to
(shared between actors whose inputs are identical, or its own), the owned
evaluators with their level of detail and last sample, the frame budget's
order and gates, and the reports of missing clips and refused GPU poses.
Within a prepared frame an actor resolves once; a held or deferred pose
keeps its last sample. The counters only grow (cpuEvaluations, poseWork),
so a measurement window subtracts two readings.

===========================================================================
*/
import type { CharacterActor, CharacterLayer, CharacterModel } from "@/engine/contracts/character";
import type { Degradation } from "@/engine/contracts/network";
import { GPU_STARTING, gpuTablesFull } from "@/engine/foundation/animation/gpu-pose-layers";
import { createPoseLod } from "@/engine/foundation/animation/pose-lod";
import { NATIVE_FRAME_MS } from "@/engine/foundation/rendering/native-cadence";
import {
	CHARACTER_RENDER_BYTES,
	characterPoseBytes,
	RENDERED_ACTORS,
	type createCharacterPlanCaches
} from "@/engine/foundation/animation/character-budget";
import {
	isInvalidAnimationLayer,
	POSE_CPU_REASONS,
	type PoseCpuReason,
	type PoseDeferral
} from "@/engine/foundation/animation/animation-pose";
import { createCharacterPose } from "./animation/animation";
import type { CharacterModels } from "./character-models";
import type { CharacterPose } from "./character-types";
import type { RenderHooks } from "./render-hooks";

// Missing-clip reports one renderer holds between takes: each pose evaluator
// already reports a name once, so this only bounds an undrained owner.
const MAX_POSE_DEGRADATIONS = 32;
// A refused-layer report's length: the model and its layers' numbers.
const MAX_LAYER_REPORT = 600;
// Pose ages are reported in milliseconds of the presentation clock.
const MS_PER_SECOND = 1000;
// A crowded actor shares a pose only below this crowd fraction.
const SHARE_CROWD_FRACTION = .75;
// The frame work levels (FrameWork.level) and the cosmetic resample
// interval, in seconds, each imposes.
const WORK_LEVEL_HIGH = 2;
const WORK_LEVEL_LOW = 1;
const HIGH_INTERVAL = .1;
const LOW_INTERVAL = .05;
// P0.3: an optional pose samples at most once a native frame of the
// presentation clock (pose-lod.ts, native-cadence.ts): the native client
// evaluated its skeletons once a frame, about 60 a second, and rendering
// faster made that count refresh-rate dependent. A sample may come a
// quarter frame early, so a 60 Hz display still samples every frame.
const CADENCE_SECONDS = (NATIVE_FRAME_MS - NATIVE_FRAME_MS / 4) / MS_PER_SECOND;
// A pose never sampled, in the budget order (oldest first).
const NEVER_SAMPLED = -1;
// Evaluators a retirement may park for a later actor of the same topology
// instead of dropping (parkPose). Port-only bounds: a fight's respawn and
// transform cycle reuses a handful of topologies at a time; the count
// bounds the checkout scan, and the byte cap (a sixteenth of the render
// budget, CHARACTER_RENDER_BYTES) bounds the charged tail the frame plan
// seeds admission with (batch-plan plan), so parking can never crowd a
// scene out by itself.
// Many independent, small skill rigs cycle through a single battle.
// Keep the byte ceiling unchanged, even for this larger count limit.
const PARKED_POSES = 192;
const PARKED_BYTES = CHARACTER_RENDER_BYTES / 16;

type OwnedPose = {
	model: string;
	// The model object the evaluator was built for; a later model over
	// the same topology arrays reuses it (reusablePose).
	source: CharacterModel;
	pose: CharacterPose;
	lod: ReturnType<typeof createPoseLod>;
	clips: CharacterModel["clips"];
	sampled?: number;
	clip?: string;
};
type SharedSample = { actor: CharacterActor; pose: CharacterPose; };

/*
================
cpuPoseReason

The first primitive that keeps a model off the GPU palette path
(characterSharedPalette), named for the diagnostics.
================
*/
function cpuPoseReason( model: CharacterModel ): string {
	for (
		let primitiveIndex = 0, primitiveList = model.primitives;
		primitiveIndex < primitiveList.length;
		primitiveIndex++
	) {
		const primitive = primitiveList[primitiveIndex]!;
		if ( primitive.emission ) return "emitter";
		if ( primitive.ribbon ) return "ribbon";
		if ( primitive.billboard ) return "billboard";
		if ( !primitive.geometry.joints || !primitive.geometry.weights ) return "unskinned primitive";
	}
	return "unknown";
}

/*
================
sameLayers

Whether two layer lists request the same clips, times, loops, weights and
lanes.
================
*/
function sameLayers( x: CharacterActor["layers"], y: CharacterActor["layers"] ): boolean {
	if ( x === y ) return true;
	if ( !x || !y || x.length !== y.length ) return false;
	for ( let i = 0; i < x.length; i++ ) {
		const l = x[i]!, r = y[i]!;
		if ( l.clip !== r.clip || l.time !== r.time || l.loop !== r.loop ) return false;
		if ( l.weight !== r.weight || l.lane !== r.lane ) return false;
	}
	return true;
}

/*
================
samePoseInputs

Whether two actors request the same evaluated pose: the inputs
CharacterPose.evaluate and bodyVolume read (clip, time, loop, and each
layer's clip, time, loop, weight and lane). Layer rate and activation are
presentation state the pose never reads. Replaces a JSON key built for
every actor every frame.
================
*/
function samePoseInputs( a: CharacterActor, b: CharacterActor ): boolean {
	if ( a.clip !== b.clip || a.time !== b.time || a.loop !== b.loop ) return false;
	// A rotated bone is the actor's own (spine-aim.ts).
	if ( a.boneRotation || b.boneRotation ) return false;
	if ( a.bodyVolume?.index !== b.bodyVolume?.index || a.bodyVolume?.female !== b.bodyVolume?.female ) return false;
	return sameLayers( a.layers, b.layers );
}

/*
================
createPoseOrder

The order in which the needed actors' poses are evaluated, in one
renderer-owned scratch. Without a frame budget it is frame order. With one,
protected (non-optional) actors come first, then the oldest sample (none
counts as -1); Array.prototype.sort is stable, so ties keep frame order.
Each key is read once, before any pose is evaluated, so the comparator does
no lookups. Only needed actors are keyed: a stable sort of a subsequence
keeps the relative order a sort of the whole frame gives it. The returned
array is reused by the next call.
================
*/
export function createPoseOrder() {
	let optional = new Uint8Array( RENDERED_ACTORS );
	let sampled = new Float64Array( RENDERED_ACTORS );
	const needed: CharacterActor[] = [];
	const indices: number[] = [];
	const ordered: CharacterActor[] = [];
	const compare = ( a: number, b: number ) => optional[a]! - optional[b]! || sampled[a]! - sampled[b]!;
	return function order(
		frameActors: readonly CharacterActor[],
		wanted: { has( gid: number ): boolean; },
		sample?: ( gid: number ) => number | undefined
	): readonly CharacterActor[] {
		needed.length = 0;
		for ( let actorIndex = 0, actorList = frameActors; actorIndex < actorList.length; actorIndex++ ) {
			const actor = actorList[actorIndex]!;
			if ( wanted.has( actor.gid ) ) needed.push( actor );
		}
		if ( !sample ) return needed;
		if ( optional.length < needed.length ) {
			optional = new Uint8Array( needed.length );
			sampled = new Float64Array( needed.length );
		}
		indices.length = 0;
		for ( let i = 0; i < needed.length; i++ ) {
			const actor = needed[i]!;
			optional[i] = actor.animationLod?.optional ? 1 : 0;
			sampled[i] = sample( actor.gid ) ?? NEVER_SAMPLED;
			indices.push( i );
		}
		indices.sort( compare );
		ordered.length = 0;
		for ( let indexIndex = 0, indexList = indices; indexIndex < indexList.length; indexIndex++ ) {
			const index = indexList[indexIndex]!;
			ordered.push( needed[index]! );
		}
		return ordered;
	};
}

/*
================
createCharacterPoses
================
*/
export function createCharacterPoses(
	models: CharacterModels,
	planCaches: ReturnType<typeof createCharacterPlanCaches>,
	hooks: RenderHooks
) {
	const poses = new Map<number, { model: string; pose: CharacterPose; }>();
	// Borrowing an identical frame result must not replace an actor's scratch.
	// At most one owned evaluator per needed actor, already charged by the
	// frame's characterPoseBytes reservation. Both maps retire together.
	const ownedPoses = new Map<number, OwnedPose>();
	// Evaluators no actor needs, parked for a later actor of the same
	// topology (parkPose), and their total charged storage (parkedBytes),
	// which the frame plan seeds admission with.
	const parkedPoses: OwnedPose[] = [];
	let parkedBytesTotal = 0;
	const degradations: Degradation[] = [];
	// Each model and reason a GPU refusal was reported for (reportGpuRefusal).
	const reportedRefusals = new Set<string>();
	const reportedInvalidLayers = new Set<string>();
	const poseOrder = createPoseOrder();
	const sampledPose = ( gid: number ) => ownedPoses.get( gid )?.sampled;
	let poseSeconds = 0, deferPoses = false, clockPoses = false;
	// A frame may contain many instances requesting exactly the same model
	// pose. Share only identical inputs; particles retain independent mutable
	// age samples. Indexed by model, then sample time; samePoseInputs
	// settles the rest.
	let framePoses: Map<string, Map<number, SharedSample[]>> | null = null;
	// The pose each actor of the frame being prepared already resolved to.
	// A body is asked once to draw and once more by every effect it holds.
	let framePosed: Map<CharacterActor, CharacterPose> | null = null;
	let poseRequests = 0, poseEvaluations = 0, poseSharingHits = 0, poseCreations = 0, poseReuses = 0;
	// CPU pose evaluations of owned evaluators that have since retired. The
	// stats add the live ones, so cpuEvaluations only grows: a measurement
	// window may subtract two readings even when peers leave or change model.
	let retiredCpuEvaluations = 0;
	// The same for each reason a CPU pass ran (POSE_CPU_REASONS).
	const retiredCpuReasons = Object.fromEntries( POSE_CPU_REASONS.map( reason => [ reason, 0 ] ) ) as Record<
		PoseCpuReason,
		number
	>;
	// The pose work since the renderer began, never reset, so a measurement
	// window subtracts two readings (stats().poseWork): poses the crowd
	// gate held, optional poses the native cadence held, optional poses the
	// frame budget deferred, evaluations an input forced past the gates,
	// and the milliseconds those took.
	const poseWork = { held: 0, cadence: 0, deferred: 0, mandatory: 0, mandatoryMs: 0 };

	/*
	================
	retireOwned

	Folds a retiring evaluator's CPU counters into the retired totals.
	================
	*/
	function retireOwned( state: OwnedPose ) {
		retiredCpuEvaluations += state.pose.cpuEvaluations();
		state.pose.addCpuReasons( retiredCpuReasons );
	}

	/*
	================
	unfoldOwned

	Takes a parked evaluator's CPU counters back out of the retired totals
	(parkPose folded them): live again, it must not count twice. A parked
	evaluator never evaluates, so the fold is still exact.
	================
	*/
	const folded: Record<PoseCpuReason, number> = { ...retiredCpuReasons };
	function unfoldOwned( state: OwnedPose ) {
		retiredCpuEvaluations -= state.pose.cpuEvaluations();
		state.pose.addCpuReasons( folded );
		for ( let reasonIndex = 0, reasonList = POSE_CPU_REASONS; reasonIndex < reasonList.length; reasonIndex++ ) {
			const reason = reasonList[reasonIndex]!;
			retiredCpuReasons[reason] = retiredCpuReasons[reason]! - folded[reason]!;
			folded[reason] = 0;
		}
	}

	/*
	================
	parkPose

	Retires an evaluator into the park instead of dropping it: creating a
	pose rebuilds the skeleton, palettes and clip catalogue (a
	717k-allocation subtree in the 2026-12-07 heap window), and a fight
	retires evaluators constantly — admission flicker at the budget
	margin, a monster's death before its respawn, a transform swap and
	back. Its CPU counters fold as at any retirement (retireOwned) and
	unfold if it checks out again, so the census totals never dip. At
	the park bounds (PARKED_POSES, PARKED_BYTES) the oldest entry
	leaves first. Returns whether this evaluator parked.
	================
	*/
	function parkPose( state: OwnedPose ): boolean {
		retireOwned( state );
		const bytes = characterPoseBytes( state.source, planCaches );
		if ( bytes > PARKED_BYTES ) return false;
		// Turning back to a crowd re-admits the last actors to leave. Old,
		// unrelated topologies must not occupy every slot indefinitely.
		while ( parkedPoses.length >= PARKED_POSES || parkedBytesTotal + bytes > PARKED_BYTES ) {
			const oldest = parkedPoses.shift()!;
			parkedBytesTotal -= characterPoseBytes( oldest.source, planCaches );
		}
		parkedPoses.push( state );
		parkedBytesTotal += bytes;
		return true;
	}

	/*
	================
	checkoutParked

	A parked evaluator that serves model, made equivalent to a fresh one
	before anything can read it: the clock line is dropped and its inputs
	are replaced by the model's first clip (a refused first evaluation then
	keeps that neutral pose, as a fresh evaluator keeps the bind pose), and
	its sample state and level of detail restart. The caller's catalogue
	tail admits any clips it lacks. The newest park is warmest, so the scan
	runs backwards.
	================
	*/
	function checkoutParked( model: CharacterModel ): OwnedPose | undefined {
		for ( let index = parkedPoses.length - 1; index >= 0; index-- ) {
			const state = parkedPoses[index]!;
			if ( !reusablePose( state, model ) ) continue;
			parkedPoses.copyWithin( index, index + 1 );
			parkedPoses.pop();
			parkedBytesTotal -= characterPoseBytes( state.source, planCaches );
			unfoldOwned( state );
			state.pose.setClock( false );
			if ( model.clips.length ) state.pose.evaluate( model.clips[0]!.name, 0, true );
			state.sampled = undefined;
			state.clip = undefined;
			state.lod = createPoseLod();
			poseReuses++;
			return state;
		}
		return undefined;
	}

	/*
	================
	sharedPose

	A pose another actor of the frame evaluated from the same inputs.
	================
	*/
	function sharedPose( actor: CharacterActor ): CharacterPose | undefined {
		const candidates = framePoses?.get( actor.model )?.get( actor.time );
		for (
			let candidateIndex = 0, candidateList = candidates ?? [];
			candidateIndex < candidateList.length;
			candidateIndex++
		) {
			const candidate = candidateList[candidateIndex]!;
			if ( samePoseInputs( candidate.actor, actor ) ) return candidate.pose;
		}
		return undefined;
	}

	/*
	================
	reusablePose

	Whether state's evaluator serves model: it was built from the model's
	own skeleton and primitive list (part-less assemblies share their
	body's), and the admitted catalogue is model's or a prefix of it, so
	the ordinary tail admission below completes it.
	================
	*/
	function reusablePose( state: OwnedPose, model: CharacterModel ): boolean {
		if ( state.source.nodes !== model.nodes || state.source.primitives !== model.primitives ) return false;
		if ( state.clips === model.clips ) return true;
		if ( model.clips.length < state.clips.length ) return false;
		for ( let index = 0; index < state.clips.length; index++ ) {
			if ( model.clips[index] !== state.clips[index] ) return false;
		}
		return true;
	}

	/*
	================
	ownedPose

	The actor's own evaluator for model: a new one when it has none or its
	model changed incompatibly, its clip catalogue extended to model's.
	Returns whether the catalogue changed. A model change over the same
	topology (a staged effect's or part-less assembly's new id) keeps the
	evaluator and its samples instead of recreating them; an incompatible
	predecessor parks for its own topology's next actor, and a parked
	evaluator of model's topology is checked out before creating one.
	A body a hidden tab retired decodes fresh under its old id, its clips in
	another order: admission by index would skip some.
	================
	*/
	function ownedPose( actor: CharacterActor, model: CharacterModel ): { state: OwnedPose; catalogChanged: boolean; } {
		let state = ownedPoses.get( actor.gid );
		if ( state && state.model !== actor.model && reusablePose( state, model ) ) {
			state.model = actor.model;
			state.source = model;
			poseReuses++;
		}
		if ( !state || state.model !== actor.model || !reusablePose( state, model ) ) {
			if ( state ) parkPose( state );
			state = checkoutParked( model );
			if ( state ) {
				state.model = actor.model;
				state.source = model;
			} else {
				state = {
					model: actor.model,
					source: model,
					pose: createCharacterPose( model, planCaches.nodeChannels, planCaches ),
					lod: createPoseLod(),
					clips: model.clips
				};
				poseCreations++;
				const probe = hooks.probe();
				probe?.characterCount( "pose-created" );
			}
			ownedPoses.set( actor.gid, state );
		}
		// The current render plan reserves expanded pose storage before this
		// evaluator is needed. Catalog publication itself allocates no per-peer
		// scratch, including for actors deferred by the frame residency budget.
		const catalogChanged = state.clips !== model.clips;
		for ( let index = state.clips.length; catalogChanged && index < model.clips.length; index++ ) {
			state.pose.admitClip( model.clips[index]! );
		}
		state.clips = model.clips;
		return { state, catalogChanged };
	}

	/*
	================
	resampleInterval

	How long a cosmetic pose may stand at the frame work's level.
	================
	*/
	function resampleInterval(): number {
		const frameWork = hooks.frameWork();
		const level = frameWork?.level();
		if ( level === WORK_LEVEL_HIGH ) return HIGH_INTERVAL;
		return level === WORK_LEVEL_LOW ? LOW_INTERVAL : 0;
	}

	/*
	================
	deferredByBudget

	Whether a cosmetic pose keeps its last sample: the frame budget is spent,
	or its sample is younger than the work level's interval.
	================
	*/
	function deferredByBudget( state: OwnedPose ): boolean {
		if ( state.sampled === undefined ) return false;
		const frameWork = hooks.frameWork();
		if ( frameWork?.remaining() === 0 ) return true;
		return poseSeconds >= state.sampled && poseSeconds - state.sampled < resampleInterval();
	}

	/*
	================
	heldByCadence

	Whether an optional pose was sampled within this native frame: its
	time is absolute (actor.time), so a held sample never changes the
	animation's speed, only how often it is evaluated. Each actor's
	schedule runs from its own last sample, so a crowd does not evaluate
	in lockstep.
	================
	*/
	function heldByCadence( state: OwnedPose ): boolean {
		if ( state.sampled === undefined || poseSeconds < state.sampled ) return false;
		return poseSeconds - state.sampled < CADENCE_SECONDS;
	}

	/*
	================
	mustSample

	Whether an input forces the pose past both gates: a new catalogue, a
	cold or changed clip, a protected actor, an event layer, a rotated bone,
	a blend under way (blending).
	================
	*/
	function mustSample( actor: CharacterActor, state: OwnedPose, catalogChanged: boolean ): boolean {
		return catalogChanged || state.sampled === undefined || state.clip !== actor.clip ||
			actor.animationLod?.optional === false || actor.layers?.some( layer => layer.lane === "event" ) ||
			!!actor.boneRotation || !!actor.layers?.some( blending );
	}

	/*
	================
	blending

	A layer still entering (rising under full weight) or leaving. Its set
	of layers is about to change, and a held clock line cannot carry that:
	the first frame of a clip change holds only the outgoing layer (the
	entering one has no weight yet, locomotion-blend.ts incomingAt), and
	held past its exit by the cadence gate the GPU line fades it to zero
	weight, which draws the bind pose (a T-pose for seconds) until a later
	sample. A blend lasts a fraction of a second.
	================
	*/
	function blending( layer: CharacterLayer ): boolean {
		const rate = layer.clock?.weightRate ?? 0;
		return rate < 0 ? layer.weight > 0 : rate > 0 && layer.weight < 1;
	}

	/*
	================
	evaluateGuarded

	Evaluates the actor's pose; a layer request the pose refuses
	(isInvalidAnimationLayer) keeps the actor's last pose for the frame and
	is reported once per model, instead of failing the renderer for every
	actor (live 12-06 renderer_failed "Invalid animation layer").
	================
	*/
	function evaluateGuarded( actor: CharacterActor, pose: CharacterPose, deferral: PoseDeferral ): boolean {
		try {
			return pose.evaluate( actor.clip, actor.time, actor.loop, actor.layers, deferral );
		} catch ( error ) {
			if ( !isInvalidAnimationLayer( error ) ) throw error;
			reportInvalidLayer( actor );
			return false;
		}
	}

	/*
	================
	reportInvalidLayer

	The refused layers' numbers, once per model, for triage.
	================
	*/
	function reportInvalidLayer( actor: CharacterActor ) {
		if ( reportedInvalidLayers.has( actor.model ) ) return;
		reportedInvalidLayers.add( actor.model );
		if ( degradations.length >= MAX_POSE_DEGRADATIONS ) return;
		const layers = (actor.layers ?? []).map( layer => `${layer.clip}@${layer.time}x${layer.weight}/${layer.lane}` );
		// With no layers the refused input is the single clip at the actor's own
		// time; name it too, or the report carries nothing a producer can be
		// found from (the live 12-06 reports ended at the colon).
		const refused = layers.length ? layers.join( " " ) : `${actor.clip}@${actor.time}`;
		const message = `Invalid animation layer on ${actor.model}: ${refused}`.slice( 0, MAX_LAYER_REPORT );
		degradations.push( { code: "pose-layer-invalid", message } );
	}

	/*
	================
	takeMissing

	A clip the model lacks played the rest pose (animation-pose.ts): each is
	reported once, naming the model, instead of failing the renderer.
	================
	*/
	function takeMissing( actor: CharacterActor, pose: CharacterPose ) {
		for ( let clipIndex = 0, clipList = pose.takeMissingClips(); clipIndex < clipList.length; clipIndex++ ) {
			const clip = clipList[clipIndex]!;
			if ( degradations.length >= MAX_POSE_DEGRADATIONS ) return;
			const message = `Missing animation ${clip} on ${actor.model}`;
			degradations.push( { code: "animation-clip-missing", message } );
		}
	}

	/*
	================
	evaluateOwned

	Samples the actor's own evaluator for its inputs. An emitter's skeleton
	waits for a consumer: graph-drawn particles and ribbons never read it
	(PoseDeferral).
	================
	*/
	function evaluateOwned(
		actor: CharacterActor,
		state: OwnedPose,
		plan: { emission: boolean; sharedPalette: boolean; }
	) {
		const pose = state.pose;
		pose.bodyVolume( actor.bodyVolume?.index, actor.bodyVolume?.female );
		pose.setBoneRotation( actor.boneRotation?.bone ?? "", actor.boneRotation?.rotation ?? null );
		const deferral = plan.emission ? "consumer" : deferPoses && plan.sharedPalette;
		// With the GPU skeleton pass the clocked layers run on the render
		// clock (animation-pose.ts setClock); without it every frame is a
		// new revision, as CPU palettes need.
		pose.setClock( clockPoses, actor.clock );
		if ( evaluateGuarded( actor, pose, deferral ) ) poseEvaluations++;
		takeMissing( actor, pose );
		state.sampled = poseSeconds;
		state.clip = actor.clip;
	}

	/*
	================
	offerShare

	Lists the actor's evaluated pose for the frame's later identical inputs.
	================
	*/
	function offerShare( actor: CharacterActor, pose: CharacterPose ) {
		let samples = framePoses!.get( actor.model );
		if ( !samples ) {
			samples = new Map();
			framePoses!.set( actor.model, samples );
		}
		const sameTime = samples.get( actor.time );
		if ( sameTime ) sameTime.push( { actor, pose } );
		else samples.set( actor.time, [ { actor, pose } ] );
	}

	/*
	================
	resolvePose

	The actor's pose for its inputs: a pose another actor of the frame
	evaluated from the same inputs, or its own, sampled when its level of
	detail and the frame's work budget allow.
	================
	*/
	function resolvePose( actor: CharacterActor ): CharacterPose | null {
		const resource = models.get( actor.model ), model = resource?.model;
		// Certified archive gaps decode to empty effects. They have no
		// skeleton to animate, even when an owner asks for a socket.
		if ( !model || !model.nodes.length && !model.primitives.length && !model.clips.length ) return null;
		const lod = actor.animationLod;
		const share = !!framePoses && !resource!.plan.emission &&
			(!lod || !lod.crowded || lod.fraction < SHARE_CROWD_FRACTION);
		const shared = share ? sharedPose( actor ) : undefined;
		if ( shared ) {
			poseSharingHits++;
			poses.set( actor.gid, { model: actor.model, pose: shared } );
			return shared;
		}
		const { state, catalogChanged } = ownedPose( actor, model );
		poses.set( actor.gid, state );
		const optional = lod?.optional && !actor.attachment && !actor.mountedOn && !resource!.plan.emission;
		const forced = mustSample( actor, state, catalogChanged );
		const lodAllowed = !lod || state.lod.sample( lod.fraction, lod.crowded, poseSeconds );
		if ( optional && !forced && deferredByBudget( state ) ) {
			const probe = hooks.probe();
			probe?.characterCount( "cosmetic-pose-deferred" );
			poseWork.deferred++;
			return state.pose;
		}
		if ( optional && !forced && heldByCadence( state ) ) {
			poseWork.cadence++;
			return state.pose;
		}
		// A cold evaluator contains only rest transforms. Resource replacement,
		// action entry and protected actors must initialize before any LOD gate.
		if ( !forced && !lodAllowed ) {
			poseWork.held++;
			return state.pose;
		}
		const frameWork = hooks.frameWork();
		const started = forced || optional && frameWork ? performance.now() : 0;
		evaluateOwned( actor, state, resource!.plan );
		const spent = started ? performance.now() - started : 0;
		if ( optional && frameWork ) frameWork.spend( spent );
		if ( forced ) {
			poseWork.mandatory++;
			poseWork.mandatoryMs += spent;
		}
		if ( share ) offerShare( actor, state.pose );
		return state.pose;
	}

	/*
	================
	poseAges

	How old the owned poses' last samples are at the last prepared frame,
	in milliseconds: the largest and the mean. A pose the gates held keeps
	its age; an evaluated one is 0.
	================
	*/
	function poseAges(): { max: number; mean: number; } {
		let max = 0, sum = 0, count = 0;
		for ( const state of ownedPoses.values() ) {
			if ( state.sampled === undefined ) continue;
			const age = Math.max( 0, poseSeconds - state.sampled ) * MS_PER_SECOND;
			max = Math.max( max, age );
			sum += age;
			count++;
		}
		return { max, mean: count ? sum / count : 0 };
	}

	/*
	================
	poseFor

	Reuse one actor pose evaluation across geometry, attachment and socket
	consumers. Within a prepared frame an actor is resolved once
	(resolvePose): a holder was resolved again for every effect on it, its
	sharing lookup, level-of-detail gate and input comparison each time.
	================
	*/
	function poseFor( actor: CharacterActor ): CharacterPose | null {
		poseRequests++;
		const posed = framePosed?.get( actor );
		if ( posed ) return posed;
		const pose = resolvePose( actor );
		if ( pose ) framePosed?.set( actor, pose );
		return pose;
	}

	/*
	================
	eligibilityRow

	Adds one unique pose to the eligibility census.
	================
	*/
	function eligibilityRow( census: ReturnType<typeof emptyCensus>, model: string, pose: CharacterPose ) {
		const plan = models.get( model )?.plan;
		if ( plan && !plan.sharedPalette ) {
			const row = census.cpuModels.get( model );
			if ( row ) row.actors++;
			else census.cpuModels.set( model, { actors: 1, reason: cpuPoseReason( models.get( model )!.model ) } );
		}
		const sample = pose.gpuSample();
		if ( !sample ) {
			const reason = pose.gpuRefusal() ?? "unknown";
			census.cpuSampleReasons[reason] = (census.cpuSampleReasons[reason] ?? 0) + 1;
			return;
		}
		census.gpuSamples++;
		const linear = sample.layers.every( layer =>
			layer.clip.channels.every( channel => channel.interpolation === "LINEAR" )
		);
		if ( linear ) census.linearSamples++;
		if ( plan?.sharedPalette ) census.sharedPaletteSamples++;
		if ( plan?.cloth ) census.clothSamples++;
		if ( plan?.sharedPalette ) census.gpuPaletteSamples++;
	}

	/*
	================
	emptyCensus
	================
	*/
	function emptyCensus() {
		return {
			gpuSamples: 0,
			linearSamples: 0,
			sharedPaletteSamples: 0,
			clothSamples: 0,
			gpuPaletteSamples: 0,
			// Why a pose stays on the CPU: its model's first primitive the GPU
			// palette path cannot take (characterSharedPalette).
			cpuModels: new Map<string, { actors: number; reason: string; }>(),
			// Why the GPU sampler refused each pose it did not take (gpuRefusal).
			cpuSampleReasons: {} as Record<string, number>
		};
	}

	return {
		poseFor,
		evaluations: () => poseEvaluations,
		/*
		================
		current

		The pose an actor resolved to this frame, without resolving it.
		================
		*/
		current: ( gid: number ) => poses.get( gid ),
		/*
		================
		resident

		The actor's retained pose when it belongs to model (a pose retained
		from a replaced model cannot palette this model's primitives).
		================
		*/
		resident( gid: number, model: string ): CharacterPose | undefined {
			const state = poses.get( gid );
			return state && state.model === model ? state.pose : undefined;
		},
		/*
		================
		beginFrame

		Opens a prepared frame: the clock poses sample at, whether shared
		palettes wait for the GPU skeleton pass, and fresh frame maps.
		================
		*/
		beginFrame( seconds: number, gpuBones: boolean, ownsClock: boolean ) {
			poseSeconds = seconds;
			deferPoses = gpuBones;
			clockPoses = gpuBones && ownsClock;
			poseRequests =
				poseEvaluations =
				poseSharingHits =
				poseCreations =
				poseReuses =
					0;
			framePoses = new Map();
			framePosed = new Map();
		},
		/*
		================
		endFrame
		================
		*/
		endFrame() {
			framePoses = framePosed = null;
		},
		/*
		================
		forgetModel

		A model's plan changed: its shared samples of this frame are stale.
		================
		*/
		forgetModel( id: string ) {
			framePoses?.delete( id );
		},
		/*
		================
		evaluateNeeded

		Evaluate every needed actor's pose. Oldest cosmetic samples get the
		next budget slice (createPoseOrder). Admission and draw order remain
		unchanged; a busy crowd cannot starve its tail.
		================
		*/
		evaluateNeeded( frameActors: readonly CharacterActor[], needed: { has( gid: number ): boolean; } ) {
			const sample = hooks.frameWork() ? sampledPose : undefined;
			for (
				let actorIndex2 = 0, actorList2 = poseOrder( frameActors, needed, sample );
				actorIndex2 < actorList2.length;
				actorIndex2++
			) {
				const actor = actorList2[actorIndex2]!;
				const resource = models.get( actor.model );
				if ( resource && !resource.plan.graphOnly ) poseFor( actor );
			}
			const probe = hooks.probe();
			probe?.characterMark( "character-poses" );
		},
		/*
		================
		retireUnneeded

		Retires the poses no planned row needs: the published poses go, and
		their evaluators park for their topology's next actor (parkPose);
		only an evaluator past the park bound drops, as all did before.
		================
		*/
		retireUnneeded( needed: { has( gid: number ): boolean; } ) {
			const probe = hooks.probe();
			for ( const gid of poses.keys() ) {
				if ( !needed.has( gid ) ) poses.delete( gid );
			}
			for ( const gid of ownedPoses.keys() ) {
				if ( needed.has( gid ) ) continue;
				const state = ownedPoses.get( gid )!;
				parkPose( state );
				ownedPoses.delete( gid );
				probe?.characterCount( "pose-retired" );
			}
		},
		/*
		================
		reportGpuRefusal

		A declined batch uses CPU palettes. Each model and reason is reported
		once, the reason first: an outfit's model name outgrows a log line. A
		development build throws for a model or pose the pass cannot run, but
		not for full tables (gpuTablesFull): there a crowd is only slower. A
		pass still compiling its pipelines refuses nothing (GPU_STARTING).
		================
		*/
		reportGpuRefusal( model: string, reason: string ) {
			if ( reason === GPU_STARTING ) return;
			const key = model + ": " + reason;
			if ( reportedRefusals.has( key ) ) return;
			reportedRefusals.add( key );
			const message = `GPU skeleton pass refused a pose (${reason}) of ${model}`;
			if ( import.meta.env?.DEV && !gpuTablesFull( reason ) ) throw Error( message );
			if ( degradations.length >= MAX_POSE_DEGRADATIONS ) return;
			degradations.push( { code: "gpu-pose-refused", message } );
		},
		/*
		================
		takeDegradations
		================
		*/
		takeDegradations: (): Degradation[] => degradations.splice( 0 ),
		/*
		================
		eligibility

		Sampling eligibility alone does not prove an affine playback clock.
		Counts retained evaluators without materializing CPU palettes or
		sockets. Model restrictions overlap: cloth uses shared palettes, and
		the GPU may palette it too (its solver builds a CPU palette only on
		its steps and on the frames the simulation starts or stops,
		clothPalette). Device admission is separate.
		================
		*/
		eligibility() {
			const unique = new Set<CharacterPose>(), census = emptyCensus();
			for ( const state of poses.values() ) {
				if ( unique.has( state.pose ) ) continue;
				unique.add( state.pose );
				eligibilityRow( census, state.model, state.pose );
			}
			return {
				actors: poses.size,
				unique: unique.size,
				gpuSamples: census.gpuSamples,
				linearSamples: census.linearSamples,
				sharedPaletteSamples: census.sharedPaletteSamples,
				clothSamples: census.clothSamples,
				gpuPaletteSamples: census.gpuPaletteSamples,
				cpuSampleReasons: census.cpuSampleReasons,
				cpuModels: [ ...census.cpuModels ]
					.map( ( [model, row] ) => ({ model, ...row }) )
					.sort( ( a, b ) => b.actors - a.actors )
			};
		},
		/*
		================
		stats

		The frame's pose counts and the ever-growing work totals: CPU
		evaluations (retired plus live) and why each CPU pass ran.
		================
		*/
		stats() {
			let liveOwnedCpuEvaluations = 0;
			const cpuReasons = { ...retiredCpuReasons };
			for ( const state of ownedPoses.values() ) {
				liveOwnedCpuEvaluations += state.pose.cpuEvaluations();
				state.pose.addCpuReasons( cpuReasons );
			}
			const ages = poseAges();
			return {
				poseRequests,
				poseEvaluations,
				poseSharingHits,
				poseCreations,
				poseReuses,
				liveOwnedCpuEvaluations,
				cpuEvaluations: retiredCpuEvaluations + liveOwnedCpuEvaluations,
				cpuReasons,
				poseWork: { ...poseWork, ageMaxMs: ages.max, ageMeanMs: ages.mean }
			};
		},
		/*
		================
		parkedBytes

		The parked evaluators' charged storage, so the frame plan charges
		retention its needed set cannot see (batch-plan plan).
		================
		*/
		parkedBytes: () => parkedBytesTotal,
		/*
		================
		dropParked

		Drops every parked evaluator (their counters folded when they
		parked, so nothing is recounted): the frame plan calls this when
		parked storage is the charge keeping an actor out, so retention
		never changes who is admitted (batch-plan chargeFits).
		================
		*/
		dropParked() {
			parkedPoses.length = 0;
			parkedBytesTotal = 0;
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			framePoses = framePosed = null;
			poses.clear();
			for ( const state of ownedPoses.values() ) retireOwned( state );
			ownedPoses.clear();
			// Parked evaluators folded their counters when they parked.
			parkedPoses.length = 0;
			parkedBytesTotal = 0;
		}
	};
}

export type CharacterPoses = ReturnType<typeof createCharacterPoses>;
