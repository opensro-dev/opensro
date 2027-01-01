/*
===========================================================================

catalogue-rows.ts - the rows the presentation catalogue publishes

A type-only contract owned by characters.ts: what presentation-catalog.ts
admits from the presentation manifests (bodies and their clip facts,
rides, secondary and death models, fortress flags, items, sounds and drop
models), read by every assembly, animation and sound phase. A row is
never edited after admission; a manifest admitted later makes new rows.

===========================================================================
*/
import type { AnimationParticleSet } from "@/engine/foundation/animation/animation-emission";
import type { AnimationMetadata } from "@/engine/foundation/animation/animation-metadata";
import type { ModelAnimationBinding, ModifierSelector } from "@/engine/foundation/animation/model-animation";
import type { ModelParticle } from "@/engine/foundation/animation/model-particles";
import type { FortressFlagPlacement } from "@/engine/foundation/gameplay/fortress-flags";
import type { StructureVisuals } from "@/engine/foundation/rendering/structure-stage";

/*
================
ClipFacts

What presentation reads of a body's clip list for every actor every
frame, derived once when the catalogue admits the row (presentation-
catalog.ts clipFacts): the names as a set, and the clip each role takes
among the names a body may hold. A row's clip list is never edited after
admission; a manifest admitted later makes new rows with new facts.
================
*/
export interface ClipFacts {
	readonly names: ReadonlySet<string>;
	// The base clip when the body lacks its role: stand, else its first clip. A
	// body that walks but has no stand rests in its bind pose (""): the native
	// client fades the walk out and starts nothing (8E7150), as on the two
	// siege engines.
	readonly fallback: string;
	// 8E64F0's death from the down state 4: deathquick, else downdie, else death.
	readonly quickDeath: string;
	// The death base loop: deathLoop, else deathloop, else death.
	readonly deathLoop: string;
	// Whether the body holds either death loop (presentation-state enterDeath).
	readonly loopsDeath: boolean;
	readonly sitting: string;
	readonly sitDown: string;
	readonly standUp: string;
	// The hit reaction: hit1, else hit, else none ("").
	readonly hit: string;
}

/*
================
Resource
================
*/
export interface Resource {
	particleModifiers?: unknown;
	animationParticles?: readonly AnimationParticleSet[];
	animationParticlePaths?: readonly string[];
	animationBindings?: unknown;
	modifierSets?: unknown;
	modifierSelectors?: readonly ModifierSelector[];
	modifierBindings?: readonly ModelAnimationBinding[];
	ambientParticles?: readonly ModelParticle[];
	// The manifest's atstructeffect fields, read into structureVisuals.
	structureStages?: unknown;
	structureSounds?: unknown;
	structureDamageEffects?: unknown;
	structureVisuals?: StructureVisuals;
	materialKind?: number;
	materialVariants?: Readonly<Record<string, string>>;
	scalePercent?: number;
	eventRain?: boolean;
	soundProfileName?: string;
	animationStates?: Record<string, AnimationMetadata>;
	codename: string;
	cover?: Record<string, number>;
	refObjId: number;
	glb: string;
	clips: readonly string[];
	// Derived from clips at admission; a row built from another keeps both.
	clipFacts: ClipFacts;
	previewGlb?: string;
	previewClips?: readonly string[];
}

/*
================
LinkedRide

A characterInfo "ride" BSR (skilleffect.txt section characterInfo, columns
Ride Type and ride), published as an npc manifest row of kind "ride".
================
*/
export interface LinkedRide {
	// The ride row's own codename: riderModes is keyed by it, and a still
	// description names the mode its rider is seated by (viewer-queries).
	readonly codename: string;
	readonly glb: string;
	readonly clips: readonly string[];
}

/*
================
SecondaryModel

A separately loaded BSR with its own animation and modifier planes. Death
appearance overlays and child booth actors share this resource shape.
================
*/
export interface SecondaryModel {
	readonly glb: string;
	readonly clips: readonly string[];
	// A death model's facts replace the body's with its clips (resourceFor).
	readonly clipFacts: ClipFacts;
	readonly animationStates?: Record<string, AnimationMetadata>;
	readonly ambientParticles?: readonly ModelParticle[];
	readonly animationParticles?: readonly AnimationParticleSet[];
	readonly animationParticlePaths?: readonly string[];
	readonly modifierBindings?: readonly ModelAnimationBinding[];
	readonly modifierSelectors?: readonly ModifierSelector[];
}

/*
================
DeathModel

CharacterInfo column 5 replaces the body's mesh on death (8E64F0) while
retaining its identity, sound profile and scale.
================
*/
export type DeathModel = SecondaryModel;

/*
================
FortressFlagModel

The manifest's fortress-flag row: the baked banner and its
force_addobject.txt placements (fortress-flags.ts).
================
*/
export interface FortressFlagModel {
	readonly resource: SecondaryModel;
	readonly placements: readonly FortressFlagPlacement[];
}

/*
================
ItemPresentation

One item's presentation row, keyed by its RefObjID (itemsByRefObjId).
================
*/
export interface ItemPresentation {
	codename: string;
	dropModelPath?: string;
	wornModelPath?: string | null;
	// The packed type word (TypeID1..4, buildMissionPresentationAsset.mjs).
	typeFlags?: number;
}

/*
================
SoundRule

One effectsound row: the object/handle/skill/event key and the sound it plays.
================
*/
export interface SoundRule {
	readonly object: string;
	readonly handle: string;
	readonly event1: string;
	readonly skillId?: string;
	readonly event2?: string;
	readonly event3?: string;
	readonly publicPath?: string;
	readonly volume?: number;
	// effectsound column 7: triggers swallowed between two plays (8F9280).
	readonly skip?: number;
}

/*
================
DropModel

One ground-drop model from the item-drop manifest.
================
*/
export interface DropModel {
	glb: string;
	clips: readonly string[];
	clipLoop: boolean;
	/** The clip a used item plays (the spin firework's flight); absent, its idle clip. */
	usedClip?: { readonly clip: string; readonly loop: boolean; };
	particleModifiers?: unknown;
	ambientParticles?: readonly ModelParticle[];
}
