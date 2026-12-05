/*
===========================================================================

actor-transforms.ts - where each actor is drawn: placement, mounts and
attachments

Owns the composition of an actor's world matrix: its own placement, or
its owner's matrix times the holder's socket and the attachment's basis
and offset (8D6880), then the producer's effect basis, rotation and scale.
A frame caches each actor's matrix by gid; a chain longer than
MAX_ATTACHMENT_DEPTH or a cycle throws. Socket lookups go through the
GPU socket owner (gpu-sockets.ts): a GPU-sampled holder answers from its
read-back bones, and the frame's placements record the socket jobs that
compose its attached actors on the GPU from this frame's bones. An
attached actor whose kept job still holds (attachment-descriptors.ts)
is not composed on the CPU at all: its job is replayed and its placement
is the world the GPU composed (replayAttached).

===========================================================================
*/
import type { ActorScene } from "./actor-scene";
import type { CharacterActor } from "@/engine/contracts/character";
import type { Radians } from "@/engine/foundation/math/angles";
import { multiply } from "@/engine/foundation/math/pose-math";
import { hypot3 } from "@/engine/foundation/math/hypot";
import { bsrParticleAttachment } from "@/engine/foundation/animation/bsr-particle-transform";
import { identity, nativeModelOffset, placement } from "@/engine/foundation/rendering/world-math";
import { SOCKET_FLAG_CLEAR, SOCKET_FLAG_DELTA, SOCKET_FLAG_NORMALIZE } from "@/engine/foundation/rendering/socket-jobs";
import type { CharacterPoses } from "./character-poses";
import { NO_SOCKET_NODE, type GpuSockets } from "./gpu-sockets";

// The longest owner chain an actor may follow.
const MAX_ATTACHMENT_DEPTH = 8;
// A 4x4 matrix: its floats, a column's stride, the basis size, and where
// the translation and the basis's last word sit.
const MATRIX_FLOATS = 16;
const COLUMN = 4;
const BASIS = 3;
const TRANSLATION = 12;
// A rider's socket on its mount when the attachment names no bone.
const SADDLE_BONE = "saddle";
// The columns an imported model's Ry(PI) flips (X and Z), and the one a
// named socket's trailing Sz flips.
const RY_PI_COLUMNS = [ 0, 2 ] as const;
const SZ_COLUMNS = [ 2 ] as const;
// The rider's saddle flip (its socket's X column).
const SADDLE_COLUMNS = [ 0 ] as const;
// The column flips and the uniform scale as right factors, for a GPU job.
const RY_PI_FACTOR = columnFlip( RY_PI_COLUMNS );
const SZ_FACTOR = columnFlip( SZ_COLUMNS );
const SADDLE_FACTOR = columnFlip( SADDLE_COLUMNS );
// A job that is not recorded.
const NO_JOB = -1;

type Attachment = NonNullable<CharacterActor["attachment"]>;
/*
================
JobSite / ReplaySite / Follow

A socket job's actors and its holder's matrix (recordJob); the replay
request (replayAttached); a placement query's rows, origin, frame cache
and owner chain.
================
*/
type JobSite = { actor: CharacterActor; owner: CharacterActor; holder: CharacterActor; parent: Float32Array; };
type ReplaySite = JobSite & { parented: boolean; };
type Follow = {
	rows: ReadonlyMap<number, CharacterActor>;
	origin: number;
	cache: Map<number, Float32Array>;
	chain: Set<number> | undefined;
};
type Rows = ReadonlyMap<number, CharacterActor>;

/*
================
columnFlip

The right factor that negates columns' basis words: matrix x columnFlip
is negateColumns( matrix, columns ).
================
*/
function columnFlip( columns: readonly number[] ): Float32Array {
	const factor = identity();
	for ( const c of columns ) factor[c * COLUMN + c] = -1;
	return factor;
}

