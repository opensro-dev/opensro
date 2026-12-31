/*
===========================================================================

character-rows.ts - a draw group's rows: their slots, instance matrices
and palettes

Owns what a planned batch's rows publish: each staying actor keeps its row
(stableSlots), each row's instance matrix with a coalesced dirty range,
the rows' palettes (shared GPU streams, or each row's CPU palette and
billboard), the batch's pose key (an unchanged key reuses last frame's
draws), and the last matrix of every light effect, which the light-effect
queries read between frames (particleSnapshot).

===========================================================================
*/
import { sharedCloth } from "./cloth-lod";
import type { CharacterActor, CharacterPrimitive } from "@/engine/contracts/character";
import { faceEffectMesh } from "@/engine/foundation/rendering/effect-billboard";
import { INSTANCE_ROW_BYTES } from "@/engine/foundation/rendering/geometry-instances";
import type { InstanceRows } from "../internal/gpu-contract";
import type { ActorPublication } from "./actor-publication";
import type { ActorTransforms } from "./actor-transforms";
import type { CharacterPoses } from "./character-poses";
import type { CharacterPose, GroupFrame, PrepareFrame } from "./character-types";
import type { RenderHooks } from "./render-hooks";

// An instance matrix's floats.
const MATRIX_FLOATS = 16;
// The scratch basis faceEffectMesh fills per billboard row.
const BASIS_FLOATS = 9;

/*
================
markDirty

Row i's instance matrix changed: widen the group's dirty range.
================
*/
function markDirty( group: GroupFrame, i: number ) {
	group.instancesChanged = true;
	if ( i < group.dirtyFirst ) group.dirtyFirst = i;
	if ( i + 1 > group.dirtyEnd ) group.dirtyEnd = i + 1;
}

/*
================
sameRow

Whether row i of instances already holds transform, word for word.
================
*/
function sameRow( instances: Float32Array, i: number, transform: Float32Array ): boolean {
	for ( let n = 0; n < MATRIX_FLOATS; n++ ) {
		if ( !Object.is( instances[i * MATRIX_FLOATS + n], transform[n] ) ) return false;
	}
	return true;
}

/*
================
fillVacancies

Arrivals take the empty slots in order; returns how many were placed.
================
*/
function fillVacancies( slots: (CharacterActor | null)[], arrivals: readonly CharacterActor[] ): number {
	let next = 0;
	for ( let i = 0; i < slots.length && next < arrivals.length; i++ ) {
		if ( !slots[i] ) slots[i] = arrivals[next++]!;
	}
	return next;
}

/*
================
closeGaps

A departure's row left over takes the last row, so one row moves, not
every row after it.
================
*/
function closeGaps( slots: (CharacterActor | null)[] ) {
	for ( let i = 0; i < slots.length; i++ ) {
		if ( slots[i] ) continue;
		while ( slots.length > i && !slots[slots.length - 1] ) slots.pop();
		if ( slots.length > i ) slots[i] = slots.pop()!;
	}
}

/*
================
stableSlots

Order rows by the rows the batch drew last frame: each staying actor
keeps its row, arrivals take the rows of departures in gid order, a
departure's row left over takes the last row, and other arrivals append.
Only the changed rows' instances upload (dirty ranges).
================
*/
// A row belongs to this group only for the duration of the sort.
// Open-addressed row indices avoid growing and shrinking a Map for
// each permutation. Zero is empty, a negative index is already taken.
let slotIndex = new Int32Array( 0 );
const slotScratch: (CharacterActor | null)[] = [];
const arrivalScratch: CharacterActor[] = [];

