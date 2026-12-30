/*
===========================================================================

world.ts - immutable entity state and ordered world-event contracts

Simulation publishes authoritative identity and pose. Presentation owns
rendering lifetimes and must not infer gameplay state from loaded models.

===========================================================================
*/
import type { Pose, GameplayState, MovementPath } from "./gameplay";
import type { CombatPresentationEvent } from "./effective-hp";
import type { VisualFeedback } from "./orb";
import type { ItemSoundRequest } from "./audio";
import type { MerchantBranch } from "@/engine/foundation/gameplay/merchant-branches";
import type { SpawnSkill } from "@/engine/foundation/gameplay/spawn-skills";
import type { UiSoundHandle } from "@/engine/foundation/ui/sound-catalog";

// EntityState.movementMode of a seated character: the 0x7017 posture request
// carries 4 to sit (gameplay.ts, native 6933A6 ground click and 692D19
// entity click). Presentation treats a seated character as neither idling
// nor walking.
export const MOVEMENT_MODE_SEATED = 4;

/*
================
WorldTravel

Revision separates successive travel operations with the same destination.
================
*/
export interface WorldTravel {
	readonly revision?: number;
	readonly mode: 0 | 1 | 2 | 3 | 4 | 5 | 6;
	readonly region: number;
}

/*
================
EntityEquipment
================
*/
export interface EntityEquipment {
	readonly slot: number;
	readonly refObjId: number;
	readonly typeFlags: number;
	readonly plus: number;
}

/*
================
TransformSkin

The msch-1 skin at CICharactor+294 (85C060). Revision distinguishes a new
application from a previously restored transformation.
================
*/
export interface TransformSkin {
	readonly refObjId: number;
	readonly player: boolean;
	readonly equipment: readonly EntityEquipment[];
	readonly revision: number;
}

/*
================
EntityGroundRing

Port-only, custom: a coloured ring the entity stands on while it lives:
the native selection ring texture of slot (Media/effect/select_0<slot+1>:
0 grey, 1 green, 2 blue, 3 orange), multiplied by tint (each channel in
[0, 1]), size world units wide (the native selection ring is 12). The
server's reference row names it (the Enraged uniques); nothing native
carries one.
================
*/
export interface EntityGroundRing {
	readonly slot: 0 | 1 | 2 | 3;
	readonly tint: readonly [number, number, number];
	readonly size: number;
}

/*
================
EntityNameEmblem

Port-only, custom: the icon a reference row names for its entities'
overhead name and target window (the Enraged uniques' build marks).
path is the published image (native-image-path.ts) of the row's
Media/...ddj texture; name the overhead and target name shown beside
it, in place of the entity's full name; label the short build text the
target window prints after the grade, in labelColor (RGB, each channel
in [0, 1]). While path is not loaded the entity's full name shows and
no emblem draws.
================
*/
export interface EntityNameEmblem {
	readonly path: string;
	readonly name: string;
	readonly label: string;
	readonly labelColor: readonly [number, number, number];
}

/*
================
EntityAura

Port-only, custom: a permanent effect the entity wears, looping on its
root (aura-entities.ts), multiplied by tint (each channel in [0, 1]).
================
*/
export interface EntityAura {
	readonly effect: string;
	readonly tint: readonly [number, number, number];
}

