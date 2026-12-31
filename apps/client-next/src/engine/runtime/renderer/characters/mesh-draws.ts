import type { Harbour } from "@/engine/foundation/gameplay/harbour";
/*
===========================================================================

mesh-draws.ts - a batch's mesh primitives: skinned, static and cloth

One draw per mesh primitive, uploaded once with its material policy
(blend, fade, tint, deferral) and textures, then refreshed in place: the
rows' instances when a row changed (the GPU placement pass copies moved
rows' matrices when nothing else did), and the bones from the batch's
palette or its GPU stream. A cloth primitive adds its solver, on the GPU
when the device runs it. Counts the bone bytes it uploads, and reports a
CPU palette written over rows the GPU pass samples (uploadStream).

The upload is shared with the particle draws (particle-draws.ts), which
make their draw through it once.

===========================================================================
*/
import { kaliGarment } from "@/engine/foundation/rendering/kali";
import { sharedCloth } from "./cloth-lod";
import type { Degradation } from "@/engine/contracts/network";
import { identity } from "@/engine/foundation/rendering/world-math";
import type { GpuSockets } from "./gpu-sockets";
import type { GeometryDraw } from "../internal/gpu-contract";
import type { CharacterBatches } from "./character-batches";
import type { CharacterCloth } from "./character-cloth";
import { glowEnabled, rowGlow, type CharacterModifiers } from "./character-modifiers";
import type { CharacterRows } from "./character-rows";
import { BODY_VOLUME_SCALE, gpuCullable } from "./character-culling";
import type { ActorScene } from "./actor-scene";
import type { GroupFrame, PrepareFrame, PrimitiveRows } from "./character-types";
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
// CIObject 853C40 initializes the cloth wind speed (+C4) to zero; 85DEBB
// clears it each tick.
const CLOTH_WIND_SPEED = 0;
// Overwritten-palette reports one renderer holds between takes: each model
// reports once, so this only bounds an undrained owner.
const MAX_PALETTE_DEGRADATIONS = 32;