export function stableSlots( previous: readonly number[], rows: CharacterActor[] ) {
	// Most groups contain a single actor or keep the same row order.
	if ( rows.length < 2 ) return;
	if ( previous.length === rows.length ) {
		let i = 0;
		while ( i < rows.length && previous[i] === rows[i]!.gid ) i++;
		if ( i === rows.length ) return;
	}
	const slots = slotScratch, arrivals = arrivalScratch;
	// Keep at least half the buckets empty, including after removals.
	let size = 8;
	while ( size < rows.length * 2 ) size *= 2;
	if ( slotIndex.length < size ) slotIndex = new Int32Array( size );
	else slotIndex.fill( 0, 0, size );
	const mask = size - 1;
	slots.length = 0;
	arrivals.length = 0;
	for ( let i = 0; i < rows.length; i++ ) {
		const gid = rows[i]!.gid;
		let at = (gid ^ (gid >>> 16)) & mask;
		while ( slotIndex[at] ) at = (at + 1) & mask;
		slotIndex[at] = i + 1;
	}
	for ( let i = 0; i < previous.length; i++ ) {
		const gid = previous[i]!;
		let at = (gid ^ (gid >>> 16)) & mask;
		while ( slotIndex[at] && rows[Math.abs( slotIndex[at]! ) - 1]!.gid !== gid ) at = (at + 1) & mask;
		const index = slotIndex[at]!;
		slots.push( index > 0 ? rows[index - 1]! : null );
		if ( index > 0 ) slotIndex[at] = -index;
	}
	for ( let i = 0; i < size; i++ ) {
		if ( slotIndex[i]! > 0 ) arrivals.push( rows[slotIndex[i]! - 1]! );
	}
	arrivals.sort( ( a, b ) => a.gid - b.gid );
	let next = fillVacancies( slots, arrivals );
	closeGaps( slots );
	rows.length = 0;
	for ( let actorIndex2 = 0, actorList2 = slots; actorIndex2 < actorList2.length; actorIndex2++ ) {
		const actor = actorList2[actorIndex2]!;
		rows.push( actor! );
	}
	for ( ; next < arrivals.length; next++ ) rows.push( arrivals[next]! );
}

/*
================
rowSample

What a row's draws read of its animation this frame. A clocked plan (an
effect program, whose materials and particles read the row's time) reads
the sampled time itself. Any other batch reads its animation only through
the row's skeletal pose, so the pose's revision is the whole of it: with
the GPU skeleton pass a clocked pose keeps its revision while the render
clock samples it, and the batch need not be rebuilt for a time that moved
(teamfight census 2026-12-08: 58.9 of 59.2 rows rebuilt a frame for time
alone). Without the pass every frame is a new revision, as before. A row
with no pose falls back to its time. Revisions are stored negated so a
stamp never equals a time.
================
*/
export function rowSample(
	group: GroupFrame,
	actor: CharacterActor,
	revisionOf: ( gid: number ) => number | undefined
): number {
	if ( group.plan.clocked ) return actor.time;
	const revision = revisionOf( actor.gid );
	return revision === undefined ? actor.time : -1 - revision;
}

/*
================
sameSimpleRows

Untinted, unparented rows include the large batches of lying drops. A
value snapshot survives the next frame's in-place changes to sampled
actors. The batch owner clears it on a membership change or idle frame.
An uncommon field hands the whole group to the structured key below.
================
*/
function sameSimpleRows(
	frame: PrepareFrame,
	group: GroupFrame,
	revisionOf: ( gid: number ) => number | undefined
): boolean | undefined {
	const { batch, rows, plan } = group;
	for ( let i = 0; i < rows.length; i++ ) {
		const actor = rows[i]!;
		if (
			actor.effectBasis || actor.effectRotation !== undefined || actor.bodyVolume ||
			actor.materialTint || actor.pointLight || actor.boneRotation || actor.attachment ||
			frame.chains.get( actor.gid )!.length !== 1
		) return undefined;
	}
	const values = Array.isArray( batch.poseKey ) ? batch.poseKey : [];
	let same = values[0] === frame.origin, cursor = 0;
	function check( value: number | boolean | string | undefined ) {
		if ( values[cursor] !== value ) {
			values[cursor] = value;
			same = false;
		}
		cursor++;
	}
	check( frame.origin );
	for ( let i = 0; i < rows.length; i++ ) {
		const actor = rows[i]!, pose = actor.pose;
		check( frame.cycles.get( actor.gid ) );
		check( pose.regionId );
		check( pose.x );
		check( pose.y );
		check( pose.z );
		check( pose.yaw );
		check( actor.drawGeometry );
		check( actor.scale );
		check( actor.absoluteEffectScale );
		check( frame.opacity( actor ) );
		check( actor.emissionEnd );
		check( actor.clip );
		check( plan.clips.get( actor.clip )?.channels.length ? rowSample( group, actor, revisionOf ) : 0 );
		check( actor.loop );
	}
	batch.poseKey = values;
	return same;
}

/*
================
sameBatchPose

Keep a scalar snapshot when all row inputs permit it. The general
key covers every other batch, including view-relative transforms.
================
*/
export function sameBatchPose(
	frame: PrepareFrame,
	group: GroupFrame,
	revisionOf: ( gid: number ) => number | undefined
): boolean {
	const { batch, plan } = group;
	if ( !frame.preview && !plan.clocked && (!plan.cloth || sharedCloth( plan, group.rows[0]! )) && !plan.billboard ) {
		const same = sameSimpleRows( frame, group, revisionOf );
		if ( same !== undefined ) return same;
	}
	const key = batchPoseKey( frame, group, revisionOf );
	const same = key !== undefined && batch.poseKey === key;
	batch.poseKey = key;
	return same;
}