/*
================
scaleFactor

The right factor of a uniform basis scale (translation kept), in out.
================
*/
function scaleFactor( scale: number, out: Float32Array ): Float32Array {
	out.fill( 0 );
	for ( let c = 0; c < BASIS; c++ ) out[c * COLUMN + c] = scale;
	out[MATRIX_FLOATS - 1] = 1;
	return out;
}

/*
================
offsetFactor

The right factor that moves a matrix along its own basis by offset, in
out: matrix x offsetFactor is offsetAlongBasis( matrix, offset ).
================
*/
function offsetFactor( offset: readonly number[], out: Float32Array ): Float32Array {
	out.set( identity() );
	for ( let n = 0; n < BASIS; n++ ) out[TRANSLATION + n] = offset[n]!;
	return out;
}

/*
================
effectFactor

The producer's single-axis effect rotation as a right factor.
================
*/
function effectFactor( rotation: NonNullable<CharacterActor["effectRotation"]> ): Float32Array {
	return rotatedEffect( identity(), rotation );
}

/*
================
determinant3

The determinant of a column-major 4x4 matrix's upper 3x3 (its basis).
================
*/
function determinant3( m: ArrayLike<number> ) {
	return m[0]! * (m[5]! * m[10]! - m[9]! * m[6]!) - m[4]! * (m[1]! * m[10]! - m[9]! * m[2]!) +
		m[8]! * (m[1]! * m[6]! - m[5]! * m[2]!);
}

/*
================
facedMatrix

The owner matrix with its rotation replaced by a yaw (placement's axes),
keeping each basis column's length and the translation.
================
*/
function facedMatrix( owner: Float32Array, yaw: Radians ): Float32Array {
	const faced = placement( 0, 0, owner[TRANSLATION]!, owner[TRANSLATION + 1]!, owner[TRANSLATION + 2]!, yaw );
	for ( let column = 0; column < BASIS; column++ ) {
		const at = column * COLUMN, length = hypot3( owner[at]!, owner[at + 1]!, owner[at + 2]! );
		faced[at] = faced[at]! * length;
		faced[at + 1] = faced[at + 1]! * length;
		faced[at + 2] = faced[at + 2]! * length;
	}
	return faced;
}

/*
================
negateColumns

Negates the basis words of columns of matrix.
================
*/
function negateColumns( matrix: Float32Array, columns: readonly number[] ) {
	for ( const c of columns ) {
		for ( let n = 0; n < BASIS; n++ ) matrix[c * COLUMN + n] = -matrix[c * COLUMN + n]!;
	}
}

/*
================
clearRotation

An identity basis over matrix, its position kept.
================
*/
function clearRotation( matrix: Float32Array ) {
	for ( let c = 0; c < BASIS; c++ ) {
		for ( let n = 0; n < BASIS; n++ ) matrix[c * COLUMN + n] = c === n ? 1 : 0;
	}
}

/*
================
unitColumn

Column c of parent as a unit vector times scale into axes; a zero column
stays zero.
================
*/
function unitColumn( parent: Float32Array, c: number, scale: number, axes: Float32Array ) {
	const size = hypot3( parent[c * COLUMN]!, parent[c * COLUMN + 1]!, parent[c * COLUMN + 2]! );
	if ( !size ) return;
	for ( let n = 0; n < BASIS; n++ ) axes[c * COLUMN + n] = parent[c * COLUMN + n]! / size * scale;
}

