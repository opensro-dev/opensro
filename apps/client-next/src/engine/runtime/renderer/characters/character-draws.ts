/*
===========================================================================

character-draws.ts - a planned batch's draws

Builds one planned batch at a time into the frame's output: its row order,
its storage, its pose key (an unchanged key reuses last frame's draws),
its rows' instances and palettes, then one draw per primitive by kind.
The kinds have their own owners: ribbons (character-ribbons.ts),
particles (particle-draws.ts) and meshes, cloth among them
(mesh-draws.ts). The order the batches submit in is group-order.ts's.

===========================================================================
*/
import type { CharacterActor, CharacterModel } from "@/engine/contracts/character";
import { ACTOR_VISIBLE_DRAWN } from "@/engine/foundation/rendering/actor-scene-layout";
import type { GeometryDraw } from "../internal/gpu-contract";
import type { BatchPlan } from "./batch-plan";
import type { CharacterBatches } from "./character-batches";
import type { CharacterCloth } from "./character-cloth";
import type { CharacterEmitters } from "./character-emitters";
import type { CharacterModels } from "./character-models";
import type { CharacterModifiers } from "./character-modifiers";
import type { CharacterPoses } from "./character-poses";
import type { CharacterRibbons } from "./character-ribbons";
import { batchPoseKey, rowSample, stableSlots, type CharacterRows } from "./character-rows";
import type { ActorAnimation, ActorInstances, ActorScene } from "./actor-scene";
import type { GroupFrame, MaterialClocks, PrepareFrame } from "./character-types";
import type { GpuSockets } from "./gpu-sockets";
import type { RenderHooks } from "./render-hooks";
import type { RowStreams } from "./row-streams";
import { orderGroups } from "./group-order";
import { createMeshDraws } from "./mesh-draws";
import { createParticleDraws } from "./particle-draws";

// A row with no skeletal pose publishes this revision (rowAnimation).
const NO_POSE_REVISION = 0;
// A row with no animation level of detail is at full detail.
const FULL_DETAIL_LOD = 0;
// A fully opaque row; below it the batch fades.
const OPAQUE = 1;

/*
================
DrawPorts

The owners a batch's draws are built from.
================
*/
export type DrawPorts = {
	models: CharacterModels;
	batches: CharacterBatches;
	plan: BatchPlan;
	poses: CharacterPoses;
	rows: CharacterRows;
	emitters: CharacterEmitters;
	ribbons: CharacterRibbons;
	cloth: CharacterCloth;
	modifiers: CharacterModifiers;
	rowStreams: RowStreams;
	materialClocks: MaterialClocks;
	hooks: RenderHooks;
	sockets: GpuSockets;
	scene: ActorScene;
};

/*
================
clothPrimitiveCount

The model's cloth primitives, for the actor scene's cloth record.
================
*/
function clothPrimitiveCount( model: CharacterModel ): number {
	let count = 0;
	for ( let p = 0; p < model.primitives.length; p++ ) count += model.primitives[p]!.cloth ? 1 : 0;
	return count;
}

