/*
===========================================================================

character.ts - the character model, actor and attachment contracts

What the asset worker delivers for a character, item or effect source
(CharacterModel, with retained bitmaps or native mip blocks beside it) and what the
page asks the renderer to draw (CharacterActor). CharacterSource is the
worker-only form that still holds encoded image containers.

===========================================================================
*/
import type { Geometry } from "./geometry";
/*
================
CharacterNode

Authored skeleton hierarchy and local rest transforms.
================
*/
export interface CharacterNode {
	readonly name: string;
	readonly parent: number;
	readonly translation: readonly number[];
	readonly rotation: readonly number[];
	readonly scale: readonly number[];
	readonly matrix?: readonly number[];
}
/*
================
CharacterChannel

One typed animation channel targeting an authored skeleton node.
================
*/
export interface CharacterChannel {
	readonly node: number;
	readonly path: "translation" | "rotation" | "scale";
	readonly interpolation: "LINEAR" | "STEP" | "CUBICSPLINE";
	readonly times: Float32Array;
	readonly values: Float32Array;
}
/*
================
CharacterGpuLayer

One live layer of a GPU-sampled pose: its clip, local time, weight and
whether it is an event layer (event layers commit before timed ones).
A clocked layer (clock) is evaluated from the shared render clock on the
GPU instead: its loop says whether its time wraps.
================
*/
export interface CharacterGpuLayer {
	readonly clip: CharacterClip;
	readonly time: number;
	readonly weight: number;
	readonly event: boolean;
	readonly loop: boolean;
	readonly clock: LayerClock | undefined;
}

/*
================
CharacterGpuSample

One pose as the GPU skeleton pass samples it (CharacterPose.gpuSample): its
live layers, event layers first, each lane in the CPU mixer's order. Per
node and path the pass mixes the layers of one lane that animate it by
weight, then commits each lane into the headroom the earlier left, from
the rest pose: the CPU mixer's result (animation-pose.ts sampleLayers).
================
*/
export interface CharacterGpuSample {
	readonly layers: readonly CharacterGpuLayer[];
	// Body volume index (0 to 4, 2 the default) and sex: the radial scale of
	// each bone's global matrix (body-shape.ts bodyBoneScale).
	readonly volume: number;
	readonly female: boolean;
	// The node a bone rotator turns (-1 for none) and its quaternion, applied
	// after the sampled local rotation.
	readonly rotatedNode: number;
	readonly rotation: ArrayLike<number>;
}

