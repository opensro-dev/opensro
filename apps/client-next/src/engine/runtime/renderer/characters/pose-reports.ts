/*
===========================================================================

pose-reports.ts - what the pose evaluator has to tell the developers

A pose that cannot be drawn as asked is drawn another way: the rest pose,
the last pose, the CPU. Each such case is reported once, naming the model
and the cause, and waits here until the renderer takes it.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
import type { Degradation } from "@/engine/contracts/network";
import { GPU_STARTING, gpuTablesFull } from "@/engine/foundation/animation/gpu-pose-layers";
import type { CharacterPose } from "./character-types";

// Missing-clip reports one renderer holds between takes: each pose evaluator
// already reports a name once, so this only bounds an undrained owner.
const MAX_POSE_DEGRADATIONS = 32;
// A refused-layer report's length: the model and its layers' numbers.
const MAX_LAYER_REPORT = 600;

/*
================
createPoseReports
================
*/
export function createPoseReports() {
	const degradations: Degradation[] = [];
	// Each model and reason a GPU refusal was reported for (gpuRefusal).
	const reportedRefusals = new Set<string>();
	const reportedInvalidLayers = new Set<string>();

	/*
	================
	invalidLayer

	The refused layers' numbers, once per model, for triage.
	================
	*/
	function invalidLayer( actor: CharacterActor ) {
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
	missingClips

	A clip the model lacks played the rest pose (animation-pose.ts): each is
	reported once, naming the model, instead of failing the renderer.
	================
	*/
	function missingClips( actor: CharacterActor, pose: CharacterPose ) {
		for ( let clipIndex = 0, clipList = pose.takeMissingClips(); clipIndex < clipList.length; clipIndex++ ) {
			const clip = clipList[clipIndex]!;
			if ( degradations.length >= MAX_POSE_DEGRADATIONS ) return;
			const message = `Missing animation ${clip} on ${actor.model}`;
			degradations.push( { code: "animation-clip-missing", message } );
		}
	}

	/*
	================
	gpuRefusal

	A declined batch uses CPU palettes. Each model and reason is reported
	once, the reason first: an outfit's model name outgrows a log line. A
	development build throws for a model or pose the pass cannot run, but
	not for full tables (gpuTablesFull): there a crowd is only slower. A
	pass still compiling its pipelines refuses nothing (GPU_STARTING).
	================
	*/
	function gpuRefusal( model: string, reason: string ) {
		if ( reason === GPU_STARTING ) return;
		const key = model + ": " + reason;
		if ( reportedRefusals.has( key ) ) return;
		reportedRefusals.add( key );
		const message = `GPU skeleton pass refused a pose (${reason}) of ${model}`;
		if ( import.meta.env?.DEV && !gpuTablesFull( reason ) ) throw Error( message );
		if ( degradations.length >= MAX_POSE_DEGRADATIONS ) return;
		degradations.push( { code: "gpu-pose-refused", message } );
	}

	return {
		invalidLayer,
		missingClips,
		gpuRefusal,
		/*
		================
		take
		================
		*/
		take: (): Degradation[] => degradations.splice( 0 )
	};
}