/*
================
createCharacterDraws
================
*/
export function createCharacterDraws( ports: DrawPorts ) {
	const { models, batches, plan, poses, rows: rowWriter, emitters, ribbons, cloth, modifiers } = ports;
	const { rowStreams, materialClocks, hooks, sockets, scene } = ports;
	const mesh = createMeshDraws( { batches, rows: rowWriter, cloth, modifiers, rowStreams, hooks, scene } );
	const particles = createParticleDraws( { poses, emitters, sockets, scene, hooks, modifiers, mesh } );
	// One row's render instance and skeletal sample, refilled per row.
	const rowInstances: ActorInstances = { row: 0, rows: 0, draws: 0, visibility: ACTOR_VISIBLE_DRAWN };
	const rowAnimation: ActorAnimation = { owner: null, revision: 0, sampled: false, lod: 0, time: 0 };
	// A row's skeletal pose revision this frame (rowSample), undefined
	// when it holds no pose.
	const revisionOf = ( gid: number ): number | undefined => poses.current( gid )?.pose?.revision();
	// The frame's prepared groups (prepared).
	const prepared: GroupFrame[] = [];
	// Each batch's group record, retained across frames and rewritten
	// whole by groupFrame (GPUScene keeps a primitive's render state
	// the same way: persistent, updated in place). beginFrame drops a
	// record whose batch left or was replaced.
	const groupFrames = new Map<string, GroupFrame>();

	/*
	================
	drawPrimitive

	One primitive's draw for the batch, by kind: ribbon, particles, or a
	mesh (cloth, skinned or static).
	================
	*/
	function drawPrimitive( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
		if ( group.model.primitives[p]!.ribbon ) return ribbons.drawRibbon( frame, group, p );
		if ( group.batch.particles[p] ) return particles.drawParticles( frame, group, p );
		return mesh.drawMesh( frame, group, p );
	}

	/*
	================
	orderRows

	Glow wearers drew a batch each, in frame order, before the row states
	merged them: their rows keep frame order, so actors stacked on one spot
	overlap as before. A translucent batch (blended, fading or an effect)
	keeps gid order, its overlap order. An opaque batch keeps each actor's
	row (stableSlots).
	================
	*/
	function orderRows( frame: PrepareFrame, id: string, rows: CharacterActor[] ) {
		const resource = models.get( rows[0]!.model )!;
		if ( resource.plan.equipmentGlow && models.materialsClocked() && materialClocks.get( rows[0]! ) ) return;
		if ( frame.opacity( rows[0]! ) < OPAQUE || resource.effect || resource.plan.blended ) {
			rows.sort( ( a, b ) => a.gid - b.gid );
			return;
		}
		stableSlots( batches.get( id )?.gids ?? [], rows );
	}

	/*
	================
	groupFrame

	One planned batch's frame: its storage admitted for its rows. A row's
	new actor changes its matrix (writeBatchRows); a new count changes the
	drawn instances. The batch's retained record is born with these values
	and rewritten with them every frame after: the two lists below name
	every field, so a field added to GroupFrame is added to both.
	================
	*/
	function groupFrame( frame: PrepareFrame, id: string, rows: CharacterActor[] ): GroupFrame {
		const resource = models.get( rows[0]!.model )!;
		models.residentTextures( resource, frame.images, rows[0]?.kaliTextures );
		const existing = batches.get( id );
		const kept = !!existing && plan.keptBatch( frame, id, existing, rows );
		const { batch, capacity, countChanged } = batches.admitBatch( frame, id, rows, resource, kept );
		const fading = frame.opacity( rows[0]! ) < OPAQUE;
		const modifierClocks = models.materialsClocked() ? materialClocks.get( rows[0]! ) : undefined;
		let group = groupFrames.get( id );
		if ( !group ) {
			group = {
				id,
				rows,
				resource,
				model: resource.model,
				plan: resource.plan,
				fading,
				modifierClocks,
				batch,
				capacity,
				instancesChanged: countChanged,
				actorSlots: undefined,
				dirtyFirst: rows.length,
				dirtyEnd: 0,
				streamsPrepared: false,
				opacities: undefined,
				pointLights: undefined
			};
			groupFrames.set( id, group );
			return group;
		}
		group.rows = rows;
		group.resource = resource;
		group.model = resource.model;
		group.plan = resource.plan;
		group.fading = fading;
		group.modifierClocks = modifierClocks;
		group.batch = batch;
		group.capacity = capacity;
		group.instancesChanged = countChanged;
		group.actorSlots = undefined;
		group.dirtyFirst = rows.length;
		group.dirtyEnd = 0;
		group.streamsPrepared = false;
		group.opacities = undefined;
		group.pointLights = undefined;
		return group;
	}

	/*
	================
	countBatch

	The probe's batch row: its variant, rows and the draws from start that
	draw.
	================
	*/
	function countBatch( id: string, rows: readonly CharacterActor[], draws: readonly GeometryDraw[], start: number ) {
		const probe = hooks.probe();
		if ( !probe?.characterBatch ) return;
		let drawn = 0;
		for ( let i = start; i < draws.length; i++ ) {
			if ( draws[i]!.indexCount > 0 && draws[i]!.instanceCount > 0 ) drawn++;
		}
		probe?.characterBatch?.( id.slice( rows[0]!.model.length ), rows.length, drawn );
	}

	/*
	================
	publishRows

	Each row's render instance, skeletal sample and cloth into the actor
	scene (actor-scene.ts): the loop the batch already runs, and a write
	that changes nothing marks nothing.
	================
	*/
	function publishRows( group: GroupFrame ) {
		const { rows, batch, model } = group, clothPrimitives = clothPrimitiveCount( model );
		const clothed = !!batch.clothSchedules?.size;
		rowInstances.rows = rows.length;
		rowInstances.draws = model.primitives.length;
		for ( let i = 0; i < rows.length; i++ ) {
			const actor = rows[i]!, pose = poses.current( actor.gid )?.pose;
			rowInstances.row = i;
			scene.instanced( actor.gid, rowInstances );
			rowAnimation.owner = pose?.gpuOwned() ? pose : null;
			rowAnimation.revision = pose ? pose.revision() : NO_POSE_REVISION;
			rowAnimation.sampled = !!rowAnimation.owner;
			rowAnimation.lod = actor.animationLod?.fraction ?? FULL_DETAIL_LOD;
			rowAnimation.time = actor.time;
			scene.animated( actor.gid, rowAnimation );
			scene.clothed( actor.gid, clothed, clothPrimitives );
		}
	}

	/*
	================
	reuseDraws

	An unchanged key: last frame's draws again, with this frame's
	material modifiers.
	================
	*/
	function reuseDraws( frame: PrepareFrame, group: GroupFrame ) {
		const draws = group.batch.draws;
		for ( let p = 0; p < draws.length; p++ ) modifiers.updateModifiers( frame.geometry, group, draws[p]!, p );
		frame.output.push( ...draws );
		countBatch( group.id, group.rows, draws, 0 );
	}

	/*
	================
	prepareGroup

	Build one planned batch's draws into frame.output.
	================
	*/
	function prepareGroup( frame: PrepareFrame, id: string, rows: CharacterActor[] ) {
		const { output } = frame, outputStart = output.length;
		orderRows( frame, id, rows );
		const group = groupFrame( frame, id, rows ), batch = group.batch;
		prepared.push( group );
		const poseKey = batchPoseKey( frame, group, revisionOf );
		for ( let i = 0; i < rows.length; i++ ) batch.times[i] = rowSample( group, rows[i]!, revisionOf );
		publishRows( group );
		if ( rows[0]?.clip !== "kali-silk" && poseKey !== undefined && batch.poseKey === poseKey ) {
			return reuseDraws( frame, group );
		}
		batch.poseKey = poseKey;
		rowWriter.writeBatchRows( frame, group );
		group.actorSlots = mesh.mapSlots( frame, group );
		for ( let p = 0; p < group.model.primitives.length; p++ ) output.push( drawPrimitive( frame, group, p ) );
		countBatch( id, rows, output, outputStart );
	}

	return {
		prepareGroup,
		boneUploadBytes: () => mesh.boneUploadBytes(),
		/*
		================
		beginFrame
		================
		*/
		beginFrame() {
			mesh.beginFrame();
			prepared.length = 0;
			for ( const [id, group] of groupFrames ) {
				if ( batches.get( id ) !== group.batch ) groupFrames.delete( id );
			}
		},
		/*
		================
		prepared

		The frame's prepared groups, in submission order (gpu-sockets.ts
		targets their rows).
		================
		*/
		prepared: (): readonly GroupFrame[] => prepared,
		/*
		================
		orderGroups

		The planned groups in submission order (group-order.ts).
		================
		*/
		orderGroups: ( frame: PrepareFrame, grouped: ReadonlyMap<string, CharacterActor[]> ) =>
			orderGroups( models, frame, grouped )
	};
}

export type CharacterDraws = ReturnType<typeof createCharacterDraws>;