/*
================
CharacterClip

A named set of channels sharing the authored clip duration.
================
*/
export interface CharacterClip {
	readonly name: string;
	readonly duration: number;
	readonly channels: readonly CharacterChannel[];
}
/*
================
CharacterPrimitive

Geometry and native material bindings for one skinned or effect primitive.
================
*/
export interface CharacterPrimitive {
	readonly cloth?: import("@/engine/foundation/animation/cloth").ClothData;
	readonly modifierSource?: {
		readonly material: import("./scene").WorldMaterial;
		readonly index: number;
		readonly modifiers: import("@/engine/foundation/rendering/scenery-modifiers").SceneryModifiers;
	};
	readonly particleEmitter?: number;
	/** spline: only RenderLinkPipe smooths its chain (AF9020); LinkDPipe
	 * (AF8E80) and LinkObj (AF73A0) draw the raw chain. */
	readonly ribbon?: { readonly widths: Float32Array; readonly fps: number; readonly spline: boolean; };
	readonly emission?: {
		readonly capacity?: number;
		readonly loop?: boolean;
		readonly births: readonly number[];
		readonly lifetime: number;
		readonly follow?: boolean;
	};
	readonly particleProgram?: import("@/engine/foundation/animation/particle-program").ParticleProgram;
	readonly billboard?: "camera" | "y" | "v";
	readonly materialFrames?: {
		readonly sampling?: "step";
		readonly fps: number;
		readonly colors: Float32Array;
		readonly windows: Float32Array;
	};
	readonly name: string;
	readonly node: number;
	readonly joints: readonly number[];
	readonly inverseBind: Float32Array;
	readonly geometry: Geometry;
	readonly image: number;
	readonly environmentImage?: number;
	readonly equipmentGlow?: import("@/engine/foundation/rendering/equipment-glow").EquipmentGlow;
}
/*
================
CharacterModel

Immutable scene data delivered separately from its owned texture resources.
================
*/
export interface CharacterModel {
	// The base resource's authored box (CResObject +0x280) in model space:
	// the native pick box. Absent on models with no resource (effects).
	readonly aggregateBox?: import("@/engine/foundation/rendering/picking").PickBounds;
	readonly equipmentGlows?: Record<
		string,
		readonly import("@/engine/foundation/rendering/equipment-glow").EquipmentGlow[]
	>;
	readonly particleGraph?: readonly import("@/engine/foundation/animation/particle-graph-plan").ParticleEmitter[];
	readonly nodes: readonly CharacterNode[];
	readonly primitives: readonly CharacterPrimitive[];
	readonly clips: readonly CharacterClip[];
	// Textures arrive beside the model as bitmaps or native mip resources.
	// Only dimensions live here; encoded PNGs never leave the asset worker.
	readonly images: readonly CharacterImage[];
}
/*
================
CharacterImage

Dimensions retained for admission checks without retaining encoded PNG bytes.
================
*/
export interface CharacterImage {
	readonly width: number;
	readonly height: number;
}
// A decoded GLB or effect program inside the asset worker, before its
// embedded images become bitmaps or transferable native mip levels.
/*
================
CharacterSource

Worker-local model data before image decoding and ownership transfer.
================
*/
export interface CharacterSource extends Omit<CharacterModel, "images"> {
	readonly images: readonly {
		readonly bytes: Uint8Array;
		readonly mime: string;
	}[];
}
/*
================
LayerClock

How a layer's time and weight run on after a frame, so the GPU evaluates
them from the one shared render clock (device/skeletal-samples.ts). At
presentation seconds at, the time is time and the weight weight, both
before any clamp; each advances rate and weightRate a second. The time is
then clamped to [0, end] (NO_CLOCK_END for none) and wrapped by its
clip when the layer loops,
the weight clamped to [0, 1]: the producer's own clamps, so the time and
weight fields of the layer are this line read at the frame's seconds.

A later frame's layer on the same line is the same layer: its pose takes
no new revision and nothing is uploaded (animation-pose.ts sameLine).
================
*/
export interface LayerClock {
	readonly at: number;
	readonly time: number;
	readonly rate: number;
	readonly weight: number;
	readonly weightRate: number;
	readonly end: number;
}
/*
================
CharacterLayer

An event or timed animation layer with explicit activation and blend
weight; clock, when the producer knows it, is the line its time and
weight follow (LayerClock).
================
*/
export interface CharacterLayer {
	readonly clock?: LayerClock;
	readonly rate?: number;
	readonly clip: string;
	readonly time: number;
	readonly loop: boolean;
	readonly weight: number;
	readonly lane: "event" | "timed";
	readonly activation?: import("@/engine/foundation/animation/animation-activation").AnimationActivation;
}
/*
================
CharacterPointLight

Native actor-light inputs projected into the scene region.
================
*/
export interface CharacterPointLight {
	readonly pose: { readonly regionId: number; readonly x: number; readonly y: number; readonly z: number; };
	readonly ambient: readonly [number, number, number];
	readonly diffuse: readonly [number, number, number];
	/** The falloff's linear term: the diffuse contribution is divided by
	 * (attenuationConstant + attenuation * distance + attenuationQuadratic *
	 * distance^2). Effect lights leave the constant and the quadratic term
	 * at 0, the authored 1 / (k * d) glow; dungeon block lights carry their
	 * authored constant and quadratic terms (DunBlockLightEntry). */
	readonly attenuation: number;
	readonly attenuationConstant?: number;
	readonly attenuationQuadratic?: number;
	readonly range: number;
}
/*
================
CharacterActor

Per-instance render state referencing a resident model rather than owning one.
================
*/
export interface CharacterActor {
	/** Native reference field +0x110; absent for non-character effects/items. */
	readonly shadowSize?: number;
	readonly shadowAttachment?: boolean;
	readonly modifierId?: number;
	readonly modelAnimation?: import("@/engine/foundation/animation/model-animation").ModelAnimationState;
	readonly animationLod?: {
		readonly fraction: number;
		readonly crowded: boolean;
		readonly optional?: boolean;
		readonly local?: boolean;
	};
	/** A scenery emitter's holder (its placement) was in the last view
	 * (world.ts scenery). false stops the emitter's clock: an object attached
	 * to a compound ticks only on a frame its compound is visible (A9EFB0). */
	readonly holderVisible?: boolean;
	readonly deferredParticle?: {
		readonly offset: number;
		readonly nightOnly?: boolean;
		readonly lodHidden?: boolean;
	};
	/** Retail CICMonster/CICUser class membership; retained through corpse departure. */
	readonly blindable?: boolean;
	/** Another player's COS, which the Experimental V row also hides (port-only). */
	readonly blindableCompanion?: boolean;
	/** CIItem labels anchor five world units above the ground, independent of model bounds. */
	readonly groundItem?: boolean;
	readonly pointLight?: CharacterPointLight;
	readonly bloodEffects?: readonly [string | null, string | null];
	/** Equipment-selected idle for the independently animated inventory model. */
	readonly previewClip?: string;
	readonly effectBasis?: readonly [number, number, number, number, number, number, number, number, number];
	/** Keep the socket transform alive after stopping a projectile model. */
	readonly drawGeometry?: boolean;
	readonly materialTint?: readonly [number, number, number];
	readonly heightFactor?: number;
	readonly effectBaseScale?: number;
	/** EFP size is absolute; the socket supplies position/orientation only. */
	readonly absoluteEffectScale?: boolean;
	/** Stop new particle births at this actor-local time; existing particles finish. */
	readonly emissionEnd?: number;
	readonly effectRotation?: { readonly axis: "x" | "y" | "z"; readonly angle: number; };
	readonly effectAnchor?: { readonly bone: string | null; readonly offset: readonly [number, number, number]; };
	readonly height?: number;
	readonly pickable?: boolean;
	/** An unpickable actor a filtered pick still takes: a dead player, which
	 * World_PickEntityAtScreenPoint (692680) admits when the world click
	 * holds SHIFT or the local player is dead (698740's filter flag). */
	readonly pickWhenFiltered?: boolean;
	/** A linked ride's rider: a pick on the ride answers with this gid
	 * (World_PickEntityAtScreenPoint 692680 reads the ride's +0x2A4). */
	readonly pickOwner?: number;
	/** Port-only, not native: a fortress structure, picked by its drawn body
	 * above its footing rather than its box (character-pick.ts
	 * structureMeshDepth). */
	readonly pickByMesh?: boolean;
	/** Port-only, not native: the dungeon navmesh room the actor's holder
	 * stands in, copied from its entity at frame assembly. Publication
	 * resolves the live entity first; the stamp is the fallback for actors
	 * whose holder has left (sinking corpses, detached particle tails). */
	readonly dungeonBlock?: number;
	readonly bodyVolume?: { readonly index: number; readonly female: boolean; };
	readonly opacity?: number;
	/** A skill/orb effect entity: its owner's model fades do not reach it
	 * (character-fade.ts attachedOpacity). */
	readonly effectEntity?: boolean;
	readonly layers?: readonly CharacterLayer[];
	/** A CCompChar bone rotator (spine-aim.ts): the bone and its rotation in
	 * model space, multiplied after the sampled local rotation. */
	readonly boneRotation?: { readonly bone: string; readonly rotation: readonly [number, number, number, number]; };
	readonly attachment?: {
		readonly gid: number;
		readonly bone: string;
		readonly offset: readonly [number, number, number];
		readonly rootIfMissing?: boolean;
		readonly root?: boolean;
		/** native: the 8D6880 holder matrix for an .efp program; native-bsr: the
		 * same matrix for a compiled (Z-flipped) BSR mesh. */
		readonly basis?: "native" | "native-bsr" | "bsr" | "compound";
		/** A worn item's emitted effect (model-emission.ts): the doll and the
		 * viewer take it whichever bone it rides (portrait-source.ts). */
		readonly worn?: boolean;
		/** native / native-bsr named bones: false is binding +0x08 == 0 ('@Bone'),
		 * where 8D6880 replaces the bone and root rotation with identity and
		 * keeps only the position. Absent keeps the rotation. */
		readonly keepRotation?: boolean;
		readonly modelScale?: number;
		readonly rotation?: Float32Array;
		/** Root attachments only: a fixed world yaw replacing the owner's rotation
		 * (a victim-anchored hit effect keeps the caster's facing, 8D5440). */
		readonly facing?: import("@/engine/foundation/math/angles").Radians;
		/** Root attachments only: the effect stands at the character's ground
		 * position. For a rider that is the ride's root, not the saddle. */
		readonly ground?: boolean;
	};
	readonly mountedOn?: number;
	readonly gid: number;
	readonly model: string;
	readonly pose: Omit<import("./gameplay").Pose, "angle"> & {
		readonly yaw: import("@/engine/foundation/math/angles").Radians;
	};
	readonly clip: string;
	readonly time: number;
	// The line time follows: the one layer's that plays clip, else the base
	// clip's from its start. With no layers it also poses the clip; a
	// layered actor is posed by its layers' lines.
	readonly clock?: LayerClock;
	readonly loop: boolean;
	readonly scale: number;
}
/*
================
ActorClock, ActorClocks

The clocks of a published actor: what changes on a frame its other fields
hold. A producer that republishes the same frozen actor hands its clocks in
an ActorClocks entry beside it, keyed by that actor object; an actor with
no entry carries its own (foundation/animation/actor-clock.ts actorClock).

An entry's base is the producer's promise that the actor equals that
earlier frozen actor in every field but its clocks and its pose: a steady
walker is published as its kept actor moved, and the renderer copies only
the clocks and the pose. A copy that changes any other field never keeps
the base (actor-clock.ts ownClock).
================
*/
export type ActorClock = Pick<CharacterActor, "time" | "clock" | "layers" | "modelAnimation"> & {
	readonly base?: CharacterActor;
};
export type ActorClocks = ReadonlyMap<CharacterActor, ActorClock>;

