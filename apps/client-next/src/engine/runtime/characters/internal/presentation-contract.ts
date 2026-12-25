/*
===========================================================================

presentation-contract.ts - one presentation frame's hand-offs

A type-only contract owned by characters.ts: the owners and maps the
per-actor pass borrows (ActorOwner), the frame's inputs (ActorFrame) and
shared pass (ActorPass), what each phase hands the next (ActorAppearance,
MotionDecision) and what the frame publishes (PresentationOutput). Its
sisters hold the rest: catalogue-rows.ts (what the catalogue publishes),
character-state.ts (what is kept per entity) and presentation-retention.ts
(what a steady phase retains). Every module under runtime/characters may
import these four; the phases share state only through them.

===========================================================================
*/
import type {
	ActorClocks,
	CharacterActor,
	CharacterAttachment,
	CharacterLayer,
	CharacterPointLight
} from "@/engine/contracts/character";
import type { CastState, GameplayState, Pose, VitalState } from "@/engine/contracts/gameplay";
import type { Degradation } from "@/engine/contracts/network";
import type { FollowCameraTarget } from "@/engine/contracts/scene";
import type { EntityState, TransformSkin } from "@/engine/contracts/world";
import type { FrameClocks } from "@/engine/foundation/animation/actor-clock";
import type { AnimationActivation } from "@/engine/foundation/animation/animation-activation";
import type { AnimationHolder } from "@/engine/foundation/animation/animation-emission";
import type { AnimationMetadata } from "@/engine/foundation/animation/animation-metadata";
import type { AvatarOverrideSelection } from "@/engine/foundation/animation/avatar-override";
import type { CharacterFade } from "@/engine/foundation/animation/character-fade";
import type { DressCatalog } from "@/engine/foundation/animation/equipment-appearance";
import type { ModelParticle } from "@/engine/foundation/animation/model-particles";
import type { Posture } from "@/engine/foundation/animation/posture";
import type { AppearanceChoice } from "@/engine/foundation/animation/reference-appearance";
import type { CharacterSoundContext } from "@/engine/foundation/animation/sound-selectors";
import type { StatusView } from "@/engine/foundation/animation/status-presentation";
import type { AttachedEffect } from "@/engine/foundation/gameplay/attached-effects";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";
import type { SkillLookup } from "@/engine/foundation/ui/buff-viewer";
import type { DropModel, ItemPresentation, Resource } from "./catalogue-rows";
import type {
	Auxiliary,
	CharacterPresentationState,
	GroundClock,
	PresentationAppearance,
	PresentationIdleState
} from "./character-state";
import type { PresentationDue } from "./presentation-retention";

/*
================
PresentationOutput

What one presentation frame publishes and several phases write: the drawn
actors, the dock, preview and catalogue readiness, the follow-camera target
and its fade, and the frame's failure. characters.ts owns the one instance
and passes it to each phase that writes it.
================
*/
export interface PresentationOutput {
	displayed: Map<number, CharacterActor>;
	// The clocks displayed was published with (actor-clock.ts).
	displayedClocks: ActorClocks;
	failure: string | null;
	// The thrown value behind failure, when a phase caught one: the
	// incident report needs its stack, the HUD line only its text (#2559).
	failureCause: unknown;
	cameraTarget: FollowCameraTarget | null;
	cameraFade: ({ gid: number; time: number; } & CharacterFade) | null;
	previewReady: boolean;
	dockReady: boolean;
	commonReady: boolean;
	// Skipped cosmetic steps the session survives (a model without a
	// timeline for this action): reported once each as degraded, never a
	// failure. recordDegradation (foundation/session/degradation-record.ts)
	// is the one writer; takePresentationDegradations (characters.ts) drains
	// them.
	degradations: Degradation[];
	degradedKeys: Set<string>;
}

