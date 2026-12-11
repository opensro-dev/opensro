/*
===========================================================================

actor-transforms.ts - where each actor is drawn: placement, mounts and
attachments

Owns the composition of an actor's world matrix: its own placement, or
its owner's matrix times the holder's socket and the attachment's basis
and offset (8D6880), then the producer's effect basis, rotation and scale.
The matrix steps themselves are attachment-basis.ts's, and recording the
GPU socket job that mirrors them is attachment-jobs.ts's. A frame caches
each actor's matrix by gid; a chain longer than MAX_ATTACHMENT_DEPTH or a
cycle throws. Socket lookups go through the GPU socket owner
(gpu-sockets.ts): a GPU-sampled holder answers from its read-back bones.
An attached actor whose kept job still holds (attachment-descriptors.ts)
is not composed on the CPU at all: its job is replayed and its placement
is the world the GPU composed (replayAttached).

===========================================================================
*/
import type { ActorScene } from "./actor-scene";
import type { CharacterActor } from "@/engine/contracts/character";
import { multiply } from "@/engine/foundation/math/pose-math";
import { createBsrAttachments } from "@/engine/foundation/animation/bsr-particle-transform";
import { identity, placementInto } from "@/engine/foundation/rendering/world-math";
import type { CharacterPoses } from "./character-poses";
import type { GpuSockets } from "./gpu-sockets";
import { createAttachmentJobs, NO_JOB, type JobSite } from "./attachment-jobs";
import {
	determinant3,
	facedMatrix,
	MATRIX_FLOATS,
	nativeAttachmentOffset,
	negateColumns,
	normalizeBasis,
	offsetAlongBasis,
	rotatedEffect,
	RY_PI_COLUMNS,
	SADDLE_BONE,
	SADDLE_COLUMNS,
	scaleBasis,
	setBasis,
	TRANSLATION
} from "./attachment-basis";

// The longest owner chain an actor may follow.
const MAX_ATTACHMENT_DEPTH = 8;

type Rows = ReadonlyMap<number, CharacterActor>;
/*
================
ReplaySite / Follow

The replay request (replayAttached); a placement query's rows, origin,
frame cache and owner chain.
================
*/
type ReplaySite = JobSite & { parented: boolean; };
type Follow = {
	rows: Rows;
	origin: number;
	cache: Map<number, Float32Array>;
	chain: Set<number> | undefined;
};