/*
================
EntityState

Optional family records carry native spawn data without borrowing another
family's catalog identity. Skill objects resolve appearance by skill ID.
================
*/
export interface EntityState {
	readonly petResolve?: {
		readonly stacks: number;
		readonly tier: number;
		readonly atMs: number;
		readonly untilMs: number;
	};
	readonly petBondPulse?: {
		readonly revision: number;
		readonly atMs: number;
		readonly bear: number;
		readonly kind: 1 | 2;
	};
	readonly petCounterPulse?: { readonly revision: number; readonly atMs: number; };
	readonly huntShield?: EntityState["shield"];
	readonly shield?: {
		readonly amount: number;
		readonly maxHp: number;
		readonly atMs: number;
		readonly untilMs: number;
		readonly revision: number;
		readonly burst: boolean;
	};
	readonly gid: number;
	readonly refObjId: number;
	readonly kind: string;
	// The catalogue row's codename (a later-client talk row or a port rule
	// may decide by it; absent when the bootstrap never named the ref).
	readonly codename?: string;
	// Port-only, custom (SRO_SERVER_MISSIONS): an Enraged unique is a synthetic
	// reference that wears its base unique's model (modelRefObjId) at
	// modelScale times the base's size. Absent on every other entity.
	readonly modelRefObjId?: number;
	readonly modelScale?: number;
	readonly regionId: number;
	// Port-only, not native: the dungeon room the navmesh puts this entity in (navigation.block),
	// read by the Experimental dungeon room culling. Absent outdoors or before ownership resolves.
	readonly dungeonBlock?: number;
	// /hideme (690C40 case 113): the local player's shown byte (CICPlayer
	// +0xB8) cleared. Only ever set on the local player's record, by the
	// debug console; presentation drops the record's body and name board.
	readonly debugHidden?: boolean;
	readonly x: number;
	readonly y: number;
	readonly z: number;
	readonly heading: number;
	readonly name: string;
	readonly skillObject?: { readonly skillId: number; readonly appear?: number; };
	readonly spawnAppearance?: number;
	readonly teleport?: { readonly radius: number; readonly height: number; readonly fortressId?: number; };
	// An NPC's bound fortress (its reference's column 55 codename, record
	// +0x118 in the client): its select grant ends with that tax ratio.
	readonly fortressId?: number;
	readonly nameColor?: number;
	readonly holdType?: number;
	readonly merchantBranches?: readonly MerchantBranch[];
	readonly emote?: { readonly action: number; readonly revision: number; readonly atMs: number; };
	readonly attackFlags?: number;
	readonly tidWord?: number;
	readonly level?: number;
	readonly maxHp?: number;
	readonly countryByte9c?: number;
	// Port-only, custom: the reference's ground ring (ground-rings.ts).
	readonly groundRing?: EntityGroundRing;
	// Port-only, custom: the reference's name emblem (monster-nameplate.ts).
	readonly nameEmblem?: EntityNameEmblem;
	// Port-only, custom: the reference's permanent aura (entity-aura.ts).
	readonly aura?: EntityAura;
	// Port-only, custom (SRO_SERVER_MISSIONS, Treasure Rush): the reference's
	// entities are never drawn on the minimap or the world map, so a
	// treasure chest is found by looking, not by its dot.
	readonly minimapHidden?: boolean;
	readonly rarity?: number;
	readonly rarityAuxIcon?: number;
	// 861B00: a thief or hunter trade NPC's equipment variant (861720 indexes the trade equipment table).
	readonly tradeVariant?: number;
	// 4FA0B0: a fortress structure's hit points, event zone (RefEventStructID) and state word.
	readonly structureHp?: number;
	readonly eventStructId?: number;
	readonly structureState?: number;
	// 0x351E kind 0x10: a Forgotten World gate zone's enabled flag. True is
	// open; a gate the client was told to open is hidden, as the native
	// zone object's enabled model is.
	readonly zoneEnabled?: boolean;
	readonly spawnSkills?: readonly SpawnSkill[];
	readonly titleText?: string;
	readonly titleId?: number;
	// The worn character title (later-native #3502, the peer title frame
	// 0x3FC3): its RefTitle id and the name-line format the server
	// resolved for it ("<Big Spender> %s"); the name board prints the
	// name through the format. Absent is no title.
	readonly characterTitleId?: number;
	readonly characterTitleFormat?: string;
	readonly transformSkin?: TransformSkin;
	readonly cosAppearanceRefObjId?: number;
	readonly spawnDestination?: Pose;
	readonly jobType?: number;
	readonly jobGrade?: number;
	// The active job class (CICharactor +0x4F5: 1 trader, 2 thief, 3 hunter,
	// 4 none), classified from the slot-8 suit when the character spawns
	// (868D00). It feeds the overhead job mark only.
	readonly activeJob?: number;
	// The local player's name board text when it differs from the name: the
	// job alias a suited player enters the world with (8675F0).
	readonly boardName?: string;
	// The local player's job block (entry only): joined job, grade, exp, alias.
	readonly localJob?: import("@/engine/foundation/gameplay/job-guild").LocalJob;
	// The overhead dress bar (CICUser +0x780/+0x77C, 0x3434): its seconds and
	// the simulation time it started.
	readonly actionProgress?: { readonly seconds: number; readonly startedAtMs: number; };
	readonly guildName?: string;
	readonly guildId?: number;
	readonly guildGrantName?: string;
	readonly guildCrests?: readonly [number, number, number];
	readonly guildWarTeam?: number;
	readonly arenaTeam?: number;
	// The hover cursor's attack verdict for a player or a pet (6875F0), kept
	// by the worker: HOVER_ATTACK_PLAIN without Alt, HOVER_ATTACK_ALT with it
	// (foundation/gameplay/player-attack.ts).
	readonly hoverAttack?: number;
	// The despawn removes the body at once instead of fading it over 1.5 s:
	// a MOB_AUTOMOB (CIGIDObject_Despawn 0x852848, foundation/gameplay/automob.ts).
	readonly vanishes?: boolean;
	readonly appearanceState?: readonly number[];
	readonly groundItem?: {
		readonly typeFlags: number;
		readonly goldAmount: number;
		readonly ownerJid?: number;
		// Port-only (#1640): this drop is the local player's own degree-9+
		// Seal of Sun while the Experimental marker row is on; the name
		// plate and the ground ring read it. The simulation's admission
		// stamps it (entities.ts); absent means unmarked.
		readonly sunMarker?: boolean;
		readonly tint: number;
		readonly appear?: number;
		readonly claimantGid?: number;
		// The monster whose death published this drop: the server sends a
		// victim's drops right after its LIFE dead frame (the native death
		// credit). The drop waits while that death still waits for its
		// killing hit.
		readonly dropperGid?: number;
	};
	readonly ownerGid?: number;
	readonly ownerName?: string;
	readonly pvpState?: number;
	readonly pickupRevision?: number;
	readonly equipment?: readonly EntityEquipment[];
	readonly avatars?: readonly EntityEquipment[];
	readonly bodyShape?: number;
	readonly visualFlags?: number;
	// CPSMission_OnTargetActionState0x314D (7786E0): a caught result put
	// SYSTEM_CAPTURE_MARK in this character's state-decoration slot.
	readonly captureMark?: boolean;
	readonly mountedOn?: number;
	readonly movementPath?: MovementPath;
	readonly movementRevision?: number;
	readonly movementTransition?: import("./gameplay").MovementTransition;
	readonly moving?: boolean;
	/** Simulation time (ms) of the last stepped path sample; ClockSample.originMs maps it to wall time. */
	readonly poseAtMs?: number;
	readonly movementMode?: number;
	/** While seated, the movementMode the character sat down with. */
	readonly seatedGait?: number;
	readonly walkSpeed?: number;
	readonly runSpeed?: number;
	readonly animationRate?: number;
}

