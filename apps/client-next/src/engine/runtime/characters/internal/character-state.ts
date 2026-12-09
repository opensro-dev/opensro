/*
===========================================================================

character-state.ts - what presentation retains for each entity

A type-only contract owned by characters.ts: the state a presented
character keeps from frame to frame (its animation, action, posture and
retained decisions), its assembled appearance, idle state and disappearing
body, and a ground item's clock and drop.

===========================================================================
*/
import type { CharacterActor, CharacterAttachment, CharacterLayer, LayerClock } from "@/engine/contracts/character";
import type { Pose } from "@/engine/contracts/gameplay";
import type { EntityState } from "@/engine/contracts/world";
import type { AnimationActivation } from "@/engine/foundation/animation/animation-activation";
import type { createAnimationDispatch } from "@/engine/foundation/animation/animation-dispatch";
import type { AnimationMetadata } from "@/engine/foundation/animation/animation-metadata";
import type { Disappear } from "@/engine/foundation/animation/disappear";
import type { AuxiliaryEntry, DressCatalog } from "@/engine/foundation/animation/equipment-appearance";
import type { GroundVisualClock } from "@/engine/foundation/animation/ground-visual";
import type { LocomotionBlend } from "@/engine/foundation/animation/locomotion-blend";
import type { createModelAnimation } from "@/engine/foundation/animation/model-animation";
import type { ModelParticle } from "@/engine/foundation/animation/model-particles";
import type { Posture } from "@/engine/foundation/animation/posture";
import type { RandomIdle } from "@/engine/foundation/animation/random-idle";
import type { skillMotionResolveAnimation } from "@/engine/foundation/animation/skill-motion-resolve";
import type { StructureGateMotion } from "@/engine/foundation/animation/structure-gate";
import type { CastFacing } from "@/engine/foundation/gameplay/cast-facing";
import type { DropModel, ItemPresentation, Resource } from "./catalogue-rows";
import type { AppearanceRetained, KeptRecord, MotionRetained } from "./presentation-retention";

/*
================
ActionInput

Only changes to these values request an action transition. Retain the values
instead of allocating and serializing the same key for every rendered actor.
================
*/
export interface ActionInput {
	readonly dead: boolean;
	readonly sitting: boolean;
	readonly stall: boolean;
	readonly mountedOn: number;
	readonly movementMode: number | undefined;
	readonly requestedMoving: boolean;
	readonly movementRevision: number;
	readonly posture: string;
	readonly waiting: boolean;
	readonly casting: boolean;
}

/*
================
CharacterPresentationState

One presented character's retained animation, action and posture state,
keyed by gid in characters.ts's states map.
================
*/
export interface CharacterPresentationState {
	modifierId: number;
	feedbackSettled?: boolean;
	modifierResource?: Resource;
	modifierLayers?: readonly CharacterLayer[];
	activations?: Map<string, AnimationActivation>;
	dispatch?: ReturnType<typeof createAnimationDispatch>;
	modelAnimation?: ReturnType<typeof createModelAnimation>;
	castFacing?: CastFacing;
	// The drawn yaw (heading words) a finished cast facing left behind:
	// 8DC440 wrote it (CICharactor_SetYaw), so the body turns back from it
	// to the drawn pose's own yaw at 86CBA0's rate until they meet. `at`
	// is the frame clock the turn last advanced at.
	castYawRelease?: { angle: number; at: number; };
	navigationHold?: {
		revision: number;
		pose: Pose;
		logical: Pose;
		mode: number | undefined;
	};
	// The pose drawn on the previous frame, one object for the actor's life
	// written in place (actor-advance.ts drawnPose): a reader that keeps it
	// copies it. A server burst that stops the walk and starts the cast
	// together (0xB2F5 with 0xB245) has already spent its correction inside
	// posePresentation by the time actor-motion sees the cast, so the WAIT
	// hold takes this pose, not the corrected one the same frame's pose()
	// returned.
	lastDrawnPose?: Pose;
	// The installations the last advance kept, refilled by each advance.
	retainedActivations?: Set<AnimationActivation>;
	actionRevision?: number;
	actionMode?: number;
	actionMask?: number;
	actionInput?: ActionInput;
	actionHeight?: { from: number; to: number; at: number; };
	dead?: boolean;
	sitting?: boolean;
	postureClip?: string;
	postureStarted?: number;
	stallMotion?: CharacterPresentationState["combatIdle"];
	combatIdle?: {
		body: Resource;
		metadata: Record<string, AnimationMetadata> | undefined;
		set: string;
		motion: ReturnType<typeof skillMotionResolveAnimation>;
	};
	clip: string;
	started: number;
	// The base clip's line, anchored at started (actor-advance.ts baseClock):
	// kept while started holds, so a steady body publishes one line object.
	baseLine?: LayerClock;
	frozenSample?: number;
	rateSample?: number;
	rateClock?: number;
	locomotion?: LocomotionBlend;
	hitToken?: string;
	hitStarted?: number;
	hitCritical?: boolean;
	pickupRevision?: number;
	pickupStarted?: number;
	equipmentParticles?: readonly ModelParticle[];
	defaultWear?: { resource: Resource; keys: readonly string[]; };
	fortressIndex?: number;
	// The last steady decision and the inputs it was taken from
	// (MotionRetained); undefined after any frame that was not steady.
	motion?: MotionRetained;
	// The last steady resolve (actor-appearance.ts) and its inputs
	// (AppearanceRetained); undefined after any resolve that was not steady.
	appearance?: AppearanceRetained;
	// The actor the last steady decision published and the inputs of its
	// fields (KeptRecord); undefined after any frame that was not steady.
	record?: KeptRecord;
	// The actor this state last published, whichever path built it: a
	// rebuilt actor carries its value objects forward while their values
	// hold (actor-advance.ts carried).
	published?: CharacterActor;
}

