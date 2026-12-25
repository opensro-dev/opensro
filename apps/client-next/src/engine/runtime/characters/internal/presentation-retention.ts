/*
===========================================================================

presentation-retention.ts - what a steady phase retains, and when it is due

A type-only contract owned by characters.ts. A phase whose inputs did not
change since the frame before publishes what it published then: resolve
(actor-appearance.ts), decide (actor-motion.ts) and the published record
(actor-advance.ts) each read their inputs into a stamp, retain their
result with it, and run again only when the due rules (presentation-due.ts)
say the stamp moved. A retained result stands only on the very next frame.

===========================================================================
*/
import type { CharacterActor, CharacterAttachment } from "@/engine/contracts/character";
import type { DecorLights } from "@/engine/contracts/decor";
import type { CastState, GameplayState } from "@/engine/contracts/gameplay";
import type { EntityState, TransformSkin } from "@/engine/contracts/world";
import type { AnimationMetadata } from "@/engine/foundation/animation/animation-metadata";
import type { Posture } from "@/engine/foundation/animation/posture";
import type { AppearanceChoice } from "@/engine/foundation/animation/reference-appearance";
import type { StructureGateMotion } from "@/engine/foundation/animation/structure-gate";
import type { ClipFacts, Resource } from "./catalogue-rows";
import type { ActorAppearance, ActorOwner, MotionDecision } from "./presentation-contract";

/*
================
StampScratch

A stamp an owner fills in place each frame, one object for every entity:
what a stage retains is a copy of it.
================
*/
export type StampScratch<T> = { -readonly [K in keyof T]: T[K]; };

/*
================
MotionStamp

What a steady decide (actor-motion.ts) read, as values and identities: a
frame whose stamp equals the retained one's would decide the same again.
The entity row stands for every row field decide reads: the world
projection replaces a row on any change and freezes it (presentation.ts).
The published catalogue's epoch stands for its animation states, motion
URLs and dress. Each other term is one read of an owner decide makes.
================
*/
export interface MotionStamp {
	readonly entity: EntityState;
	readonly glb: string;
	readonly codename: string;
	readonly clips: readonly string[];
	readonly clipFacts: ClipFacts;
	readonly animationStates: Record<string, AnimationMetadata> | undefined;
	// The appearance's avatar commit; every empty commit is one value.
	readonly commit: readonly number[] | undefined;
	readonly manifest: number;
	readonly hpZero: boolean;
	readonly abnormal: number;
	readonly healthDead: boolean;
	readonly pendingDeath: boolean;
	// The token of a hit with damage, the only hit that changes the state.
	readonly hitToken: string | undefined;
	readonly cast: CastState | undefined;
	readonly waiting: boolean;
	readonly actionLayers: number;
	readonly hostMotions: number;
	readonly stance: boolean;
	readonly posture: Posture | undefined;
	// An idle fidget is set on a clip the body holds.
	readonly idle: boolean;
	// A structure's gate motion (structure-gate.ts): a state update
	// (4F7BF0) replaces it, and decide reads it for the gate's clips.
	readonly gate: StructureGateMotion | undefined;
	readonly poseMoving: boolean;
	readonly weaponSet: string | undefined;
	readonly armed: boolean;
	readonly local: boolean;
}

/*
================
MotionRetained

A steady decision, its stamp, and the presentation frame it was last
presented at: it stands for decide only on the very next frame, so a
frame the entity was not presented (unselected, not resolved, a throw)
ends it.
================
*/
export interface MotionRetained {
	readonly decision: MotionDecision;
	readonly stamp: MotionStamp;
	frame: number;
}

/*
================
MotionDue

Whether decide must run for an entity this frame. retained and stamp are
both given only when a steady decision from the previous frame exists;
the production rule is presentation-due.ts motionDue, and a test passes
an always-due rule to present every entity in full.
================
*/
export type MotionDue = ( retained: MotionRetained | undefined, stamp: MotionStamp | undefined ) => boolean;

/*
================
AppearanceStamp

What a steady resolve (actor-appearance.ts) read besides the residency it
asks again every frame: the entity row (every row field it reads), the
published catalogue's epoch (catalog, dress, items and item ids), the
resource resourceFor answers (its skin, disguise, death model, stage and
variant), and the reads of the equipment dress: the active skin, the
hidden weapon, the emptied hands, the fortress clothes' inputs and the
server's dress rules.
================
*/
export interface AppearanceStamp {
	readonly entity: EntityState;
	readonly manifest: number;
	readonly resource: Resource | undefined;
	readonly disguise: AppearanceChoice | undefined;
	readonly skin: TransformSkin | undefined;
	readonly local: boolean;
	readonly weaponHidden: boolean;
	readonly emoteHidden: boolean;
	readonly dead: boolean;
	// The fortress clothes last shown (fortressAppearance's own input).
	readonly fortressIndex: number | undefined;
	// The local player's arena team, -1 without a local player.
	readonly localTeam: number;
	readonly normalFortressClothes: boolean;
	readonly fortress: GameplayState["fortress"];
	readonly social: GameplayState["social"];
	readonly serverName: string | undefined;
	readonly enchantSparks: boolean;
	readonly jobSuitHidesArmor: boolean;
	readonly moonlitThiefSuit: boolean;
	readonly weaponLights: DecorLights | undefined;
}