/*
================
batchPoseKey

The key of everything the batch's draws read from its rows; undefined
when they must be rebuilt anyway: a row's sample (rowSample) changed, or
the batch carries cloth, which advances on frame time even when its
skeletal pose is unchanged. A billboard or a preview reads the view too.
A row's layers reach a skeletal draw only through its pose, so a batch
that is not clocked keys them by the sample, not by their per-frame times.
================
*/
function batchPoseKey(
	frame: PrepareFrame,
	group: GroupFrame,
	revisionOf: ( gid: number ) => number | undefined
): string | undefined {
	const { rows, plan, batch } = group, { origin, preview, view } = frame, opacity = frame.opacity;
	const billboard = plan.billboard, clocked = plan.clocked;
	if ( billboard && !view ) throw new Error( "Missing effect camera basis" );
	const timed = ( actor: CharacterActor ) => clocked || plan.clips.get( actor.clip )?.channels.length;
	const sample = ( actor: CharacterActor ) => timed( actor ) ? rowSample( group, actor, revisionOf ) : 0;
	const sampleChanged = batch.draws.length > 0 &&
		rows.some( ( actor, i ) => timed( actor ) && sample( actor ) !== batch.times[i] );
	if ( sampleChanged || (plan.cloth && !sharedCloth( plan, rows[0]! )) ) return undefined;
	return JSON.stringify( [
		origin,
		preview,
		(billboard || preview) ? Array.from( view! ) : null,
		...rows.map( actor => [
			frame.cycles.get( actor.gid ),
			actor.pose,
			actor.drawGeometry,
			actor.effectBasis,
			actor.effectRotation,
			actor.scale,
			actor.bodyVolume,
			actor.absoluteEffectScale,
			actor.materialTint,
			actor.pointLight,
			opacity( actor ),
			actor.emissionEnd,
			actor.clip,
			sample( actor ),
			actor.loop,
			clocked ? actor.layers : null,
			actor.boneRotation,
			actor.attachment,
			frame.chains.get( actor.gid )!.slice( 1 )
		] )
	] );
}

