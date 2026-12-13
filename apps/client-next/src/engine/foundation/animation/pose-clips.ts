/*
===========================================================================

pose-clips.ts - the clips a pose can sample and what it knows of each

Owns a pose's clip catalogue: clips by name, which ones carry a single
track per node/path (a direct pass may sample them), why the GPU skeleton
pass cannot sample a clip, and the missing clip names to report. The
caller owns validation and binding; a registered clip adds sampling
metadata without changing skeleton storage, selected layers or revisions.

A clip the model lacks plays the rest pose and is recorded once for the
owner to report (take): one model's catalogue gap costs that motion,
never the renderer. Inference: the original plays no motion for an
animation it cannot find and keeps drawing.

===========================================================================
*/
import type { CharacterClip } from "@/engine/contracts/character";
import { gpuClipRefusal } from "./gpu-animation-plan";

// Distinct missing clip names one evaluator records: a model is one
// catalogue row, so a handful of names says everything about it.
export const MAX_MISSING_CLIPS = 8;

// Immutable clips can be registered by hundreds of poses. Keep animation
// eligibility on the clip. Missing names and the catalogue stay per pose.
type ClipFacts = { single: boolean; refusal: string | null; };

/*
================
singleTrack

Whether clip has at most one channel for each node/path.
================
*/
function singleTrack( clip: CharacterClip ): boolean {
	const paths = new Set<string>();
	for ( const channel of clip.channels ) {
		const key = channel.node + ":" + channel.path;
		if ( paths.has( key ) ) return false;
		paths.add( key );
	}
	return true;
}

/*
================
createPoseClips

markAnimated hears every node a registered clip animates.
================
*/
export function createPoseClips(
	markAnimated: ( node: number ) => void,
	eligibility = new WeakMap<CharacterClip, ClipFacts>()
) {
	const clips = new Map<string, CharacterClip>();
	const singleTrackClips = new Set<CharacterClip>(), refusals = new Map<CharacterClip, string>();
	const missing = new Set<string>(), unreported: string[] = [];
	return {
		refusals: refusals as ReadonlyMap<CharacterClip, string>,
		size: () => clips.size,
		get: ( name: string ) => clips.get( name ),
		isSingleTrack: ( clip: CharacterClip ) => singleTrackClips.has( clip ),
		/*
		================
		register
		================
		*/
		register( clip: CharacterClip ) {
			for ( const channel of clip.channels ) markAnimated( channel.node );
			clips.set( clip.name, clip );
			let facts = eligibility.get( clip );
			if ( !facts ) {
				facts = { single: singleTrack( clip ), refusal: gpuClipRefusal( clip ) };
				eligibility.set( clip, facts );
			}
			if ( facts.single ) singleTrackClips.add( clip );
			const refusal = facts.refusal;
			if ( refusal ) refusals.set( clip, refusal );
			else refusals.delete( clip );
		},
		/*
		================
		noteMissing

		Records a clip name the model lacks, once, up to MAX_MISSING_CLIPS.
		================
		*/
		noteMissing( name: string ) {
			if ( !name || missing.has( name ) || missing.size >= MAX_MISSING_CLIPS ) return;
			missing.add( name );
			unreported.push( name );
		},
		/*
		================
		take

		The missing names recorded since the last take.
		================
		*/
		take: (): string[] => unreported.splice( 0 )
	};
}