/*
================
MeshDrawPorts

The owners a mesh draw reads: the batch storage, the row writer's
instance ranges, cloth, the per-frame material modifiers, the row
streams' scratch, the frame probe and the actor scene's slots.
================
*/
export type MeshDrawPorts = {
	pipaCurl?: Harbour["pipa"]["pipaCurl"];
	batches: CharacterBatches;
	rows: CharacterRows;
	cloth: CharacterCloth;
	modifiers: CharacterModifiers;
	rowStreams: RowStreams;
	hooks: RenderHooks;
	scene: ActorScene;
	sockets: GpuSockets;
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
gpuCulled

Whether group's draws are GPU-culled (gpuCullable on its first row).
================
*/
function gpuCulled( frame: PrepareFrame, group: GroupFrame ): boolean {
	return !group.fading && gpuCullable( frame, group.resource, group.rows[0]! );
}

/*
================
fullRefresh

Whether a draw's every row is rewritten: a fade, an appearance or
point-light stream, or a palette stream whose mapping moved.
================
*/
function fullRefresh( group: GroupFrame, streams: PrimitiveRows, mappingChanged: boolean | undefined ): boolean {
	return group.fading || !!streams.appearance || !!streams.pointLights || !!mappingChanged;
}

/*
================
createMeshDraws
================
*/
export function createMeshDraws( ports: MeshDrawPorts ) {
	const wardrobe = new WeakMap<GroupFrame["batch"], Map<number, ReturnType<typeof kaliGarment>>>();
	const { batches, rows: rowWriter, cloth, modifiers, rowStreams, hooks, scene, sockets } = ports;
	let boneUploadBytes = 0;
	// The models an overwritten GPU palette was reported for, and the
	// reports not yet taken (uploadStream).
	const overwritten = new Set<string>();
	const degradations: Degradation[] = [];
	// One primitive's stream record, refilled per draw: drawCloth and
	// drawSkinned read it before the next primitive is built.
	const primitiveStreams: PrimitiveRows = {
		instances: new Float32Array( 0 ),
		appearance: undefined,
		pointLights: undefined
	};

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
		let mesh = primitive.geometry;

		if ( rows[0]?.gid === 289602 && (rows[0].kaliDetail || rows[0].clip === "kali-silk") ) {
			const parts = wardrobe.get( group.batch ) ?? new Map<number, ReturnType<typeof kaliGarment>>();
			wardrobe.set( group.batch, parts );
			const part = kaliGarment(
				mesh,
				p,
				rows[0].kaliDetail,
				rows[0].clip === "kali-silk",
				rows[0].clip === "kali-pipa",
				ports.pipaCurl
			);
			parts.set( p, part );
			mesh = part.mesh;
		}
		const draw = frame.geometry.upload(
			{
				...mesh,
				world: !preview,
				material,
				instances,
				bones: group.batch.palettes[p],
				...clothGeometry( group, p ),
				transform: preview ? view! : identity(),
				...(group.plan.dynamicMaterials[p] ? { dynamicMaterial: true } : {}),
				...(rowStates ? { rowStates: true } : {})
			},
			(rows[0]?.kaliTextures && resource.kaliDraws || resource.textures)[primitive.image],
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
	updateInstances

	The draw's instance streams: every row when full, else the dirty range.
	================
	*/
	function updateInstances(
		frame: PrepareFrame,
		group: GroupFrame,
		draw: GeometryDraw,
		offsets: Uint32Array | undefined,
		full: boolean
	): GeometryDraw {
		const { instances, appearance, pointLights } = primitiveStreams;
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
	refreshInstances

	A kept draw's rows: placed on the GPU when only matrices moved, else
	rewritten (every row when full) when anything per-row changed.
	================
	*/
	function refreshInstances(
		frame: PrepareFrame,
		group: GroupFrame,
		draw: GeometryDraw,
		offsets: Uint32Array | undefined,
		full: boolean
	): GeometryDraw {
		const placed = !full && group.instancesChanged && placeRows( frame, group, draw );
		if ( placed || !(group.instancesChanged || full) ) return draw;
		return updateInstances( frame, group, draw, offsets, full );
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
	uploadStream

	The draw's bones from the batch's palette stream. The stream's words
	hold only the rows the CPU paletted: a row the GPU pass sampled is
	written on the device (geometry-palettes.ts prepareGpuBones), so an
	upload at an unchanged revision writes nothing. Bytes written while a
	row is GPU-sampled mean the device palette was made again after this
	revision was sampled (#6118: a cloth draw released its palette's last
	reference before its replacement took one): those rows now hold words
	nobody wrote, zero matrices, and a clocked pose, which takes no new
	revision, never samples them again. A development build throws; a
	release reports it once a model as degraded.
	================
	*/
	function uploadStream( frame: PrepareFrame, group: GroupFrame, draw: GeometryDraw, p: number ) {
		const stream = group.batch.streams!.streams[p]!;
		const bytes = frame.geometry.updateBones( draw, stream.words, stream.revision ) ?? 0;
		boneUploadBytes += bytes;
		if ( !bytes || !stream.sampled.includes( 1 ) ) return;
		const model = group.rows[0]!.model;
		if ( overwritten.has( model ) ) return;
		overwritten.add( model );
		const message = `CPU palette written over GPU-sampled rows of ${model}`;
		if ( import.meta.env?.DEV ) throw Error( message );
		if ( degradations.length >= MAX_PALETTE_DEGRADATIONS ) return;
		degradations.push( { code: "gpu-palette-overwritten", message } );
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
	Cloth draws never enter the particle compute writer. A draw the CPU
	solver laid out is released only after its GPU replacement took the
	shared palette: releasing it first dropped the palette's last
	reference, which retires the buffer and its skeletal stream (#6118).
	================
	*/
	function drawCloth( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
		const geometry = frame.geometry, { rows, batch } = group, primitive = group.model.primitives[p]!;
		const instances = primitiveStreams.instances;
		const lod = rows[0]!.animationLod;
		const enabled = frame.dynamicAnimation && (lod?.fraction ?? 0) < CLOTH_CROWD_FRACTION;
		const direction = [ instances[AXIS_Z]!, instances[AXIS_Z + 1]!, -instances[AXIS_Z + 2]! ];
		const motion = { direction, speed: CLOTH_WIND_SPEED };
		const skinned = !!primitive.geometry.joints && !!primitive.geometry.weights;
		// A skinned piece of a shared-palette batch reads the body's palette
		// stream, which the GPU may sample (writeBatchRows).
		const stream = skinned ? batch.streams?.streams[p] : undefined;
		const gpu = skinned ? cloth.gpu( group, p, geometry ) : undefined;
		const solver = skinned && !gpu ? cloth.stream( group, p ) : undefined;
		// A draw laid out for the CPU solver's slots is made again for the GPU's.
		const stale = gpu?.migrated ? batch.draws[p] : undefined;
		if ( gpu ) gpu.migrated = false;
		const kept = stale ? undefined : batch.draws[p];
		const full = !kept || fullRefresh( group, primitiveStreams, stream?.mappingChanged );
		const made = kept ?? uploadPrimitive( frame, group, p, batch.instances, stream?.offsets );
		if ( stale ) geometry.release( stale );
		const draw = batch.draws[p] = refreshInstances( frame, group, made, stream?.offsets, full );
		const palette = batch.palettes[p]!;
		if ( !solver && !gpu ) {
			const vertices = cloth.vertices( group, p ).update( palette, frame.seconds, enabled, motion );
			geometry.writeVertices( draw, 0, vertices );
		} else if ( stream ) uploadStream( frame, group, draw, p );
		else uploadPalette( frame, group, draw, p );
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
	function firstSkinned( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
		const { rows, batch, fading, capacity } = group, stream = batch.streams?.streams[p];
		const draw = batch.draws[p] = uploadPrimitive( frame, group, p, batch.instances, stream?.offsets );
		const streams = primitiveStreams;
		if ( capacity === rows.length && !fading && !streams.appearance && !streams.pointLights ) return draw;
		return batch.draws[p] = updateInstances( frame, group, draw, stream?.offsets, true );
	}

	/*
	================
	keptSkinned

	A kept ordinary draw: its rows refreshed, its bones from the CPU
	palette when it has no palette stream, and a preview's view.
	================
	*/
	function keptSkinned( frame: PrepareFrame, group: GroupFrame, p: number, kept: GeometryDraw ): GeometryDraw {
		const batch = group.batch, stream = batch.streams?.streams[p];
		const full = fullRefresh( group, primitiveStreams, stream?.mappingChanged );
		const draw = batch.draws[p] = refreshInstances( frame, group, kept, stream?.offsets, full );
		if ( !stream ) uploadPalette( frame, group, draw, p );
		if ( frame.preview ) frame.geometry.updateTransform( draw, frame.view! );
		return draw;
	}

	/*
	================
	drawSkinned

	An ordinary primitive: upload once, then refresh instances when anything
	per-row changed, and the bones from the batch palette or its stream.
	================
	*/
	function drawSkinned( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
		const kept = group.batch.draws[p], stream = group.batch.streams?.streams[p];
		const draw = kept ? keptSkinned( frame, group, p, kept ) : firstSkinned( frame, group, p );
		if ( stream ) uploadStream( frame, group, draw, p );
		modifiers.updateModifiers( frame.geometry, group, draw, p, true );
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

	return {
		upload: uploadPrimitive,
		boneUploadBytes: () => boneUploadBytes,
		takeDegradations: (): Degradation[] => degradations.splice( 0 ),
		/*
		================
		beginFrame
		================
		*/
		beginFrame() {
			boneUploadBytes = 0;
		},
		/*
		================
		drawMesh

		Primitive p's mesh draw: its group's streams, the primitive's
		appearance and instances, then cloth or an ordinary draw.
		================
		*/
		drawMesh( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
			const primitive = group.model.primitives[p]!;
			prepareStreams( frame, group );
			primitiveStreams.appearance = writeAppearance( group.rows, primitive, group.batch.appearances[p] );
			primitiveStreams.instances = batches.drawnInstances( group.batch, group.rows.length );
			primitiveStreams.pointLights = group.pointLights;
			if ( primitive.cloth && !sharedCloth( group.plan, group.rows[0]! ) ) return drawCloth( frame, group, p );
			const draw = drawSkinned( frame, group, p );
			if ( group.rows[0]?.gid === 289602 ) {
				const update = wardrobe.get( group.batch )?.get( p )?.step;
				if ( update ) {
					frame.geometry.updatePositions(
						draw,
						update(
							group.rows[0].clip === "kali-silk" || group.rows[0].clip === "kali-pipa" ?
								group.rows[0].time :
								7 + frame.seconds % 4,
							group.rows[0].silkOffset
						)
					);
				}
			}
			return draw;
		},
		/*
		================
		mapSlots

		The batch's rows' actor slots after writeBatchRows placed them, for a
		GPU-culled batch: the same array while no row's actor or placement
		changes, a new one with the next revision when one does. Membership,
		not movement, changes it: a moving actor keeps its slot.
		================
		*/
		mapSlots( frame: PrepareFrame, group: GroupFrame ): Int32Array | undefined {
			if ( !frame.world || !frame.geometry.mapActors || !gpuCulled( frame, group ) ) return undefined;
			const { rows, batch } = group;
			let changed = batch.mappedSlots.length !== rows.length;
			for ( let i = 0; i < rows.length; i++ ) {
				const actor = rows[i]!;
				const slot = scene.slotFor( actor.gid, frame.transforms, sockets.jobOf( actor, frame.transforms ) );
				if ( batch.actorSlots[i] === slot ) continue;
				batch.actorSlots[i] = slot;
				changed = true;
			}
			if ( !changed ) return batch.mappedSlots;
			batch.mappedSlots = batch.actorSlots.slice( 0, rows.length );
			batch.slotRevision++;
			return batch.mappedSlots;
		}
	};
}

export type MeshDraws = ReturnType<typeof createMeshDraws>;