/*
================
AppearanceRetained

A steady resolve's result and what it asked the resource owner, in its
order: the body, its particle programs, then the worn parts (parts) and
the assembly it set (assembly). A skipped resolve asks the same again, so
the cache order, the wanted and planned sets and every retry stay as a
resolve leaves them; it stands only on the next frame, like
MotionRetained.
================
*/
export interface AppearanceRetained {
	readonly result: ActorAppearance;
	readonly stamp: AppearanceStamp;
	readonly parts: readonly string[] | undefined;
	readonly assembly: readonly CharacterAttachment[] | undefined;
	frame: number;
}

/*
================
AppearanceDue

Whether resolve must run for an entity this frame, given as MotionDue is.
================
*/
export type AppearanceDue = (
	retained: AppearanceRetained | undefined,
	stamp: AppearanceStamp | undefined
) => boolean;

/*
================
PresentationDue

The rules that decide when an entity's appearance is resolved and its
motion decided again (presentation-due.ts); a test passes always-due ones.
================
*/
export interface PresentationDue {
	readonly appearance: AppearanceDue;
	readonly motion: MotionDue;
	readonly record: RecordDue;
	// Absent, a moved steady actor is rebuilt as any due record is.
	readonly moved?: RecordMoved;
}

/*
================
RecordStamp

What the published actor of a steady decision (actor-advance.ts) reads
beyond the decision and the resolved appearance, as values and
identities: the catalogue's epoch and the two lookups a rejected manifest
can leave written without one (shadow size, blood effects), the local
player, the effects owner's appearance (one object while its tint,
light, bone rotation and scale hold), the
level of detail and its optional test, the drawn pose, the action height,
the pet resolve's stack window and the modifier owner.
================
*/
export interface RecordStamp {
	readonly resolved: ActorAppearance;
	readonly manifest: number;
	readonly localGid: number | undefined;
	readonly shadowSize: number | undefined;
	readonly bloodEffects: readonly [string | null, string | null] | undefined;
	readonly appearance: ReturnType<ActorOwner["effects"]["appearance"]>;
	readonly fraction: number;
	readonly crowded: boolean;
	readonly optional: boolean;
	readonly regionId: number;
	readonly x: number;
	readonly y: number;
	readonly z: number;
	readonly yaw: number;
	readonly height: number | undefined;
	readonly petResolve: boolean;
	readonly modifierId: number;
	// The decision's terms the record reads, and the entity row it reads
	// (compared but for its pose sample): a steady decision's motion stamp
	// already held them, an unsteady one's record compares them here, so a
	// fighter whose decide re-ran to the same answer keeps its actor.
	readonly entity: EntityState;
	readonly clip: string;
	readonly looping: boolean;
	readonly armedIdle: string;
	readonly seat: number | undefined;
	readonly authorityDead: boolean;
}

/*
================
KeptRecord

The actor a steady decision last published, frozen, with its stamp and
the retained decision it was published from: a frame that reuses that
decision with the same stamp publishes it again with only its clocks
(time, layers, model animation) advanced.
================
*/
export interface KeptRecord {
	readonly actor: CharacterActor;
	readonly stamp: RecordStamp;
	// The actor this one was moved from (ActorClock.base), when it is a
	// moved copy: the renderer's source for the row.
	readonly base?: CharacterActor;
	// Written once, by actor-motion present after advance has published:
	// the record is that frame's own object, so it is not copied to add it.
	retained: MotionRetained | undefined;
	// The presentation frame it was published in (actor-motion's count): a
	// record is offered again only on the next frame.
	frame: number;
}

/*
================
RecordDue

Whether advance must build the actor again, given as MotionDue is: the
kept record and this frame's stamp, both only when the decision was
reused from the frame that published it.
================
*/
export type RecordDue = ( kept: KeptRecord | undefined, stamp: RecordStamp | undefined ) => boolean;

/*
================
RecordMoved

True when the kept actor stands for this frame's in every field but its
drawn pose: it is published moved (actor-advance.ts), not rebuilt.
================
*/
export type RecordMoved = ( kept: KeptRecord | undefined, stamp: RecordStamp | undefined ) => boolean;