/*
================
CharacterSlots

The presented actors as persistent slots (#6049 S3, character-slots.ts):
a slot keeps its index while its gid lives, so the renderer ingests only
the slots whose changed bits are set (dirty) and the indices that left
(freed). The producer owns every object here; the renderer writes only
slot.changed = 0 after it ingests the slot. slot.clock is this frame's
entry (ping-pong, actor-clock.ts): read its fields, never keep it. A
clean slot's record and clock are last frame's; its time is either last
frame's (an actor off view, held) or, when lined, lineSampleTime(clock,
seconds); a lined layer's time and weight are lineSampleTime and
lineWeight of its line. order lists the slot indices in publication
order (cap and draw order); it is the same array while that order holds.
================
*/
export const SLOT_BORN = 1;
export const SLOT_RECORD = 2;
export const SLOT_CLOCK = 4;
export interface CharacterSlot {
	readonly gid: number;
	readonly actor: CharacterActor;
	readonly clock: ActorClock | undefined;
	changed: number;
}
export interface CharacterSlots {
	readonly seconds: number;
	readonly slots: readonly (CharacterSlot | undefined)[];
	readonly dirty: readonly number[];
	readonly freed: readonly number[];
	readonly order: readonly number[];
}
/*
================
CharacterAttachment

Equipment assembly references and the slots or branches they replace.
================
*/
export interface CharacterAttachment {
	readonly branches?: {
		readonly slot: number;
		readonly entries: readonly import("@/engine/foundation/animation/equipment-sockets").EquipmentBranch[];
	};
	// glowRef: the item whose glow rows draw, when not refObjId's own (an
	// event copy under "Enhanced item glow", EquipmentRecord.glowFrom).
	readonly equipment?: {
		readonly refObjId: number;
		readonly plus: number;
		readonly enhanced?: boolean;
		readonly glowRef?: number;
		// Port-only, custom (decor.ts): the light its wearer has, in place of
		// the item's own glow.
		readonly light?: import("./decor").DecorLight;
	};
	readonly model: string;
	readonly parts: readonly string[];
	readonly covers: readonly number[];
	// The body primitives (by material name) that draw this attachment's
	// first image instead of their own: the fortress banner's crest
	// (fortress-flags.ts, client 4B89F0 -> A962A0 texture override).
	readonly skins?: readonly string[];
}