/*
================
Auxiliary
================
*/
export type Auxiliary = { id: number; entry: AuxiliaryEntry; };

/*
================
PresentationAppearance

A character's last assembled appearance: its resolved model, worn parts,
particles and auxiliary attachments, and the signature that decides reuse.
================
*/
export interface PresentationAppearance {
	resource: Resource;
	dress: DressCatalog;
	items: Record<string, ItemPresentation>;
	signature: string;
	defaultWear: readonly string[];
	particles: readonly ModelParticle[];
	parts: CharacterAttachment[];
	auxiliary: readonly Auxiliary[];
	avatarIds: readonly number[];
	model: string;
	dependencies: readonly string[];
}

/*
================
PresentationIdleState

Persistent posture and idle timing shared by the state and actor phases.
================
*/
export interface PresentationIdleState {
	x: number;
	z: number;
	region: number;
	idle: RandomIdle;
	// A fortress structure's open/shut motion (structure-gate.ts).
	gate?: StructureGateMotion;
	posture?: Posture;
	emoteRevision?: number;
	downDeath?: boolean;
	// 8E64F0, decided once on entering death: the body shows its death model,
	// and the death one-shot (motion 4) plays over deathLoop (0x24).
	deathEntered?: boolean;
	deathModel?: boolean;
	deathAction?: boolean;
	attachmentsHidden?: boolean;
}

/*
================
PresentationDisappear

Retired body and attachment presentation retained until its fade completes.
================
*/
export type PresentationDisappear = Disappear & {
	children?: readonly CharacterActor[];
	particles: readonly ModelParticle[];
	animation?: {
		resource: Resource;
		dispatch: ReturnType<typeof createAnimationDispatch>;
		selection: ReturnType<typeof createModelAnimation>;
	};
};

/*
================
GroundClock

A ground item's presentation record (ground-drops.ts): its visual
clock (ground-visual.ts), its fanfare's length and modifier id, and the
actor last published for it. That actor is republished, unchanged, while
every field it was built from holds, and its time is published as a clock
line (createTimeEntries): a lying item's slot stays clean (character-
slots.ts), as an Unreal static mesh's render proxy stays registered until
something about it changes.
================
*/
export type GroundClock = GroundVisualClock & {
	duration: number;
	modifierId: number;
	actor?: CharacterActor;
	drop?: GroundDrop;
	// The entity record a lying drop last resolved from (ground-drops.ts
	// lyingDrop). The presentation replaces a record only when its update
	// arrives, so the same record is the same drop.
	lying?: EntityState;
};

/*
================
GroundDrop

What a ground item draws, resolved from its item, region, fortress world,
type flags and appear byte against one published manifest (ground-
drops.ts groundDrop): its drop model, the gold fanfare it drops in
with, the paths both need resident, and the model whose particles glow
on it. Kept on its GroundClock while every input holds, so a lying item
resolves nothing again.
================
*/
export type GroundDrop = {
	readonly refObjId: number;
	readonly regionId: number;
	readonly worldId: number;
	readonly typeFlags: number;
	readonly appear: number | undefined;
	readonly manifest: number;
	readonly items: unknown;
	readonly dropModels: unknown;
	readonly drop: Pick<DropModel, "glb" | "clips" | "clipLoop" | "ambientParticles">;
	readonly fanfare: DropModel | undefined;
	readonly paths: readonly string[];
	readonly glow: Pick<DropModel, "ambientParticles"> | undefined;
};
