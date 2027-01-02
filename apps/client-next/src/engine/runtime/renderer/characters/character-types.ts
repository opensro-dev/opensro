/*
===========================================================================

character-types.ts - the shapes the character renderer's owners share

Types only: a resident model, a draw batch, one prepare() call's frame and
one batch while its draws are built. Each value has one owner
(characters.ts names them); these are the records they hand each other.

===========================================================================
*/
import type { CharacterActor, CharacterModel } from "@/engine/contracts/character";
import type { WorldTexture } from "@/engine/contracts/texture";
import type { DungeonBlockLight } from "@/engine/contracts/scene";
import type { createCharacterRenderPlan } from "@/engine/foundation/animation/character-render-plan";
import type { createCharacterHierarchy } from "@/engine/foundation/animation/character-hierarchy";
import type { createClothVertices } from "@/engine/foundation/animation/cloth-vertices";
import type { createClothStream } from "@/engine/foundation/animation/cloth-stream";
import type { ClothGpuPlan } from "@/engine/foundation/animation/cloth-gpu-plan";
import type { ClothSchedule } from "@/engine/foundation/animation/cloth-schedule";
import type { CharacterPoseInputs } from "@/engine/foundation/animation/animation-pose";
import type { createModelMaterialClocks } from "@/engine/foundation/animation/model-material-clock";
import type { GeometryCommands, GeometryDraw, ImageCommands, ImageDraw } from "../internal/gpu-contract";
import type { createCharacterPose } from "./animation/animation";
import type { createPaletteStreams } from "./palette-streams";
import type { ParticleStream } from "./particle-streams";

export type CharacterPose = ReturnType<typeof createCharacterPose>;
/*
================
GpuCloth

A skinned cloth primitive's GPU solver, CPU half: the schedule that says
what each frame runs, and the mesh's plan (its slots, which the draw's
slot map is built from).
================
*/
// A cloth's GPU solver; migrated marks one that replaced the CPU solver a
// batch began with (before the cloth pass was ready): its draw, laid out
// for the CPU stream's slots, is made again once (drawCloth).
export type GpuCloth = { schedule: ClothSchedule; plan: ClothGpuPlan; migrated: boolean; };
export type MaterialClocks = ReturnType<typeof createModelMaterialClocks>;
export type CharacterChains = ReturnType<ReturnType<typeof createCharacterHierarchy>["update"]>["chains"];

/*
================
ModelResource

One resident model: its render plan, images and their uploaded draws,
whether this renderer owns its bytes, and the radius culling grows by.
================
*/
export type ModelResource = {
	model: CharacterModel;
	plan: ReturnType<typeof createCharacterRenderPlan>;
	// The id names an effect program: its group draws in the translucent
	// tier. Fixed by the id, so set once at admission.
	effect: boolean;
	images: WorldTexture[];
	textures: ImageDraw[];
	kaliImages?: ImageBitmap[];
	kaliDraws?: ImageDraw[];
	owned: boolean;
	bytes: number;
	radius: number;
	dependencies?: readonly string[];
	// The dependency closure is currently held on this resource's behalf:
	// its hold count crossed zero while it was resident, or it entered
	// residency already held (character-models holdModel).
	closureHeld?: boolean;
};

/*
================
RibbonBuffers

One ribbon primitive's vertex streams, sized for its batch's capacity, and
the layout of the indices its draw holds: the points of each strip, in
order (strips[0..stripCount)). Strips are packed end to end, so the indices
are a function of that list alone; stripCount -1 is a draw never indexed.
================
*/
export interface RibbonBuffers {
	readonly capacity: number;
	used: number;
	readonly positions: Float32Array;
	readonly colors: Float32Array;
	readonly uvs: Float32Array;
	readonly indices: Uint32Array;
	readonly strips: Int32Array;
	stripCount: number;
}