/*
================
WorldEvent

Lifecycle and feedback events retain their wire order across worker batches.
Queued gameplay snapshots may merge at the first snapshot's position until
a reset or batch handoff; consumers read gameplay after applying the whole
batch. Native envelopes stay available for packet families that do not yet
own a semantic projection.
================
*/
export type WorldEvent =
	| import("./movement-diagnostic").MovementDiagnostic
	| CombatPresentationEvent
	| VisualFeedback
	| { readonly kind: "travel"; readonly travel: WorldTravel; }
	| { readonly kind: "ui-sound"; readonly handle: UiSoundHandle; readonly at: number; }
	// With delta, state names only the fields that changed since the
	// publication before it (foundation/gameplay/gameplay-snapshot.ts); every
	// reader goes through mergeGameplaySnapshots, never the bare state.
	| { readonly kind: "gameplay"; readonly state: GameplayState; readonly delta?: true; }
	| { readonly kind: "synchronized"; readonly epoch: number; }
	| { readonly kind: "reset"; readonly epoch: number; readonly resync?: boolean; }
	| { readonly kind: "item-sound"; readonly cue: ItemSoundRequest; readonly at: number; }
	| { readonly kind: "spawn"; readonly entity: EntityState; readonly resync?: boolean; }
	| { readonly kind: "state"; readonly entity: EntityState; }
	| { readonly kind: "despawn"; readonly gid: number; }
	| { readonly kind: "native"; readonly opcode: number; readonly payload: Uint8Array; }
	| { readonly kind: "bootstrap"; readonly value: unknown; };

/*
================
WorldBatch

Sequence establishes publication order independently of renderer frames.
================
*/
export interface WorldBatch {
	readonly sequence: number;
	readonly events: readonly WorldEvent[];
	// Simulation milliseconds between the oldest queued event and this
	// publication. A live batch spans one publication interval; a long span
	// means the main thread could not consume (hidden or stalled tab), so
	// the batch's one-shot presentation is older than its natural lifetime.
	readonly spanMs?: number;
}