/*
================
createActorTransforms
================
*/
export function createActorTransforms( poses: CharacterPoses, sockets: GpuSockets, scene: ActorScene ) {
	// One gid index per frame, not one per query: a frame's socket, matrix
	// and localMatrix queries pass the same rows array (the orbs lane reuses
	// one, footsteps share the frame's actors), so the index is rebuilt only
	// when the array identity changes.
	let indexedRows: readonly CharacterActor[] | null = null;
	let indexedByGid: Map<number, CharacterActor> | null = null;
	const jobs = createAttachmentJobs( { poses, sockets, scene } ), bsr = createBsrAttachments();
	// One retained matrix per gid, rewritten every frame: every consumer
	// of a frame's matrix copies it out the same frame (instance rows,
	// socket job records, the scene's slot words, particle births), and
	// the replayed matrices (gpu-sockets.ts desc.world) never pass
	// through here. Allocating a placement per actor per frame was a
	// top heap line of every crowd window. A new frame's cache sweeps
	// the matrices of gids its rows no longer hold. Only the prepare
	// frame's own cache (beginFrame) is retained: a query's matrix
	// (matrix, socket, label points) goes to a caller that may hold it,
	// so it stays a fresh array.
	const retained = new Map<number, Float32Array>();
	let frameCache: Map<number, Float32Array> | null = null;
	// placementInto's region-offset scratch: filled and read inside one
	// call, so one pair of words serves every placement this owner writes.
	const offsetWords: [number, number] = [ 0, 0 ];
	let retainedCache: Map<number, Float32Array> | null = null;

	/*
	================
	retainedMatrix

	gid's retained matrix, created on first use, under the prepare
	frame's cache; any other cache gets a fresh array. The sweep runs on
	the first call under a new frame cache; a gid its rows lack is
	dropped, which costs a later allocation, never a wrong word.
	================
	*/
	function retainedMatrix( gid: number, rows: Rows, cache: Map<number, Float32Array> ): Float32Array {
		if ( cache !== frameCache ) return new Float32Array( MATRIX_FLOATS );
		if ( cache !== retainedCache ) {
			retainedCache = cache;
			for ( const held of retained.keys() ) if ( !rows.has( held ) ) retained.delete( held );
		}
		let matrix = retained.get( gid );
		if ( !matrix ) {
			matrix = new Float32Array( MATRIX_FLOATS );
			retained.set( gid, matrix );
		}
		return matrix;
	}

	// Scratch: the native offset's holder axes, an effect turn, and the
	// socket of a root attachment (the identity; only ever read).
	const axes = new Float32Array( TRANSLATION ), turn = new Float32Array( MATRIX_FLOATS );
	const rootSocket = identity();
	// holderSocket's answer, refilled per call: attachedTransform reads
	// it before anything else can ask.
	const socketAnswer: { holder: CharacterActor | null; socket: Float32Array | null; } = {
		holder: null,
		socket: null
	};
	// The replay request, refilled per attached actor (replayAttached), and
	// the placement query transformFor hands it.
	let replaySite: ReplaySite | null = null;
	const follow: Follow = { rows: new Map(), origin: 0, cache: new Map(), chain: undefined };

	/*
	================
	socketOf

	holder's socket for actor's attachment (or a rider's saddle), or null
	when the bone is missing.
	================
	*/
	function socketOf( actor: CharacterActor, holder: CharacterActor ): Float32Array | null {
		if ( actor.attachment?.root ) return rootSocket;
		return holderBone( holder, actor.attachment?.bone ?? SADDLE_BONE, actor.attachment?.basis === "compound" );
	}

	/*
	================
	holderBone

	holder's socket name through the GPU socket owner, or null when its
	pose or the bone is missing.
	================
	*/
	function holderBone( holder: CharacterActor, name: string, compound: boolean ): Float32Array | null {
		const pose = poses.poseFor( holder );
		return pose ? sockets.socket( holder, pose, name, compound ) : null;
	}

	/*
	================
	holderSocket

	The actor an attached actor or rider follows, and that holder's socket
	(null when the bone is missing). 8D6880: a missing bone retries on the
	mount, otherwise the root orientation is kept and the actor is still
	drawn. 8D4020 does the same keep-the-owner-matrix step.
	CRTSocket_UpdateOrdinaryMatrices (AB68C0) copies the parent matrix; it
	does not drop the child.
	================
	*/
	function holderSocket( actor: CharacterActor, owner: CharacterActor, rows: Rows ) {
		let holder = owner;
		// A ground effect of a rider stands at the ride's root, not the
		// saddle; it follows the character again once dismounted.
		if ( actor.attachment?.ground && owner.mountedOn !== undefined ) holder = rows.get( owner.mountedOn ) ?? owner;
		const socket = socketOf( actor, holder );
		const retry = !socket && actor.attachment && !actor.attachment.root && holder.mountedOn !== undefined;
		const mount = retry ? rows.get( holder.mountedOn! ) : undefined;
		const mountSocket = mount ?
			holderBone( mount, actor.attachment!.bone, actor.attachment!.basis === "compound" ) :
			null;
		if ( mount && mountSocket ) {
			socketAnswer.holder = mount;
			socketAnswer.socket = mountSocket;
			return socketAnswer;
		}
		socketAnswer.holder = holder;
		socketAnswer.socket = socket;
		return socketAnswer;
	}

	/*
	================
	attachmentOffset

	matrix (parent x socket) with the attachment's basis and offset; a "bsr"
	basis places it again from parent and socket, into matrix.
	================
	*/
	function attachmentOffset(
		matrix: Float32Array,
		parent: Float32Array,
		socket: Float32Array,
		actor: CharacterActor,
		owner: CharacterActor
	): Float32Array {
		const attachment = actor.attachment;
		if ( !attachment ) return matrix;
		if ( attachment.basis === "bsr" ) return bsr.place( matrix, parent, socket, attachment, owner.scale );
		if ( attachment.basis === "native" || attachment.basis === "native-bsr" ) {
			nativeAttachmentOffset( matrix, parent, attachment, owner.scale, axes );
		} else offsetAlongBasis( matrix, attachment.offset );
		return matrix;
	}

	/*
	================
	attachedTransform

	The matrix of an actor that follows an owner: the owner's own transform,
	its socket, and the attachment's basis and offset. Null when the holder
	has no transform this frame.
	================
	*/
	function attachedTransform(
		actor: CharacterActor,
		owner: CharacterActor,
		rows: Rows,
		origin: number,
		cache: Map<number, Float32Array>,
		chain: Set<number>
	): Float32Array | null {
		// holderSocket always names a holder (the owner, or its mount on
		// the retry); only the socket may be missing.
		const { holder: foundHolder, socket: found } = holderSocket( actor, owner, rows );
		const holder = foundHolder!;
		// A bare rider sits on the mount's saddle in the mount's resource
		// space, which carries the import adapter Sx(-1) (character.ts
		// __gltf_left_handed__); the rider's own body applies it again.
		// Cancel it once, as the native basis does for named sockets, or the
		// rider is mirrored and culled inside out. A missing saddle keeps the
		// plain root (identity), which has no adapter to cancel. Only an
		// improper socket carries the adapter; a proper one (a model built
		// without the import root) has nothing to cancel.
		const saddled = !actor.attachment && !!found && determinant3( found ) < 0;
		const socket = found ?? identity();
		const owned = transformFor( holder, rows, origin, cache, chain );
		if ( !owned ) return null;
		// A root attachment with a fixed facing keeps its owner's position and
		// scale, not its rotation: 8D5440 copies the caster's matrix at spawn.
		const facing = actor.attachment?.root ? actor.attachment.facing : undefined;
		const parent = facing === undefined ? owned : facedMatrix( owned, facing );
		const matrix = retainedMatrix( actor.gid, rows, cache );
		multiply( parent, socket, matrix );
		if ( saddled ) negateColumns( matrix, SADDLE_COLUMNS );
		const job = jobs.record( { actor, owner, holder, parent }, cache );
		if ( job !== NO_JOB ) jobs.attach( job, actor, owner, saddled );
		return attachmentOffset( matrix, parent, socket, actor, owner );
	}

	/*
	================
	replayAttached

	actor's placement from its kept GPU job (gpu-sockets.ts replay): the
	holder's own matrix is still composed (a root placement, or a job's
	replayed world), but no socket is resolved and no attachment step runs.
	Null when the job must be built again this frame.
	================
	*/
	function replayAttached( actor: CharacterActor, ownerId: number, query: Follow ): Float32Array | null {
		// The holder's placement below refills the query: read it first.
		const { rows, origin, cache } = query, owner = rows.get( ownerId );
		const holder = owner ? sockets.retainedHolder( actor, cache, rows ) : null;
		if ( !owner || !holder ) return null;
		const chain = query.chain ?? new Set<number>();
		chain.add( actor.gid );
		const owned = transformFor( holder, rows, origin, cache, chain );
		if ( !owned ) return null;
		const facing = actor.attachment?.root ? actor.attachment.facing : undefined;
		const parent = facing === undefined ? owned : facedMatrix( owned, facing );
		replaySite ??= { actor, owner, holder, parented: false, parent };
		replaySite.actor = actor;
		replaySite.owner = owner;
		replaySite.holder = holder;
		replaySite.parent = parent;
		return sockets.replay( replaySite, cache );
	}

	/*
	================
	ownedTransform

	The matrix of an actor that follows ownerId, or null when that owner
	left this frame: native deco and CRT updates run on a live object, and
	there is no matrix to inherit.
	================
	*/
	function ownedTransform(
		actor: CharacterActor,
		ownerId: number,
		rows: Rows,
		origin: number,
		cache: Map<number, Float32Array>,
		chain: Set<number> | undefined
	): Float32Array | null {
		const owner = rows.get( ownerId );
		if ( !owner ) return null;
		// Roots and frame-cache hits do not traverse a hierarchy. Allocate
		// cycle tracking only when this query actually follows an owner.
		const followed = chain ?? new Set<number>();
		followed.add( actor.gid );
		return attachedTransform( actor, owner, rows, origin, cache, followed );
	}

	/*
	================
	transformFor

	Composes mount and attachment transforms before applying the actor
	placement.
	================
	*/
	function transformFor(
		actor: CharacterActor,
		rows: Rows,
		origin: number,
		cache: Map<number, Float32Array>,
		chain?: Set<number>
	): Float32Array | null {
		const cached = cache.get( actor.gid );
		if ( cached ) return cached;
		if ( chain && (chain.has( actor.gid ) || chain.size >= MAX_ATTACHMENT_DEPTH) ) {
			throw new Error( "Cyclic or excessive character attachment" );
		}
		const ownerId = actor.attachment?.gid ?? actor.mountedOn;
		// 777F60 binds a ride without resolving its vehicle, and 85E000 falls
		// back to the rider when 85D870 finds none: a rider whose vehicle has
		// no drawn row (not spawned yet, or its model still loading) stands
		// on its own placement instead of vanishing until the vehicle draws.
		const rider = !actor.attachment && actor.mountedOn !== undefined;
		const follows = ownerId !== undefined && !(rider && !rows.has( ownerId ));
		// Animated worn handles have their own draw rows. Compose their CPU
		// placement against the current owner even when a GPU socket job is
		// available. A previous readback can pin the fallback row at the
		// equip position while the owner moves (#6118).
		const wornHandle = actor.shadowAttachment && actor.attachment?.basis === "compound";
		// A kept GPU job's world is the final placement: no step below runs.
		follow.rows = rows;
		follow.origin = origin;
		follow.cache = cache;
		follow.chain = chain;
		const replayed = follows && !wornHandle ? replayAttached( actor, ownerId!, follow ) : null;
		if ( replayed ) {
			cache.set( actor.gid, replayed );
			scene.placed( cache, actor, replayed, sockets.jobOf( actor, cache ) );
			return replayed;
		}
		// An attached actor takes its owner's matrix; its own placement
		// would only be allocated, calculated and immediately discarded.
		let matrix: Float32Array | null;
		if ( follows ) {
			matrix = ownedTransform( actor, ownerId!, rows, origin, cache, chain );
		} else {
			matrix = retainedMatrix( actor.gid, rows, cache );
			placementInto(
				matrix,
				offsetWords,
				actor.pose.regionId,
				origin,
				actor.pose.x,
				actor.pose.y,
				actor.pose.z,
				actor.pose.yaw
			);
		}
		if ( !matrix ) return null;
		if ( actor.absoluteEffectScale && actor.attachment ) normalizeBasis( matrix );
		// The producer states the exact world basis for this model's own
		// space: native for an .efp program, importedModelBasis for a mesh.
		if ( actor.effectBasis ) setBasis( matrix, actor.effectBasis );
		if ( actor.effectRotation ) matrix = rotatedEffect( matrix, actor.effectRotation, turn );
		// 8D9EC0 rotates a stage object in its native space (Rotation x
		// Attach). An imported mesh then leaves native space for its own
		// Ry(PI) model space: M = holder x rotation x Ry(PI).
		if ( actor.attachment?.basis === "native-bsr" ) negateColumns( matrix, RY_PI_COLUMNS );
		scaleBasis( matrix, actor.scale );
		const job = follows ? sockets.jobOf( actor, cache ) : NO_JOB;
		if ( job !== NO_JOB ) jobs.place( job, actor );
		cache.set( actor.gid, matrix );
		scene.placed( cache, actor, matrix, job );
		return matrix;
	}

	return {
		transformFor,
		/*
		================
		beginFrame

		cache is the prepare frame's transform cache: the one whose
		matrices are retained and rewritten frame to frame.
		================
		*/
		beginFrame( cache: Map<number, Float32Array> ) {
			frameCache = cache;
		},
		/*
		================
		bone

		holder's socket name (no compound basis), or null (holderBone).
		================
		*/
		bone: ( holder: CharacterActor, name: string ): Float32Array | null => holderBone( holder, name, false ),
		/*
		================
		actorIndex

		The gid index of rows, rebuilt only when the array identity changes.
		================
		*/
		actorIndex( rows: readonly CharacterActor[] ) {
			if ( rows !== indexedRows ) {
				indexedRows = rows;
				indexedByGid = new Map( rows.map( actor => [ actor.gid, actor ] ) );
			}
			return indexedByGid!;
		}
	};
}

export type ActorTransforms = ReturnType<typeof createActorTransforms>;
