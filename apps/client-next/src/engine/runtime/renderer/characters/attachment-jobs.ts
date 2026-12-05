/*
===========================================================================

attachment-jobs.ts - an attached actor's GPU socket job

Owns how one placement is recorded as a socket job (gpu-sockets.ts), so
the GPU composes an attached actor from this frame's bones: the job's
holder and socket node, the attachment's steps after the socket (the
saddle flip, the native column flip, cleared rotation and holder-axis
offset, or a plain offset along the basis), and the placement's steps
after the composition (normalized basis, producer basis, effect
rotation, the native-bsr flip and the actor's scale). Each step is the
right or post factor of the CPU step it mirrors (attachment-basis.ts; a
"bsr" basis, bsr-particle-transform.ts factor). A root with a fixed
facing stays on the CPU: its job is dropped.

===========================================================================
*/
import type { ActorScene } from "./actor-scene";
import type { CharacterActor } from "@/engine/contracts/character";
import { SOCKET_FLAG_CLEAR, SOCKET_FLAG_DELTA, SOCKET_FLAG_NORMALIZE } from "@/engine/foundation/rendering/socket-jobs";
import type { CharacterPoses } from "./character-poses";
import { createBsrAttachments } from "@/engine/foundation/animation/bsr-particle-transform";
import { NO_SOCKET_NODE, type GpuSockets } from "./gpu-sockets";
import {
	columnFlip,
	effectFactor,
	MATRIX_FLOATS,
	offsetFactor,
	RY_PI_COLUMNS,
	SADDLE_BONE,
	SADDLE_COLUMNS,
	scaleFactor,
	SZ_COLUMNS
} from "./attachment-basis";

// A job that is not recorded.
export const NO_JOB = -1;
// The column flips as right factors.
const RY_PI_FACTOR = columnFlip( RY_PI_COLUMNS );
const SZ_FACTOR = columnFlip( SZ_COLUMNS );
const SADDLE_FACTOR = columnFlip( SADDLE_COLUMNS );

/*
================
JobSite

A socket job's actors and its holder's matrix (record).
================
*/
export type JobSite = { actor: CharacterActor; owner: CharacterActor; holder: CharacterActor; parent: Float32Array; };

/*
================
JobPorts

The owners a job is recorded through.
================
*/
export type JobPorts = { poses: CharacterPoses; sockets: GpuSockets; scene: ActorScene; };

/*
================
createAttachmentJobs
================
*/
export function createAttachmentJobs( ports: JobPorts ) {
	const { poses, sockets, scene } = ports;
	// Scratch right and post factors; the job copies each as it is given.
	const factor = new Float32Array( MATRIX_FLOATS ), bsr = createBsrAttachments();

	/*
	================
	record

	The GPU job of actor's composition parent x socket, or NO_JOB when
	neither the socket's bone is GPU-sampled nor the holder is a job. A
	root attachment's socket is the identity; a fixed facing replaces a
	job holder's rotation, which the GPU does not do.
	================
	*/
	function record( site: JobSite, cache: Map<number, Float32Array> ): number {
		const { actor, owner, holder, parent } = site;
		const attachment = actor.attachment, pose = poses.poseFor( holder );
		const name = attachment?.bone ?? SADDLE_BONE;
		const node = attachment?.root || !pose ? NO_SOCKET_NODE : sockets.gpuNode( pose, name );
		const compound = node !== NO_SOCKET_NODE && attachment?.basis === "compound";
		scene.attached( cache, actor, node );
		const job = sockets.attach( {
			actor,
			owner,
			holder,
			node,
			compound: compound ? pose!.compoundRight( node ) : null,
			parent
		}, cache );
		if ( job === NO_JOB || !attachment?.root || attachment.facing === undefined ) return job;
		sockets.drop( actor );
		return NO_JOB;
	}

	/*
	================
	attach

	The attachment's steps after the socket on job: a "bsr" basis takes
	its placement as one right factor (the SOX and equipment emitters on
	a weapon's socket, AEC870); native takes its column
	flip, optional cleared rotation and holder-axis offset; any other
	basis moves along its own basis.
	================
	*/
	function attach( job: number, actor: CharacterActor, owner: CharacterActor, saddled: boolean ) {
		if ( saddled ) sockets.right( job, SADDLE_FACTOR );
		const attachment = actor.attachment;
		if ( !attachment ) return;
		if ( attachment.basis === "bsr" ) {
			sockets.right( job, bsr.factor( factor, attachment, owner.scale ) );
			return;
		}
		if ( attachment.basis !== "native" && attachment.basis !== "native-bsr" ) {
			sockets.right( job, offsetFactor( attachment.offset, factor ) );
			return;
		}
		sockets.right( job, attachment.root ? RY_PI_FACTOR : SZ_FACTOR );
		if ( attachment.keepRotation === false && !attachment.root ) sockets.flag( job, SOCKET_FLAG_CLEAR );
		const [x, y, z] = attachment.offset, scale = owner.scale;
		sockets.flag( job, SOCKET_FLAG_DELTA );
		sockets.delta( job, -x * scale, y * scale, -z * scale );
	}

	/*
	================
	place

	The placement's steps after the composition on job: normalized basis,
	the producer's basis, its effect rotation, the native-bsr flip and the
	actor's scale, in that order (actor-transforms.ts transformFor).
	================
	*/
	function place( job: number, actor: CharacterActor ) {
		if ( actor.absoluteEffectScale && actor.attachment ) sockets.flag( job, SOCKET_FLAG_NORMALIZE );
		if ( actor.effectBasis ) sockets.basis( job, actor.effectBasis );
		if ( actor.effectRotation ) sockets.post( job, effectFactor( actor.effectRotation, factor ) );
		if ( actor.attachment?.basis === "native-bsr" ) sockets.post( job, RY_PI_FACTOR );
		sockets.post( job, scaleFactor( actor.scale, factor ) );
	}

	return { record, attach, place };
}

export type AttachmentJobs = ReturnType<typeof createAttachmentJobs>;
