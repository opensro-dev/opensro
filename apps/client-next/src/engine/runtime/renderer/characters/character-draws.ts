/*
===========================================================================

character-draws.ts - a planned batch's draws

Builds one planned batch at a time into the frame's output: its row order,
its storage, its pose key (an unchanged key reuses last frame's draws),
its rows' instances and palettes, then one draw per primitive by kind
(ribbon, particles, cloth, or an ordinary skinned or static mesh), and the
order the batches submit in (opaque in frame order, then translucent back
to front). Counts the bone bytes it uploads.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
import { writeRegionOffsetXZ } from "@/engine/foundation/world/world-space";
import { identity } from "@/engine/foundation/rendering/world-math";
import {
	beginParticleFrame,
	createParticleRow,
	endParticleFrame,
	gpuParticlePrimitive,
	hideRetiredRows,
	hideRow,
	retainedRowChanged,
	setTickMode,
	writeParticleRow,
	writeRetainedRow
} from "./particle-streams";
import type { GeometryDraw } from "../internal/gpu-contract";
import type { BatchPlan } from "./batch-plan";
import type { CharacterBatches } from "./character-batches";
import type { CharacterCloth } from "./character-cloth";
import type { CharacterEmitters } from "./character-emitters";
import { glowEnabled, rowGlow, type CharacterModifiers } from "./character-modifiers";
import type { CharacterModels } from "./character-models";
import type { CharacterPoses } from "./character-poses";
import type { CharacterRibbons } from "./character-ribbons";
import { batchPoseKey, rowSample, stableSlots, type CharacterRows } from "./character-rows";
import { BODY_VOLUME_SCALE, gpuCullable } from "./character-culling";
import type { ActorAnimation, ActorInstances, ActorScene } from "./actor-scene";
import { ACTOR_VISIBLE_DRAWN, NO_ACTOR_SLOT } from "@/engine/foundation/rendering/actor-scene-layout";
import type { GroupFrame, MaterialClocks, PrepareFrame, PrimitiveRows } from "./character-types";
import type { GpuSockets } from "./gpu-sockets";
import type { RenderHooks } from "./render-hooks";
import { fillRowOpacities, fillRowPointLights, writeAppearance, type RowStreams } from "./row-streams";

// An instance matrix's floats, and one row's appearance floats (twice the
// matrix's: the appearance stream is read for the drawn rows only).
const MATRIX_FLOATS = 16;
const APPEARANCE_PER_MATRIX = 2;
// Cloth simulates only below this crowd fraction.
const CLOTH_CROWD_FRACTION = .25;
// The words of an instance matrix the cloth wind direction reads (its Z
// axis, mirrored).
const AXIS_Z = 8;
// Submission tiers: opaque, a fading body, an effect or blended batch.
const TIER_OPAQUE = 0;
const TIER_FADING = 1;
const TIER_BLENDED = 2;
// A view matrix's W row (column-major words 3, 7, 11, 15).
const VIEW_W = [ 3, 7, 11, 15 ] as const;

type GroupOrder = { tier: number; depth: number; index: number; };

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
createCharacterDraws
================
*/
export function createCharacterDraws( ports: DrawPorts ) {
	const { models, batches, plan, poses, rows: rowWriter, emitters, ribbons, cloth, modifiers } = ports;
	const { rowStreams, materialClocks, hooks, sockets } = ports;
	const scene = ports.scene;
	// One row's render instance and skeletal sample, refilled per row.
	const rowInstances: ActorInstances = { row: 0, rows: 0, draws: 0, visibility: ACTOR_VISIBLE_DRAWN };
	const rowAnimation: ActorAnimation = { owner: null, revision: 0, sampled: false, lod: 0, time: 0 };
	// A row's skeletal pose revision this frame (rowSample), undefined
	// when it holds no pose.
	const revisionOf = ( gid: number ): number | undefined => poses.current( gid )?.pose?.revision();
	// One actor's inputs to its particle streams, refilled per actor.
	const particleRow = createParticleRow();
	// actorDepth's region offset, written in place for every row.
	const depthOffset: [number, number] = [ 0, 0 ];
	let boneUploadBytes = 0;
	// The frame's prepared groups (prepared).
	const prepared: GroupFrame[] = [];
	// Each batch's group record, retained across frames and rewritten
	// whole by groupFrame (GPUScene keeps a primitive's render state
	// the same way: persistent, updated in place). beginFrame drops a
	// record whose batch left or was replaced.
	const groupFrames = new Map<string, GroupFrame>();
	// One primitive's stream record, refilled per draw: drawCloth and
	// drawSkinned read it before the next primitive is built.
	const primitiveStreams: PrimitiveRows = {
		instances: new Float32Array( 0 ),
		appearance: undefined,
		pointLights: undefined
	};

	/*
	================
	fadeMaterial

	A fading opaque body becomes alpha blended but keeps writing depth. An
	already blended material (every effect program) keeps its own blend and
	never writes depth: a fading effect must not hide what is behind it,
	such as a name board.
	================
	*/
	function fadeMaterial( fading: boolean, blended: boolean | undefined ) {
		if ( !fading ) return {};
		return blended ? { instanceFade: true, depthWrite: false } : { blend: true, instanceFade: true };
	}

	/*
	================
	clothGeometry

	A skinned cloth mesh is skinned on the GPU, with its solver stream
	(drawCloth); an unskinned one keeps CPU vertices.
	================
	*/
	function clothGeometry( group: GroupFrame, p: number ) {
		const primitive = group.model.primitives[p]!;
		if ( !primitive.cloth ) return {};
		const skinned = primitive.geometry.joints && primitive.geometry.weights;
		if ( !skinned ) return { joints: undefined, weights: undefined, bones: undefined, dynamicVertices: true };
		// A skinned cloth draw's slot map follows its stream's slots: drawCloth
		// makes the stream first.
		const batch = group.batch;
		return { clothStream: batch.clothSchedules?.get( p )?.plan.slots ?? batch.clothStreams?.get( p )?.slots };
	}

	/*
	================
	secondImage

	The draw's second image: the equipment glow's when it draws, else the
	environment map's.
	================
	*/
	function secondImage( group: GroupFrame, p: number ) {
		const primitive = group.model.primitives[p]!, textures = group.resource.textures;
		if ( primitive.equipmentGlow && glowEnabled( group ) ) return textures[primitive.equipmentGlow.image];
		return primitive.environmentImage === undefined ? undefined : textures[primitive.environmentImage];
	}

	/*
	================
	uploadPrimitive

	The primitive's draw for this batch, with its material policy (blend,
	fade, tint, deferral) and textures. A row-state draw's gain, alpha test
	and enabled bit are the batch's for its whole life (the key holds the
	bit): written once, here. updateModifiers rewrites a clocked
	primitive's material every frame.
	================
	*/
	function uploadPrimitive(
		frame: PrepareFrame,
		group: GroupFrame,
		p: number,
		instances: Float32Array,
		paletteOffsets?: Uint32Array
	): GeometryDraw {
		const { preview, view } = frame, { rows, fading, resource } = group;
		const primitive = group.model.primitives[p]!, rowStates = rowGlow( group, p );
		const authored = group.modifierClocks?.[p]?.material ?? primitive.geometry.material;
		const material = {
			...authored!,
			...(rows[0]!.deferredParticle ? { deferredParticle: true } : {}),
			instanceMaterialTint: !!rows[0]!.materialTint,
			...fadeMaterial( fading, authored?.blend ),
			...(preview ? { fogDisabled: true } : {})
		};
		const draw = frame.geometry.upload(
			{
				...primitive.geometry,
				world: !preview,
				material,
				instances,
				bones: group.batch.palettes[p],
				...clothGeometry( group, p ),
				transform: preview ? view! : identity(),
				...(group.plan.dynamicMaterials[p] ? { dynamicMaterial: true } : {}),
				...(rowStates ? { rowStates: true } : {})
			},
			resource.textures[primitive.image],
			paletteOffsets,
			secondImage( group, p )
		);
		// An opaque world batch keeps every row; the GPU culls and compacts
		// them (instance-cull.ts), so a turning camera rebuilds nothing.
		if ( gpuCulled( frame, group ) ) {
			frame.geometry.cullInstances?.( draw, group.resource.radius * BODY_VOLUME_SCALE );
		}
		const glow = primitive.equipmentGlow, clock = group.modifierClocks?.[p]?.glow;
		if ( !rowStates || !glow || !clock ) return draw;
		const enabled = glowEnabled( group );
		frame.geometry.updateEquipmentGlow( draw, clock.color, clock.uv, glow.gain, glow.alphaTest, enabled );
		return draw;
	}

	/*
	================
	gpuCulled

	Whether group's draws are GPU-culled (gpuCullable on its first row).
	================
	*/
	function gpuCulled( frame: PrepareFrame, group: GroupFrame ): boolean {
		return !group.fading && gpuCullable( frame, group.resource, group.rows[0]! );
	}

	/*
	================
	drawParticles

	An emitted primitive's particle stream for every row. Ticks stay native
	(20 Hz) and the GPU pass draws them at the display rate
	(particle-streams.ts).
	================
	*/
	function drawParticles( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
		const { rows, batch } = group, particles = batch.particles[p]!;
		if ( particles.retained ) return drawRetainedParticles( frame, group, p );
		const ticks = gpuParticlePrimitive( group.model, group.model.primitives[p]! );
		setTickMode( particles, ticks && !!frame.geometry.particleTicks?.() );
		beginParticleFrame( particles, frame.view, rows.length );
		particleRow.origin = frame.origin;
		// This frame's GPU transforms: an attached actor's composed world is its
		// follow, the GPU skin palette its emitter bone (ParticleGpuRows).
		const gpuRows = particles.gpuRows!, paletteStreams = batch.streams;
		gpuRows.channel = sockets.channel();
		gpuRows.palette = paletteStreams?.streams[p]?.data ?? null;
		for ( let i = 0; i < rows.length; i++ ) {
			const actor = rows[i]!, pose = poses.current( actor.gid )!.pose;
			particleRow.transform = frame.transforms.get( actor.gid );
			particleRow.actor = actor;
			const history = emitters.history( actor.gid )!;
			particleRow.history = history;
			particleRow.pose = pose;
			particleRow.follow = gpuRows.channel ? sockets.jobOf( actor, frame.transforms ) : -1;
			particleRow.gpuPalette = paletteStreams ? paletteStreams.gpuMatrix( p, pose ) : -1;
			particleRow.opacity = group.fading ? frame.opacity( actor ) : 1;
			writeParticleRow( particles, i, particleRow, emitters.random );
			scene.emitting( actor.gid, history.origin );
		}
		return presentParticleStream( frame, group, p );
	}

	/*
	================
	drawRetainedParticles

	A graph primitive's retained stream (particle-streams.ts
	writeRetainedRow): a row is written only when another history takes it
	or its opacity moves. Its graph's time, tick fraction and holder
	follow reach the pass through the graph frame the simulation publishes
	(character-emitters.ts advanceGraphEmitter), so a steady frame writes
	no row and the device uploads none.
	================
	*/
	function drawRetainedParticles( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
		const { rows, batch } = group, particles = batch.particles[p]!;
		hideRetiredRows( particles, rows.length );
		for ( let i = 0; i < rows.length; i++ ) {
			const actor = rows[i]!, history = emitters.history( actor.gid )!;
			const opacity = group.fading ? frame.opacity( actor ) : 1;
			// No graph instance (the device runs no particle graphs): the
			// row has nothing to draw, and no CPU graph stands in.
			if ( !history.graph ) {
				hideRow( particles, i );
				continue;
			}
			if ( retainedRowChanged( particles, i, history, opacity ) ) {
				writeRetainedRow( particles, i, history, opacity );
			}
			scene.emitting( actor.gid, history.origin );
		}
		particles.live = rows.length * particles.slots;
		const draw = presentParticleStream( frame, group, p );
		particles.rowsChanged = false;
		return draw;
	}

	/*
	================
	presentParticleStream

	The primitive's draw, made at its first frame, presented with its
	stream this frame, and the frame probe's counts.
	================
	*/
	function presentParticleStream( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
		const { rows, batch } = group, particles = batch.particles[p]!;
		let draw = batch.draws[p];
		if ( !draw ) {
			const instances = new Float32Array( particles.rows * particles.slots * MATRIX_FLOATS );
			draw = batch.draws[p] = uploadPrimitive( frame, group, p, instances );
		} else if ( frame.preview ) frame.geometry.updateTransform( draw, frame.view! );
		frame.geometry.presentParticles( draw, particles );
		endParticleFrame( particles );
		const probe = hooks.probe();
		probe?.characterCount( "particles", particles.live );
		if ( particles.gpuTicks ) probe?.characterCount( "particles-gpu-ticks", particles.live );
		if ( particles.overflow ) probe?.characterCount( "particle-overflow", particles.overflow * rows.length );
		modifiers.updateModifiers( frame.geometry, group, draw, p, true );
		return draw;
	}

	/*
	================
	updateInstances

	The draw's instance streams: every row when full, else the dirty range.
	================
	*/
	function updateInstances(
		frame: PrepareFrame,
		group: GroupFrame,
		draw: GeometryDraw,
		streams: PrimitiveRows,
		offsets: Uint32Array | undefined,
		full: boolean
	): GeometryDraw {
		const { instances, appearance, pointLights } = streams;
		return frame.geometry.updateInstances(
			draw,
			instances,
			group.opacities,
			appearance?.subarray( 0, instances.length / APPEARANCE_PER_MATRIX ),
			pointLights,
			offsets?.subarray( 0, group.rows.length ),
			rowWriter.instanceRows( group, full )
		);
	}

	/*
	================
	placeRows

	When only the rows' matrices changed and the draw keeps its count, the
	GPU copies the changed rows' matrices from the batch's table into the
	draw (device/placement-pass.ts) instead of the CPU packing and uploading
	them for every primitive. False: update the instances.
	================
	*/
	function placeRows( frame: PrepareFrame, group: GroupFrame, draw: GeometryDraw ): boolean {
		const rows = group.rows.length;
		if ( draw.instanceCount !== rows ) return false;
		const probe = hooks.probe();
		if ( mapRows( frame, group, draw ) ) {
			probe?.characterCount( "actor-placed-rows", rows );
			return true;
		}
		if ( !frame.geometry.placeInstances ) return false;
		const first = Math.min( group.dirtyFirst, rows ), end = Math.min( group.dirtyEnd, rows );
		if ( !frame.geometry.placeInstances( draw, group.batch.instances, first, end ) ) return false;
		probe?.characterCount( "placed-rows", Math.max( 0, end - first ) );
		return true;
	}

	/*
	================
	mapRows

	Names draw's rows' actor slots to the cull pass (instance-cull.ts
	actors), which then places every row from the actor table: true when
	it does, and the draw needs no placement of its own. Every culled draw
	maps its rows each frame it is prepared, whichever way its instances
	were written, so no row is ever placed from another actor's record.
	================
	*/
	function mapRows( frame: PrepareFrame, group: GroupFrame, draw: GeometryDraw ): boolean {
		const slots = group.actorSlots;
		if ( !slots || !frame.geometry.mapActors ) return false;
		return frame.geometry.mapActors( draw, slots, group.batch.slotRevision );
	}

	/*
	================
	rowSlot

	gid's actor slot when its placement is this frame's (actor-scene.ts
	placed); NO_ACTOR_SLOT when the frame placed it nowhere (its row holds
	zeros, writeRowMatrix).
	================
	*/
	function rowSlot( frame: PrepareFrame, gid: number ): number {
		return frame.transforms.has( gid ) ? scene.slotOf( gid, frame.transforms ) : NO_ACTOR_SLOT;
	}

	/*
	================
	mapSlots

	The batch's rows' actor slots after writeBatchRows placed them, for a
	GPU-culled batch: the same array while no row's actor or placement
	changes, a new one with the next revision when one does. Membership,
	not movement, changes it: a moving actor keeps its slot.
	================
	*/
	function mapSlots( frame: PrepareFrame, group: GroupFrame ): Int32Array | undefined {
		if ( !frame.world || !frame.geometry.mapActors || !gpuCulled( frame, group ) ) return undefined;
		const { rows, batch } = group;
		let changed = batch.mappedSlots.length !== rows.length;
		for ( let i = 0; i < rows.length; i++ ) {
			const slot = rowSlot( frame, rows[i]!.gid );
			if ( batch.actorSlots[i] === slot ) continue;
			batch.actorSlots[i] = slot;
			changed = true;
		}
		if ( !changed ) return batch.mappedSlots;
		batch.mappedSlots = batch.actorSlots.slice( 0, rows.length );
		batch.slotRevision++;
		return batch.mappedSlots;
	}

	/*
	================
	uploadPalette

	The draw's bones from the batch's CPU palette for its rows.
	================
	*/
	function uploadPalette( frame: PrepareFrame, group: GroupFrame, draw: GeometryDraw, p: number ) {
		const primitive = group.model.primitives[p]!;
		const words = group.rows.length * primitive.joints.length * MATRIX_FLOATS;
		const upload = group.batch.palettes[p]!.subarray( 0, words );
		boneUploadBytes += upload.byteLength;
		frame.geometry.updateBones( draw, upload );
	}

	/*
	================
	drawCloth

	A cloth primitive. A skinned cloth mesh is drawn skinned: the GPU skins
	its vertices from the batch palette every frame, and the CPU runs the
	solver only when a step falls due, writing the vertices it owns into
	the draw's cloth stream (cloth-stream.ts). Before, the CPU skinned the
	pins and rewrote and uploaded the whole vertex stream every frame: with
	avatar dresses in a crowd that was the largest cost of the main thread.
	An unskinned cloth mesh keeps its CPU vertex stream (cloth-vertices.ts).
	Cloth draws never enter the particle compute writer.
	================
	*/
	function drawCloth( frame: PrepareFrame, group: GroupFrame, p: number, streams: PrimitiveRows ): GeometryDraw {
		const geometry = frame.geometry, { rows, batch, fading } = group, primitive = group.model.primitives[p]!;
		const instances = streams.instances;
		const enabled = frame.dynamicAnimation && (rows[0]!.animationLod?.fraction ?? 0) < CLOTH_CROWD_FRACTION;
		// CIObject 853C40 initializes +C4 to zero; 85DEBB clears it each tick.
		const direction = [ instances[AXIS_Z]!, instances[AXIS_Z + 1]!, -instances[AXIS_Z + 2]! ];
		const motion = { direction, speed: 0 };
		const skinned = !!primitive.geometry.joints && !!primitive.geometry.weights;
		// A skinned piece of a shared-palette batch reads the body's palette
		// stream, which the GPU may sample (writeBatchRows).
		const stream = skinned ? batch.streams?.streams[p] : undefined;
		const gpu = skinned ? cloth.gpu( group, p, geometry ) : undefined;
		const solver = skinned && !gpu ? cloth.stream( group, p ) : undefined;
		// A draw laid out for the CPU solver's slots is made again for the GPU's.
		const stale = gpu?.migrated ? batch.draws[p] : undefined;
		if ( stale ) geometry.release( stale );
		if ( gpu ) gpu.migrated = false;
		let draw = stale ? undefined : batch.draws[p];
		const full = !draw || fading || !!streams.appearance || !!streams.pointLights || !!stream?.mappingChanged;
		if ( !draw ) draw = uploadPrimitive( frame, group, p, batch.instances, stream?.offsets );
		const placed = !full && group.instancesChanged && placeRows( frame, group, draw );
		if ( !placed && (group.instancesChanged || full) ) {
			draw = updateInstances( frame, group, draw, streams, stream?.offsets, full );
		}
		batch.draws[p] = draw;
		const palette = batch.palettes[p]!;
		if ( !solver && !gpu ) {
			const vertices = cloth.vertices( group, p ).update( palette, frame.seconds, enabled, motion );
			geometry.writeVertices( draw, 0, vertices );
		} else if ( stream ) {
			boneUploadBytes += geometry.updateBones( draw, stream.words, stream.revision ) ?? 0;
		} else uploadPalette( frame, group, draw, p );
		const write = solver?.update( cloth.palettes( group, p, !!stream, palette ), frame.seconds, enabled, motion );
		if ( write ) geometry.writeClothStream( draw, write.first, write.entries );
		const command = gpu?.schedule.update( frame.seconds, enabled, motion );
		if ( command ) geometry.clothStep!( draw, gpu!.plan, command );
		if ( frame.preview ) geometry.updateTransform( draw, frame.view! );
		modifiers.updateModifiers( geometry, group, draw, p, true );
		mapRows( frame, group, draw );
		return draw;
	}

	/*
	================
	firstSkinned

	A new ordinary draw: its instances are refreshed when the rows differ
	from what the upload gave it (capacity, fade, appearance, light).
	================
	*/
	function firstSkinned( frame: PrepareFrame, group: GroupFrame, p: number, streams: PrimitiveRows ): GeometryDraw {
		const { rows, batch, fading, capacity } = group, stream = batch.streams?.streams[p];
		const draw = batch.draws[p] = uploadPrimitive( frame, group, p, batch.instances, stream?.offsets );
		if ( capacity === rows.length && !fading && !streams.appearance && !streams.pointLights ) return draw;
		return batch.draws[p] = updateInstances( frame, group, draw, streams, stream?.offsets, true );
	}

	/*
	================
	drawSkinned

	An ordinary primitive: upload once, then refresh instances when anything
	per-row changed, and the bones from the batch palette or its stream.
	================
	*/
	function drawSkinned( frame: PrepareFrame, group: GroupFrame, p: number, streams: PrimitiveRows ): GeometryDraw {
		const geometry = frame.geometry, { batch, fading } = group, stream = batch.streams?.streams[p];
		let draw = batch.draws[p];
		if ( !draw ) {
			draw = firstSkinned( frame, group, p, streams );
		} else {
			const full = fading || !!streams.appearance || !!streams.pointLights || !!stream?.mappingChanged;
			const placed = !full && group.instancesChanged && placeRows( frame, group, draw );
			const changed = !placed && (group.instancesChanged || full);
			if ( changed ) draw = updateInstances( frame, group, draw, streams, stream?.offsets, full );
			batch.draws[p] = draw;
			if ( !stream ) uploadPalette( frame, group, draw, p );
			if ( frame.preview ) geometry.updateTransform( draw, frame.view! );
		}
		if ( stream ) boneUploadBytes += geometry.updateBones( draw, stream.words, stream.revision ) ?? 0;
		modifiers.updateModifiers( geometry, group, draw, p, true );
		mapRows( frame, group, draw );
		return draw;
	}

	/*
	================
	prepareStreams

	The group's opacity and point-light streams, once per group. Only mesh
	and cloth draws consume them: a cached group or one containing only
	particles or ribbons needs no scratch writes.
	================
	*/
	function prepareStreams( frame: PrepareFrame, group: GroupFrame ) {
		if ( group.streamsPrepared ) return;
		const lit = !frame.preview &&
			group.rows.some( row =>
				row.pointLight || row.dungeonBlock !== undefined && !!frame.dungeonLights?.[row.dungeonBlock]?.length
			);
		group.opacities = group.fading ? fillRowOpacities( rowStreams, group.rows, frame.opacity ) : undefined;
		group.pointLights = lit ?
			fillRowPointLights( rowStreams, group.rows, frame.origin, frame.dungeonLights ) :
			undefined;
		group.streamsPrepared = true;
	}

	/*
	================
	drawPrimitive

	One primitive's draw for the batch, by kind: ribbon, particles, cloth,
	or an ordinary skinned or static mesh.
	================
	*/
	function drawPrimitive( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
		const primitive = group.model.primitives[p]!;
		if ( primitive.ribbon ) return ribbons.drawRibbon( frame, group, p );
		if ( group.batch.particles[p] ) return drawParticles( frame, group, p );
		prepareStreams( frame, group );
		const streams = primitiveStreams;
		streams.appearance = writeAppearance( group.rows, primitive, group.batch.appearances[p] );
		streams.instances = batches.drawnInstances( group.batch, group.rows.length );
		streams.pointLights = group.pointLights;
		if ( primitive.cloth ) return drawCloth( frame, group, p, streams );
		return drawSkinned( frame, group, p, streams );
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
		if ( frame.opacity( rows[0]! ) < 1 || resource.effect || resource.plan.blended ) {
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
	drawn instances.
	================
	*/
	function groupFrame( frame: PrepareFrame, id: string, rows: CharacterActor[] ): GroupFrame {
		const resource = models.get( rows[0]!.model )!;
		models.residentTextures( resource, frame.images );
		const existing = batches.get( id );
		const kept = !!existing && plan.keptBatch( frame, id, existing, rows );
		const { batch, capacity, countChanged } = batches.admitBatch( frame, id, rows, resource, kept );
		// The batch's retained record, born with these values and
		// rewritten with them every frame after: the two lists below
		// name every field, so a field added to GroupFrame is added
		// to both.
		let group = groupFrames.get( id );
		if ( !group ) {
			group = {
				id,
				rows,
				resource,
				model: resource.model,
				plan: resource.plan,
				fading: frame.opacity( rows[0]! ) < 1,
				modifierClocks: models.materialsClocked() ? materialClocks.get( rows[0]! ) : undefined,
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
		group.fading = frame.opacity( rows[0]! ) < 1;
		group.modifierClocks = models.materialsClocked() ? materialClocks.get( rows[0]! ) : undefined;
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
		const { rows, batch, model } = group;
		let clothPrimitives = 0;
		for (
			let primitiveIndex = 0, primitiveList = model.primitives;
			primitiveIndex < primitiveList.length;
			primitiveIndex++
		) {
			const primitive = primitiveList[primitiveIndex]!;
			clothPrimitives += primitive.cloth ? 1 : 0;
		}
		rowInstances.rows = rows.length;
		rowInstances.draws = model.primitives.length;
		for ( let i = 0; i < rows.length; i++ ) {
			const actor = rows[i]!, pose = poses.current( actor.gid )?.pose;
			rowInstances.row = i;
			scene.instanced( actor.gid, rowInstances );
			rowAnimation.owner = pose?.gpuOwned() ? pose : null;
			rowAnimation.revision = pose ? pose.revision() : 0;
			rowAnimation.sampled = !!rowAnimation.owner;
			rowAnimation.lod = actor.animationLod?.fraction ?? 0;
			rowAnimation.time = actor.time;
			scene.animated( actor.gid, rowAnimation );
			scene.clothed( actor.gid, !!batch.clothSchedules?.size, clothPrimitives );
		}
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
		if ( poseKey !== undefined && batch.poseKey === poseKey ) {
			for ( let p = 0; p < batch.draws.length; p++ ) {
				modifiers.updateModifiers( frame.geometry, group, batch.draws[p]!, p );
			}
			output.push( ...batch.draws );
			countBatch( id, rows, batch.draws, 0 );
			return;
		}
		batch.poseKey = poseKey;
		rowWriter.writeBatchRows( frame, group );
		group.actorSlots = mapSlots( frame, group );
		for ( let p = 0; p < group.model.primitives.length; p++ ) output.push( drawPrimitive( frame, group, p ) );
		countBatch( id, rows, output, outputStart );
	}

	/*
	================
	groupOrder

	A group's submission tier and depth: opaque groups keep frame order, a
	blended group sorts by its farthest row's view depth.
	================
	*/
	function groupOrder( frame: PrepareFrame, rows: readonly CharacterActor[], index: number ): GroupOrder {
		const sample = rows[0]!, fading = frame.opacity( sample ) < 1;
		const resource = models.get( sample.model )!, effect = resource.effect;
		const blended = fading || effect || resource.plan.blended;
		if ( !blended ) return { tier: TIER_OPAQUE, depth: -Infinity, index };
		let depth = -Infinity;
		for ( let rowIndex = 0, rowList = rows; rowIndex < rowList.length; rowIndex++ ) {
			const row = rowList[rowIndex]!;
			depth = Math.max( depth, actorDepth( frame, row ) );
		}
		return { tier: fading && !effect ? TIER_FADING : TIER_BLENDED, depth, index };
	}

	/*
	================
	actorDepth

	The view depth of the root of actor's chain.
	================
	*/
	function actorDepth( frame: PrepareFrame, actor: CharacterActor ): number {
		const m = frame.view!, root = frame.chains.get( actor.gid )?.[0] ?? actor;
		writeRegionOffsetXZ( frame.origin, root.pose.regionId, depthOffset );
		const x = root.pose.x + depthOffset[0], z = root.pose.z + depthOffset[1], y = root.pose.y;
		return m[VIEW_W[0]]! * x + m[VIEW_W[1]]! * y + m[VIEW_W[2]]! * z + m[VIEW_W[3]]!;
	}

	return {
		prepareGroup,
		boneUploadBytes: () => boneUploadBytes,
		/*
		================
		beginFrame
		================
		*/
		beginFrame() {
			boneUploadBytes = 0;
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

		The planned groups in submission order: tier 0 (opaque) in frame
		order, then fading bodies, then effects and blended batches, each
		back to front by depth, ties in frame order.
		================
		*/
		orderGroups( frame: PrepareFrame, grouped: ReadonlyMap<string, CharacterActor[]> ) {
			const ordered = [ ...grouped.entries() ];
			if ( !frame.view || frame.preview || ordered.length < 2 ) return ordered;
			const orders = new Map<string, GroupOrder>();
			ordered.forEach( ( [id, rows], index ) => orders.set( id, groupOrder( frame, rows, index ) ) );
			return ordered.sort( ( [a], [b] ) => {
				const left = orders.get( a )!, right = orders.get( b )!;
				if ( left.tier !== right.tier ) return left.tier - right.tier;
				if ( left.tier === TIER_OPAQUE ) return left.index - right.index;
				return right.depth - left.depth || left.index - right.index;
			} );
		}
	};
}

export type CharacterDraws = ReturnType<typeof createCharacterDraws>;