/*
================
nativeAttachmentOffset

Turns matrix (parent x socket) into the 8D6880 holder matrix in native
space, then adds the attachment offset rotated by the holder matrix.
================
*/
function nativeAttachmentOffset( matrix: Float32Array, parent: Float32Array, attachment: Attachment, scale: number ) {
	const [x, y, z] = attachment.offset;
	// The 8D6880 holder matrix in native space. An imported model's space is
	// Ry(PI) of native (exportGlb convPos mirrors Z, the loader's
	// __gltf_left_handed__ root adds Sx), so its root is placement x Ry(PI)
	// and a named socket is Ry(PI) x bone x Sz: undo the Ry(PI) for a root,
	// the trailing Sz for a bone. An .efp program draws native coordinates
	// through this matrix as is; an imported mesh takes Ry(PI) once more
	// after the authored rotation (transformFor).
	negateColumns( matrix, attachment.root ? RY_PI_COLUMNS : SZ_COLUMNS );
	// 8D6AFF: binding +0x08 == 0 (an '@Bone' token) writes an identity
	// rotation over bone x root and keeps the position.
	if ( attachment.keepRotation === false && !attachment.root ) clearRotation( matrix );
	// 8D6880 rotates the offset by the holder matrix, separately from bone
	// orientation, using character height scale C0.
	const axes = new Float32Array( TRANSLATION );
	for ( let c = 0; c < BASIS; c++ ) unitColumn( parent, c, scale, axes );
	const delta = nativeModelOffset( axes, [ x, y, z ] );
	for ( let n = 0; n < BASIS; n++ ) matrix[TRANSLATION + n]! += delta[n]!;
}

/*
================
offsetAlongBasis

Moves matrix's translation by offset along its own basis.
================
*/
function offsetAlongBasis( matrix: Float32Array, offset: readonly number[] ) {
	const [x, y, z] = offset;
	for ( let n = 0; n < BASIS; n++ ) {
		matrix[TRANSLATION + n]! += matrix[n]! * x! + matrix[COLUMN + n]! * y! + matrix[2 * COLUMN + n]! * z!;
	}
}

/*
================
rotatedEffect

matrix x the producer's single-axis effect rotation, as a new matrix.
================
*/
function rotatedEffect( matrix: Float32Array, rotation: NonNullable<CharacterActor["effectRotation"]> ): Float32Array {
	const { axis, angle } = rotation,
		c = Math.fround( Math.cos( angle ) ),
		s = Math.fround( Math.sin( angle ) ),
		local = identity();
	if ( axis === "z" ) {
		local[0] = c;
		local[1] = s;
		local[4] = -s;
		local[5] = c;
	} else if ( axis === "y" ) {
		local[0] = c;
		local[2] = s;
		local[8] = -s;
		local[10] = c;
	} else {
		local[5] = c;
		local[6] = s;
		local[9] = -s;
		local[10] = c;
	}
	const out = new Float32Array( MATRIX_FLOATS );
	multiply( matrix, local, out );
	return out;
}

/*
================
normalizeBasis

Each basis column of matrix at unit length; a zero column stays zero.
================
*/
function normalizeBasis( matrix: Float32Array ) {
	for ( let c = 0; c < BASIS; c++ ) unitColumn( matrix, c, 1, matrix );
}

