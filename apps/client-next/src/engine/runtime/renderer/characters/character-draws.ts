import type { Harbour } from "@/engine/foundation/gameplay/harbour";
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
import type { CharacterActor } from "@/engine/contracts/character";
import type { GeometryDraw } from "../internal/gpu-contract";
import type { BatchPlan } from "./batch-plan";
import type { CharacterBatches } from "./character-batches";
import type { CharacterCloth } from "./character-cloth";
import type { CharacterEmitters } from "./character-emitters";
import type { CharacterModels } from "./character-models";
import type { CharacterModifiers } from "./character-modifiers";
import type { CharacterPoses } from "./character-poses";
import type { CharacterRibbons } from "./character-ribbons";
import { sameBatchPose, rowSample, stableSlots, type CharacterRows } from "./character-rows";
import type { ActorScene } from "./actor-scene";
import type { GroupFrame, MaterialClocks, PrepareFrame } from "./character-types";
import type { GpuSockets } from "./gpu-sockets";
import type { RenderHooks } from "./render-hooks";
import type { RowStreams } from "./row-streams";
import { type GroupOrder, orderGroups } from "./group-order";
import { createMeshDraws } from "./mesh-draws";
import { createParticleDraws } from "./particle-draws";

const OPAQUE = 1;

/*
================
DrawPorts

The owners a batch's draws are built from.
================
*/
export type DrawPorts = {
	pipaCurl?: Harbour["pipa"]["pipaCurl"];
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
createCharacterDraws
================
*/
export function createCharacterDraws( ports: DrawPorts ) {
	const { models, batches, plan, poses, rows: rowWriter, emitters, ribbons, cloth, modifiers } = ports;
	const { rowStreams, materialClocks, hooks, sockets, scene } = ports;
	const mesh = createMeshDraws( {
		pipaCurl: ports.pipaCurl,
		batches,
		rows: rowWriter,
		cloth,
		modifiers,
		rowStreams,
		hooks,
		scene,
		sockets
	} );
	const particles = createParticleDraws( { poses, emitters, sockets, hooks, modifiers, mesh } );
	// A row's skeletal pose revision this frame (rowSample), undefined
	// when it holds no pose.
	const revisionOf = ( gid: number ): number | undefined => poses.current( gid )?.pose?.revision();
	// The frame's prepared groups (prepared).
	const prepared: GroupFrame[] = [];
	const ordered: GroupOrder[] = [];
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
		const mark = hooks.probe()?.batchMark;
		mark?.();
		orderRows( frame, id, rows );
		const group = groupFrame( frame, id, rows ), batch = group.batch;
		prepared.push( group );
		mark?.( "batch-admit" );
		// A graph step always presents its streams, even when actor time
		// stands still. Only non-graph groups use a pose key to skip work.
		const unchanged = rows[0]?.clip !== "kali-silk" && !batch.graphOnly &&
			sameBatchPose( frame, group, revisionOf );
		if ( !batch.graphOnly ) {
			for ( let i = 0; i < rows.length; i++ ) batch.times[i] = rowSample( group, rows[i]!, revisionOf );
		}
		mark?.( "batch-pose" );
		if ( unchanged ) {
			reuseDraws( frame, group );
			mark?.( "batch-reuse" );
			return;
		}
		rowWriter.writeBatchRows( frame, group );
		if ( !batch.graphOnly ) group.actorSlots = mesh.mapSlots( frame, group );
		mark?.( "batch-matrices" );
		if ( batch.graphOnly && particles.reuseGroup( frame, group ) ) {
			mark?.( "batch-graph-held" );
			countBatch( id, rows, output, outputStart );
			return;
		}
		for ( let p = 0; p < group.model.primitives.length; p++ ) {
			output.push( drawPrimitive( frame, group, p ) );
			mark?.(
				group.model.primitives[p]!.ribbon ?
					"batch-ribbon" :
					batch.particles[p] ?
					"batch-particles" :
					"batch-mesh"
			);
		}
		countBatch( id, rows, output, outputStart );
	}

	return {
		prepareGroup,
		boneUploadBytes: () => mesh.boneUploadBytes(),
		takeDegradations: () => mesh.takeDegradations(),
		/*
		================
		beginFrame
		================
		*/
		beginFrame() {
			mesh.beginFrame();
			prepared.length = 0;
			groupFrames.forEach( ( group, id ) => {
				if ( batches.get( id ) !== group.batch ) groupFrames.delete( id );
			} );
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
			orderGroups( models, frame, grouped, ordered )
	};
}

export type CharacterDraws = ReturnType<typeof createCharacterDraws>;