/*
================
ActorOwner

The owners and maps present borrows. Every member keeps its identity for the
presenter's lifetime: the catalogue (published) and the outputs (output) are
mutated in place, never replaced, so reading them each frame is current. Each
service is typed by the members this phase calls.
================
*/
export interface ActorOwner {
	// The frame's off-view tiers (presentation-view.ts), sorted in beginFrame.
	readonly view: { tier( gid: number ): "awake" | "listening" | "asleep"; };
	// Republishes the actor and clocks gid was last shown with into frame;
	// false when it was never shown (presentation-view.ts keepShown).
	readonly keepShown: ( gid: number, frame: Pick<ActorFrame, "next" | "clocks"> ) => boolean;
	readonly activeSkin: ( entity: EntityState ) => TransformSkin | undefined;
	readonly allocateActor: () => number;
	readonly appearances: Map<number, PresentationAppearance>;
	readonly avatarOverrides: Map<number, AvatarOverrideSelection>;
	readonly committedAuxiliary: Map<number, readonly Auxiliary[]>;
	readonly concealmentSkills: ( catalog: readonly SkillMetadata[] | undefined ) => SkillLookup;
	readonly displayedDependencies: Map<number, readonly string[]>;
	readonly effects: {
		// The same object while every field holds (effects.ts).
		appearance( gid: number ): Readonly<{
			weaponHidden: boolean;
			materialTint: readonly [number, number, number] | undefined;
			scale: number;
			pointLight?: CharacterPointLight;
			boneRotation?: CharacterActor["boneRotation"];
		}>;
		hostMotions(
			gid: number
		): readonly Readonly<
			{ key: string; started: number; stoppedAt: number | undefined; set: string; id: number; }
		>[];
	};
	// Port-only, custom: the sheets of what characters wear (contracts/decor.ts).
	readonly decor?: import("@/engine/contracts/decor").DecorPictures;
	readonly entityLod: {
		crowded(): boolean;
		distance( gid: number ): number;
		fraction( gid: number ): number;
	};
	readonly footContact: (
		entity: EntityState,
		actors: readonly CharacterActor[],
		actor: CharacterActor,
		pose: Pose,
		right: boolean,
		seconds: number
	) => void;
	readonly groundClocks: Map<number, GroundClock>;
	readonly health: { dead( gid: number ): boolean; } | undefined;
	readonly output: PresentationOutput;
	readonly posePresentation: {
		moving( gid: number ): boolean;
		pose( gid: number, target: Pose, now: number, settledTranslation?: boolean ): Pose;
		carry( gid: number, displayed: Pose ): void;
	};
	readonly published: {
		readonly catalog: ReadonlyMap<number, Resource>;
		readonly animationStates: ReadonlyMap<string, Record<string, AnimationMetadata>>;
		readonly bloodEffects: ReadonlyMap<string, readonly [string | null, string | null]>;
		readonly dress: DressCatalog;
		readonly dropModels: Record<string, DropModel>;
		readonly effectAnchors: ReadonlyMap<
			string,
			{ readonly bone: string | null; readonly offset: readonly [number, number, number]; }
		>;
		readonly heightFactors: ReadonlyMap<string, number>;
		readonly heights: ReadonlyMap<string, number>;
		readonly itemIds: ReadonlyMap<string, number>;
		readonly items: Record<string, ItemPresentation>;
		readonly manifest: number;
		readonly manifests: readonly string[];
		readonly nativeMotionUrls: ReadonlyMap<string, ReadonlyMap<string, string>>;
		readonly shadowSizes: ReadonlyMap<number, number>;
		readonly soundProfiles: ReadonlyMap<string, string>;
	};
	readonly referenceAppearances: { get( gid: number ): AppearanceChoice | undefined; };
	readonly renderer: {
		setCharacterAssembly( id: string, base: string, parts: readonly CharacterAttachment[] ): void;
		// Port-only, not native: the Experimental enchant sparks; absent is off.
		enchantSparks?(): boolean;
	};
	readonly resourceFor: ( entity: EntityState ) => Resource | undefined;
	readonly resources: {
		animation( body: string, name: string, path: string ): boolean;
		duration( path: string, clip: string ): number;
		/** True while the source waits out a failure's retry. */
		failed( path: string ): boolean;
		/** True once the source is absent or stale for this page: it never arrives. */
		gone( path: string ): boolean;
		plan( paths: readonly string[] ): boolean;
		prioritize( paths: readonly string[] ): void;
		ready( path: string ): boolean;
	};
	readonly skillObjects: {
		frame(
			entity: EntityState,
			seconds: number,
			resources: { ready( path: string ): boolean; plan( paths: readonly string[] ): boolean; },
			viewer?: {
				localGid: number;
				effects: readonly AttachedEffect[];
				skill: ( id: number ) => SkillMetadata | undefined;
			}
		): { actor: CharacterActor; paths: string[]; particles: readonly ModelParticle[]; } | null;
	};
	readonly soundSurface: ( pose: Pose ) => string | undefined;
	readonly sounds: {
		advance(
			gid: number,
			clip: string,
			started: number,
			time: number,
			loop: boolean,
			definition: AnimationMetadata | undefined,
			now: number,
			source: () => {
				profile: string;
				position: readonly [number, number, number];
				surface?: string;
				context: CharacterSoundContext;
			},
			lane?: string | AnimationActivation
		): void;
		retainActivations( gid: number, active: ReadonlySet<AnimationActivation> ): void;
	};
	readonly states: Map<number, CharacterPresentationState>;
	readonly statusOwner: { view( gid: number, mask: number, bodyVisual: number ): StatusView; };
	readonly wornEquipment: (
		entity: EntityState,
		gameplay: GameplayState | null
	) => readonly {
		readonly slot: number;
		readonly refObjId: number;
		readonly typeFlags: number;
		readonly plus: number;
	}[];
	readonly presentationState: {
		readonly idleStates: ReadonlyMap<number, PresentationIdleState>;
		readonly combatStanceEnds: ReadonlyMap<number, number>;
	};
	readonly due: PresentationDue;
}