/*
================
setBasis

matrix's basis replaced by the producer's column-major 3x3 basis.
================
*/
function setBasis( matrix: Float32Array, basis: ArrayLike<number> ) {
	for ( let c = 0; c < BASIS; c++ ) {
		for ( let r = 0; r < BASIS; r++ ) matrix[c * COLUMN + r] = basis[c * BASIS + r]!;
	}
}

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
	// Scratch right factors for a job; the job copies them.
	const factor = new Float32Array( MATRIX_FLOATS );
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
		if ( actor.attachment?.root ) return identity();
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
	recordJob

	The GPU job of actor's composition parent x socket, or NO_JOB when
	neither the socket's bone is GPU-sampled nor the holder is a job. A
	root attachment's socket is the identity; a fixed facing replaces a
	job holder's rotation, which the GPU does not do.
	================
	*/
	function recordJob( site: JobSite, cache: Map<number, Float32Array> ): number {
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
	jobAttachment

	The attachment's steps after the socket on job: a "bsr" basis builds
	its matrix on the CPU (the job is dropped); native takes its column
	flip, optional cleared rotation and holder-axis offset; any other
	basis moves along its own basis.
	================
	*/
	function jobAttachment( job: number, actor: CharacterActor, owner: CharacterActor, saddled: boolean ) {
		if ( saddled ) sockets.right( job, SADDLE_FACTOR );
		const attachment = actor.attachment;
		if ( !attachment ) return;
		if ( attachment.basis === "bsr" ) {
			sockets.drop( actor );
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
	jobPlacement

	transformFor's steps after the composition on job: normalized basis,
	the producer's basis, its effect rotation, the native-bsr flip and the
	actor's scale, in that order.
	================
	*/
	function jobPlacement( job: number, actor: CharacterActor ) {
		if ( actor.absoluteEffectScale && actor.attachment ) sockets.flag( job, SOCKET_FLAG_NORMALIZE );
		if ( actor.effectBasis ) sockets.basis( job, actor.effectBasis );
		if ( actor.effectRotation ) sockets.post( job, effectFactor( actor.effectRotation ) );
		if ( actor.attachment?.basis === "native-bsr" ) sockets.post( job, RY_PI_FACTOR );
		sockets.post( job, scaleFactor( actor.scale, factor ) );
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
		if ( mount && mountSocket ) return { holder: mount, socket: mountSocket };
		return { holder, socket };
	}

	/*
	================
	attachmentOffset

	matrix (parent x socket) with the attachment's basis and offset; a "bsr"
	basis builds a new matrix.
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
		if ( attachment.basis === "bsr" ) {
			return bsrParticleAttachment(
				parent,
				socket,
				!!attachment.root,
				attachment.offset,
				owner.scale,
				attachment.modelScale ?? owner.scale,
				attachment.rotation
			);
		}
		if ( attachment.basis === "native" || attachment.basis === "native-bsr" ) {
			nativeAttachmentOffset( matrix, parent, attachment, owner.scale );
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
		const { holder, socket: found } = holderSocket( actor, owner, rows );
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
		const matrix = new Float32Array( MATRIX_FLOATS );
		multiply( parent, socket, matrix );
		if ( saddled ) negateColumns( matrix, SADDLE_COLUMNS );
		const job = recordJob( { actor, owner, holder, parent }, cache );
		if ( job !== NO_JOB ) jobAttachment( job, actor, owner, saddled );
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
		// A kept GPU job's world is the final placement: no step below runs.
		follow.rows = rows;
		follow.origin = origin;
		follow.cache = cache;
		follow.chain = chain;
		const replayed = follows ? replayAttached( actor, ownerId!, follow ) : null;
		if ( replayed ) {
			cache.set( actor.gid, replayed );
			scene.placed( cache, actor, replayed, sockets.jobOf( actor, cache ) );
			return replayed;
		}
		// An attached actor takes its owner's matrix; its own placement
		// would only be allocated, calculated and immediately discarded.
		let matrix = follows ?
			ownedTransform( actor, ownerId!, rows, origin, cache, chain ) :
			placement( actor.pose.regionId, origin, actor.pose.x, actor.pose.y, actor.pose.z, actor.pose.yaw );
		if ( !matrix ) return null;
		if ( actor.absoluteEffectScale && actor.attachment ) normalizeBasis( matrix );
		// The producer states the exact world basis for this model's own
		// space: native for an .efp program, importedModelBasis for a mesh.
		if ( actor.effectBasis ) setBasis( matrix, actor.effectBasis );
		if ( actor.effectRotation ) matrix = rotatedEffect( matrix, actor.effectRotation );
		// 8D9EC0 rotates a stage object in its native space (Rotation x
		// Attach). An imported mesh then leaves native space for its own
		// Ry(PI) model space: M = holder x rotation x Ry(PI).
		if ( actor.attachment?.basis === "native-bsr" ) negateColumns( matrix, RY_PI_COLUMNS );
		for ( let n = 0; n < TRANSLATION; n++ ) matrix[n]! *= actor.scale;
		const job = follows ? sockets.jobOf( actor, cache ) : NO_JOB;
		if ( job !== NO_JOB ) jobPlacement( job, actor );
		cache.set( actor.gid, matrix );
		scene.placed( cache, actor, matrix, job );
		return matrix;
	}

	return {
		transformFor,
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