/*
================
CharacterBatch

One batch's storage and draws, kept across frames while its rows fit.
================
*/
export type CharacterBatch = {
	// The preview flag the batch's rows were admitted under; membership
	// is the retained gid list below, compared in place (admitBatch).
	// GPUScene decides from its retained per-index state arrays the
	// same way, never from a per-frame encoding of them.
	preview: boolean;
	// Its key in the batches map (character-batches.ts), carried so
	// the plan scans the retained batch list without map entries.
	id: string;
	capacity: number;
	gids: number[];
	draws: GeometryDraw[];
	instances: Float32Array;
	// instances' first rows * 16 words, the view the draws take: rebuilt
	// only when the row count changes (drawnInstances).
	drawn: Float32Array;
	times: Float64Array;
	// Each row's actor slot (actor-scene.ts; NO_ACTOR_SLOT: none placed this
	// frame), the view of the rows the draws map and its revision: changed
	// only when a row's actor or placement does (character-draws.ts
	// mapSlots), so a culled draw's mapping uploads once (instance-cull.ts).
	actorSlots: Int32Array;
	mappedSlots: Int32Array;
	slotRevision: number;
	palettes: Float32Array[];
	streams?: ReturnType<typeof createPaletteStreams>;
	// Emitted primitives' GPU presentation streams (particle-streams.ts).
	graphOnly: boolean;
	particles: (ParticleStream | undefined)[];
	appearances: (Float32Array | undefined)[];
	// Ribbon vertex streams by primitive, kept across frames; used is the
	// vertex count the last frame wrote.
	ribbons: (RibbonBuffers | undefined)[];
	cloth?: Map<number, ReturnType<typeof createClothVertices>>;
	clothStreams?: Map<number, ReturnType<typeof createClothStream>>;
	// By skinned cloth primitive, its GPU solver's CPU half (character-cloth.ts
	// gpu): the schedule and the mesh's plan. A batch's cloth is either here
	// or in clothStreams, chosen on first use.
	clothSchedules?: Map<number, GpuCloth>;
	// By cloth primitive, the inputs of its row's pose on the last off
	// frame it kept (ClothPalettes keep): what rebuilds that frame's
	// palette when the cloth starts again (keptClothPalette).
	clothInputs?: Map<number, CharacterPoseInputs>;
	// A value snapshot of unparented rows, or the full structured key for
	// attachments, lights, effects, previews and billboards.
	poseKey?: string | (number | boolean | string | undefined)[];
	// The frame clock when the plan last left the batch without rows (NaN:
	// it has rows; idleBatch).
	idleSince: number;
	idlePrepares: number;
	// Its model and the bytes its capacity costs (the plan charges an idle
	// batch these).
	model: string;
	bytes: number;
};

/*
================
PrepareFrame

One prepare() call's inputs and the frame-local state its phases share.
================
*/
export interface PrepareFrame {
	readonly geometry: GeometryCommands;
	readonly images: ImageCommands;
	readonly origin: number;
	readonly view: Float32Array | undefined;
	readonly crowd?: boolean;
	readonly preview: boolean;
	readonly seconds: number;
	// Whether light effects are queried, and whether the scene is at night
	// (planDeferred).
	readonly deferredEnabled: boolean;
	readonly night: boolean;
	readonly dynamicAnimation: boolean;
	// Whether this is the world's character owner (createCharacters world):
	// only it maps rows to the device actor table it publishes.
	readonly world: boolean;
	// The actors this pass draws, index for index with actors; joinDeferred
	// completes the light effects behind a query in place.
	readonly frameActors: CharacterActor[];
	readonly dungeonLights: readonly (readonly DungeonBlockLight[])[] | undefined;
	// The emission cycle of each clocked actor (cycledActor).
	readonly cycles: Map<number, number>;
	readonly byGid: ReadonlyMap<number, CharacterActor>;
	readonly chains: CharacterChains;
	// Frame-local actor matrices (transformFor's cache).
	readonly transforms: Map<number, Float32Array>;
	readonly opacity: ( actor: CharacterActor ) => number;
	readonly output: GeometryDraw[];
}

/*
================
GroupFrame

One planned batch while its draws are built: its rows, model and storage.
================
*/
export interface GroupFrame {
	// One retained record per batch (character-draws.ts groupFrame),
	// rewritten whole each frame the batch is prepared: the fields are
	// the frame's, the record is the batch's.
	readonly id: string;
	rows: CharacterActor[];
	resource: ModelResource;
	model: CharacterModel;
	plan: ModelResource["plan"];
	fading: boolean;
	modifierClocks: ReturnType<MaterialClocks["get"]> | undefined;
	batch: CharacterBatch;
	capacity: number;
	instancesChanged: boolean;
	// The rows' actor slots when the cull pass places them from the actor
	// table (mapSlots); undefined when the batch is not GPU-culled.
	actorSlots: Int32Array | undefined;
	// The rows whose instance matrices writeBatchRows changed, one coalesced
	// range [dirtyFirst, dirtyEnd); empty when first >= end.
	dirtyFirst: number;
	dirtyEnd: number;
	// Borrow the renderer's scratch for this synchronous group only.
	// Undefined when the group never fades / carries no lights.
	streamsPrepared: boolean;
	opacities: Float32Array | undefined;
	pointLights: Float32Array | undefined;
}

/*
================
PrimitiveRows

Per-row instance streams one primitive's draw consumes.
================
*/
export interface PrimitiveRows {
	instances: Float32Array;
	appearance: Float32Array | undefined;
	pointLights: Float32Array | undefined;
}
