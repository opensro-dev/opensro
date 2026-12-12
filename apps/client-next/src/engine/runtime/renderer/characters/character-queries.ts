/*
===========================================================================

character-queries.ts - where an actor, a bone or a label is, between
frames

Answers the presentation's placement questions from the published actors
and their current poses: an actor's matrix through its mount and
attachment hierarchy, a bone's transform, a socket with a native
model-space offset (8D6880, 8D6330's mount/root fallback), and the screen
anchors of name labels. Queries resolve poses through the pose owner and
never advance a simulation clock.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
import { characterLabelHeight } from "@/engine/foundation/ui/character-labels";
import { type LabelPoints, pushLabelPoint } from "@/engine/foundation/ui/world-labels";
import { multiply } from "@/engine/foundation/math/pose-math";
import { writeRegionOffsetXZ } from "@/engine/foundation/world/world-space";
import { nativeModelOffset } from "@/engine/foundation/rendering/world-math";
import type { ActorPublication } from "./actor-publication";
import type { ActorTransforms } from "./actor-transforms";
import type { CharacterModels } from "./character-models";
import type { CharacterPoses } from "./character-poses";
import type { CharacterPose } from "./character-types";

// A matrix's floats and where it holds its translation.
const MATRIX_FLOATS = 16;
const TRANSLATION = 12;
// The bind bounds' top (characterBindBounds: [minX, minY, minZ, maxX, maxY, ...]).
const BOUNDS_TOP = 4;
// A clip-space point's words, and its w.
const CLIP_WORDS = 4;
const CLIP_W = 3;

type SocketBone = string | { name: string | null; fallback: "mount-root"; };
type Holder = { holder: CharacterActor; socket: Float32Array | null; };

/*
================
createCharacterQueries
================
*/
export function createCharacterQueries(
	publication: ActorPublication,
	models: CharacterModels,
	poses: CharacterPoses,
	transforms: ActorTransforms
) {
	// The projected label point, reused (labelAnchors).
	const clip = new Float64Array( CLIP_WORDS );
	// Both label consumers read a point immediately, before the next query.
	const pointWords: [number, number, number] = [ 0, 0, 0 ];
	const offset: [number, number] = [ 0, 0 ];
	const pointTransforms = new Map<number, Float32Array>();

	/*
	================
	labelPoint

	The world point an actor's name label sits at: its body's placement
	lifted by the label height. 85f57b: riding labels use the ride's
	height, not the rider's saddle. 85f58e: without a resolvable ride
	(85D870 null) the rider's own height and lift place it; a ride whose
	model is still loading has no height yet either.
	================
	*/
	function labelPoint(
		actor: CharacterActor,
		rows: ReadonlyMap<number, CharacterActor>,
		origin: number,
		cache: Map<number, Float32Array>
	): readonly [number, number, number] | null {
		const ride = actor.mountedOn !== undefined ? rows.get( actor.mountedOn ) : undefined;
		const rideResource = ride && models.get( ride.model );
		const body = rideResource ? ride! : actor;
		const resource = rideResource || models.get( actor.model );
		if ( !resource ) return null;
		const bounds = models.bindBoundsOf( resource.model );
		if ( !Number.isFinite( bounds[BOUNDS_TOP] ) ) return null;
		const label = { height: body.height, scale: body.scale, groundItem: actor.groundItem };
		const lift = characterLabelHeight( label, bounds[BOUNDS_TOP]!, !!rideResource );
		// A root's translation is independent of its yaw and scale. Match
		// placementInto's float stores before adding lift. Only a hierarchy
		// or effect needs the general socket and basis composition path.
		if ( body.mountedOn === undefined && !body.attachment && !body.effectRotation && !body.effectBasis ) {
			const pose = body.pose;
			writeRegionOffsetXZ( origin, pose.regionId, offset );
			pointWords[0] = Math.fround( pose.x + offset[0] );
			pointWords[1] = Math.fround( pose.y ) + lift;
			pointWords[2] = Math.fround( pose.z + offset[1] );
		} else {
			const matrix = transforms.transformFor( body, rows, origin, cache );
			if ( !matrix ) return null;
			pointWords[0] = matrix[TRANSLATION]!;
			pointWords[1] = matrix[TRANSLATION + 1]! + lift;
			pointWords[2] = matrix[TRANSLATION + 2]!;
		}
		return pointWords;
	}

	/*
	================
	project

	point through view into clip; false when it is behind the camera or
	outside the view volume.
	================
	*/
	function project( view: Float32Array, point: readonly [number, number, number] ): boolean {
		const [x, y, z] = point;
		for ( let n = 0; n < CLIP_WORDS; n++ ) {
			clip[n] = view[n]! * x + view[4 + n]! * y + view[8 + n]! * z + view[12 + n]!;
		}
		const w = clip[CLIP_W]!;
		if ( w <= 0 || clip[2]! < 0 || clip[2]! > w ) return false;
		return Math.abs( clip[0]! ) <= w && Math.abs( clip[1]! ) <= w;
	}

	/*
	================
	mountSocket

	8D6330's fallback: a missing marker retries on each mount in turn.
	Null when a mount is gone or cold.
	================
	*/
	function mountSocket(
		actor: CharacterActor,
		byGid: ReadonlyMap<number, CharacterActor>,
		name: string
	): Holder | null {
		const visited = new Set<number>( [ actor.gid ] );
		let holder = actor, socket: Float32Array | null = null;
		while ( !socket && holder.mountedOn !== undefined ) {
			const mount = byGid.get( holder.mountedOn );
			if ( !mount ) return null;
			if ( visited.has( mount.gid ) ) throw new Error( "Cyclic character socket mount" );
			visited.add( mount.gid );
			holder = mount;
			const pose: CharacterPose | null = poses.poseFor( holder );
			if ( !pose ) return null;
			socket = transforms.bone( holder, name );
		}
		return { holder, socket };
	}

	/*
	================
	socketHolder

	The actor whose pose answers bone, and its socket (null: its root). A
	cold model is not evidence that an authored marker is absent: null.
	Strict geometry queries keep a missing marker distinct from a real
	socket (for example, footstep contact): null too.
	================
	*/
	function socketHolder( actor: CharacterActor, byGid: ReadonlyMap<number, CharacterActor>, bone: SocketBone ) {
		const fallback = typeof bone !== "string", name = fallback ? bone.name : bone;
		const pose = poses.poseFor( actor );
		if ( !pose ) return null;
		if ( name === null ) return { holder: actor, socket: null };
		const socket = transforms.bone( actor, name );
		if ( socket ) return { holder: actor, socket };
		return fallback ? mountSocket( actor, byGid, name ) : null;
	}

	return {
		/*
		================
		labelAnchors

		Project retained actor anchors through the same world view used by
		rendering: screen x, y and depth by gid.
		================
		*/
		labelAnchors( origin: number, view: Float32Array, width: number, height: number, gids: ReadonlySet<number> ) {
			const rows = publication.snapshots.index, cache = new Map<number, Float32Array>();
			const result = new Map<number, readonly [number, number, number]>();
			for ( const gid of gids ) {
				const actor = rows.get( gid );
				if ( !actor || actor.attachment || (actor.opacity ?? 1) <= 0 ) continue;
				const point = labelPoint( actor, rows, origin, cache );
				if ( !point || !project( view, point ) ) continue;
				const w = clip[CLIP_W]!;
				result.set( gid, [ (clip[0]! / w + 1) * width / 2, (1 - clip[1]! / w) * height / 2, clip[2]! / w ] );
			}
			return result;
		},
		/*
		================
		labelPoints

		The retained actors' label points, region-relative, into points: the
		UI vertex stage projects them (world-labels.ts).
		================
		*/
		labelPoints( origin: number, gids: ReadonlySet<number>, points: LabelPoints ): LabelPoints {
			const rows = publication.snapshots.index;
			pointTransforms.clear();
			points.count = 0;
			for ( const gid of gids ) {
				const actor = rows.get( gid );
				if ( !actor || actor.attachment || (actor.opacity ?? 1) <= 0 ) continue;
				const point = labelPoint( actor, rows, origin, pointTransforms );
				if ( point ) pushLabelPoint( points, gid, point );
			}
			return points;
		},
		/*
		================
		localMatrix

		Resolve a bone transform from the current actor pose.
		================
		*/
		localMatrix( rows: readonly CharacterActor[], gid: number, bone: string ) {
			const actor = transforms.actorIndex( rows ).get( gid );
			return actor ? transforms.bone( actor, bone ) : null;
		},
		/*
		================
		matrix

		Resolve an actor placement through its mount and attachment hierarchy.
		================
		*/
		matrix( rows: readonly CharacterActor[], gid: number ) {
			const index = transforms.actorIndex( rows ), actor = index.get( gid );
			return actor ? transforms.transformFor( actor, index, actor.pose.regionId, new Map() ) : null;
		},
		/*
		================
		socket

		Combine a bone position with a native model-space offset (8D6880).
		The offset turns with the holder's root, not with the bone, and is
		carried into imported space by nativeModelOffset. Effect queries use
		8D6330's mount/root fallback; a null name is 8D6880's null bone, the
		holder's own root with no mount retry. 8D64E7..8D656C: after the last
		mount misses, the root matrix is kept and the offset still applies
		through the holder's basis.
		================
		*/
		socket(
			rows: readonly CharacterActor[],
			gid: number,
			bone: SocketBone,
			offset: readonly [number, number, number]
		) {
			const byGid = transforms.actorIndex( rows ), actor = byGid.get( gid );
			if ( !actor ) return null;
			const found = socketHolder( actor, byGid, bone );
			if ( !found ) return null;
			const matrix = transforms.transformFor( found.holder, byGid, actor.pose.regionId, new Map() );
			if ( !matrix ) return null;
			const world = new Float32Array( MATRIX_FLOATS );
			if ( found.socket ) multiply( matrix, found.socket, world );
			else world.set( matrix );
			const delta = nativeModelOffset( matrix, offset );
			const at = TRANSLATION;
			const x = world[at]! + delta[0], y = world[at + 1]! + delta[1], z = world[at + 2]! + delta[2];
			return { ...actor.pose, x, y, z };
		}
	};
}

export type CharacterQueries = ReturnType<typeof createCharacterQueries>;