/*
================
createCharacterRows
================
*/
export function createCharacterRows(
	publication: ActorPublication,
	poses: CharacterPoses,
	transforms: ActorTransforms,
	hooks: RenderHooks
) {
	// The last matrix and region of each light effect (particleSnapshot).
	const particleSnapshots = new Map<number, { matrix: Float32Array; regionId: number; }>();
	// Scratch basis for faceEffectMesh, which runs per billboard actor.
	const billboardAxes = new Float64Array( BASIS_FLOATS );
	// The rows' poses of the group being written, resolved once: the
	// stream update reads the array synchronously and the row loop below
	// reuses it, so a frame allocates no pose array per group.
	const rowPoses: CharacterPose[] = [];

	/*
	================
	actorTransform

	Resolve the frame-local actor matrix after hierarchy evaluation. Null
	only when the owner actor is gone. A missing bone is the root matrix,
	so it must not zero this instance.
	================
	*/
	function actorTransform( frame: PrepareFrame, actor: CharacterActor ): Float32Array | null {
		const matrix = transforms.transformFor( actor, frame.byGid, frame.origin, frame.transforms );
		if ( !matrix || !publication.snapshots.index.get( actor.gid )?.deferredParticle ) return matrix;
		const row = particleSnapshots.get( actor.gid );
		if ( !row ) particleSnapshots.set( actor.gid, { matrix: matrix.slice(), regionId: frame.origin } );
		else row.matrix.set( matrix );
		if ( row ) row.regionId = frame.origin;
		return matrix;
	}

	/*
	================
	preparedPose

	The pose the needed-pose phase evaluated for actor. Upload consumes
	that result; it must not sample or validate the same animation request
	a second time per actor.
	================
	*/
	function preparedPose( actor: CharacterActor ): CharacterPose {
		const pose = poses.resident( actor.gid, actor.model );
		if ( !pose ) throw Error( "Missing prepared character pose" );
		return pose;
	}

	/*
	================
	writeRowMatrix

	Row i's instance matrix; a row whose owner is gone draws zeroed.
	Returns the transform, or null.
	================
	*/
	function writeRowMatrix( frame: PrepareFrame, group: GroupFrame, i: number ): Float32Array | null {
		const instances = group.batch.instances;
		const transform = actorTransform( frame, group.rows[i]! );
		if ( !transform ) {
			instances.fill( 0, i * MATRIX_FLOATS, i * MATRIX_FLOATS + MATRIX_FLOATS );
			markDirty( group, i );
			return null;
		}
		if ( sameRow( instances, i, transform ) ) return transform;
		instances.set( transform, i * MATRIX_FLOATS );
		markDirty( group, i );
		return transform;
	}

	/*
	================
	writeRowPalette

	Row i's palette of primitive p: its CPU palette when the batch has no
	shared streams, then a billboard faced to the view.
	================
	*/
	function writeRowPalette(
		frame: PrepareFrame,
		group: GroupFrame,
		pose: CharacterPose,
		primitive: CharacterPrimitive,
		p: number,
		i: number,
		transform: Float32Array
	) {
		const batch = group.batch, offset = i * primitive.joints.length * MATRIX_FLOATS;
		if ( !batch.streams ) pose.palette( primitive, batch.palettes[p]!, offset );
		if ( !primitive.billboard ) return;
		const palette = batch.palettes[p]!;
		faceEffectMesh( palette, offset, transform, frame.view!, primitive.billboard, undefined, billboardAxes );
	}

	return {
		/*
		================
		writeBatchRows

		Publish the rows' poses: shared palette streams, then each row's
		instance matrix and its own palettes. Sets group.instancesChanged
		when a row moved. Cloth builds its CPU palette only for the solver
		(drawCloth), so a cloth batch's palettes are sampled on the GPU as
		the body's are.
		================
		*/
		writeBatchRows( frame: PrepareFrame, group: GroupFrame ) {
			const { rows, model, batch } = group;
			// Picking and deferred snapshots still read placement. Pure graph
			// streams use their own identity palette (particle-streams.ts).
			if ( batch.graphOnly ) {
				for ( let i = 0; i < rows.length; i++ ) writeRowMatrix( frame, group, i );
				return;
			}
			rowPoses.length = 0;
			for ( let actorIndex3 = 0, actorList3 = rows; actorIndex3 < actorList3.length; actorIndex3++ ) {
				const actor = actorList3[actorIndex3]!;
				rowPoses.push( preparedPose( actor ) );
			}
			const refusals = batch.streams?.update( rowPoses, frame.geometry.prepareGpuBones, model );
			for ( let reasonIndex = 0, reasonList = refusals ?? []; reasonIndex < reasonList.length; reasonIndex++ ) {
				const reason = reasonList[reasonIndex]!;
				poses.reportGpuRefusal( rows[0]!.model, reason );
			}
			for ( let i = 0; i < rows.length; i++ ) {
				const pose = rowPoses[i]!, transform = writeRowMatrix( frame, group, i );
				for ( let p = 0; transform && p < model.primitives.length; p++ ) {
					const primitive = model.primitives[p]!;
					if ( !primitive.emission ) writeRowPalette( frame, group, pose, primitive, p, i, transform );
				}
			}
		},
		/*
		================
		instanceRows

		The rows primitive draws must upload when only matrices changed: the
		coalesced dirty range, or every row otherwise. Counts the upload.
		================
		*/
		instanceRows( group: GroupFrame, full: boolean ): InstanceRows | undefined {
			const first = Math.min( group.dirtyFirst, group.rows.length );
			const rows = full ? undefined : { first, end: group.dirtyEnd };
			const uploaded = rows ? Math.max( 0, rows.end - rows.first ) : group.rows.length;
			const probe = hooks.probe();
			probe?.characterCount( "instance-uploads" );
			probe?.characterCount( "instance-upload-bytes", uploaded * INSTANCE_ROW_BYTES );
			return rows;
		},
		/*
		================
		particleSnapshot

		A light effect's last drawn matrix and the region it was drawn in.
		================
		*/
		particleSnapshot: ( gid: number ) => particleSnapshots.get( gid ),
		/*
		================
		published

		A new publication: the snapshots of departed actors leave.
		================
		*/
		published() {
			for ( const gid of particleSnapshots.keys() ) {
				if ( !publication.snapshots.index.has( gid ) ) particleSnapshots.delete( gid );
			}
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			particleSnapshots.clear();
		}
	};
}

export type CharacterRows = ReturnType<typeof createCharacterRows>;