/*
================
ActorFrame

The current frame's inputs: the step's arguments, what earlier phases built
this frame, and the frame probe (assigned after construction).
================
*/
export interface ActorFrame {
	readonly actionLayersByActor: ReadonlyMap<number, CharacterLayer[]>;
	readonly active: Set<number>;
	readonly animationDeltaMs: number;
	readonly castByActor: ReadonlyMap<number, CastState>;
	// The frame's drawn poses, resolved once in presentPoses (#1442c).
	readonly drawnPoses: ReadonlyMap<number, Pose>;
	readonly entities: readonly EntityState[];
	readonly entitiesByGid: ReadonlyMap<number, EntityState>;
	readonly gameplay: GameplayState | null;
	readonly hitByActor: ReadonlyMap<
		number,
		{ token: string; at: number; damage: number; critical: boolean; downAt?: number; }
	>;
	readonly localMover: ( gid: number ) => boolean;
	readonly logicalPose: ( entity: EntityState ) => Pose;
	readonly nativeServerName: string | undefined;
	readonly next: Map<number, CharacterActor>;
	// The clocks of the actors next republishes unchanged (actor-clock.ts).
	readonly clocks: FrameClocks;
	readonly normalFortressClothes: boolean;
	readonly pendingDeaths: ReadonlySet<number>;
	readonly probe: { detailBegin( stage: string ): void; detailEnd( stage: string ): void; } | undefined;
	readonly sampleActorDetails: boolean | undefined;
	readonly seconds: number;
	readonly selected: readonly EntityState[];
	readonly selectedGids: ReadonlySet<number>;
	readonly soundContext: (
		entity: EntityState,
		skill?: number,
		critical?: boolean
	) => CharacterSoundContext;
	readonly vitalsByGid: ReadonlyMap<number, VitalState>;
	readonly waitingActors: ReadonlySet<number>;
}

/*
================
FadeFrame

What a spawn fade reads and writes on one frame: the actors it fades, their
clock table (a faded copy keeps its actor's entry) and the frame time.
================
*/
export interface FadeFrame {
	readonly next: Map<number, CharacterActor>;
	readonly clocks: FrameClocks;
	readonly seconds: number;
}

/*
================
ActorPass

What one presentation pass shares across its actors: the holders the frame
finishes with, and the local player found once per frame.
================
*/
export interface ActorPass {
	readonly animationHolders: AnimationHolder[];
	readonly particleHolders: { actor: CharacterActor; particles: readonly ModelParticle[]; }[];
	readonly localEntity: EntityState | undefined;
	// presentation-view.ts: this entity is off view but in hearing, so its
	// motion and sound keys advance and nothing is published.
	listening: boolean;
}

/*
================
MotionDecision

What actor-motion.ts decide hands advance (actor-advance.ts) for one
actor this frame: its retained state, the layers to play at this frame's
time, the overlay installations decide bound, and the choices the
published actor is built from.
================
*/
export interface MotionDecision {
	readonly state: CharacterPresentationState;
	readonly nativePose: Pose;
	readonly renderPose: Pose;
	// Advance writes each dispatched layer back in place.
	readonly layers: CharacterLayer[];
	// The overlay installations bound this frame; advance drops the others.
	readonly activationKeys: ReadonlySet<string>;
	readonly installations: Map<string, AnimationActivation>;
	readonly cast: CastState | undefined;
	readonly dead: boolean;
	readonly authorityDead: boolean;
	readonly seat: number | undefined;
	readonly clip: string;
	readonly looping: boolean;
	readonly posture: Posture | undefined;
	readonly armedIdle: string;
	// The action mask after this frame's transitions (0x200: state 9, feet).
	readonly actionMask: number;
	// decide changed no retained state and nothing it decided depends on
	// the clock but the locomotion layers: with the same stamp next frame
	// it would decide the same, so advance may run on this decision again.
	readonly steady: boolean;
	// This frame reused the retained decision instead of deciding.
	readonly reused: boolean;
}

/*
================
ActorAppearance

The appearance phase's result for one character: its resource and the
dependencies, auxiliary, particle, override and default-wear commits the
motion phase publishes with its actor.
================
*/
export interface ActorAppearance {
	readonly resource: Resource;
	readonly model: string;
	readonly dependencies: readonly string[];
	readonly auxiliaryCommit: readonly Auxiliary[] | undefined;
	readonly particleCommit: readonly ModelParticle[] | undefined;
	readonly overrideCommit: readonly number[] | undefined;
	readonly defaultWearCommit: readonly string[] | undefined;
}
