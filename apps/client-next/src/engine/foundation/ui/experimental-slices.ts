/*
===========================================================================

experimental-slices.ts - the preferences each owner reads

The renderer and the simulation worker each take only their slice of the
Experimental preferences (experimental-options.ts): the stages the
renderer switches at run time, and the gameplay rules the worker applies.
Every flag off is the native client.

===========================================================================
*/
import {
	PICKUP_KIND_ALCHEMY,
	PICKUP_KIND_EQUIPMENT,
	PICKUP_KIND_GOLD,
	PICKUP_KIND_EVENT,
	PICKUP_KIND_OTHER,
	PICKUP_KIND_PET_GEAR,
	PICKUP_KIND_POTIONS,
	PICKUP_KIND_STONES
} from "@/engine/foundation/gameplay/ground-item";
import type { PetGearFilter } from "@/engine/foundation/gameplay/pet-gear-filter";
import type { HuntBerserkMode, HuntMonsterPriority } from "@/engine/foundation/gameplay/sro-macro-hunt";
import type { ExperimentalOptions } from "./experimental-options";
import type { RenderScale } from "./experimental-display";

/*
================
ExperimentalVideo

The renderer's slice of the preferences: the stages it switches at run
time. Every flag off and renderScale 100 preserve the native frame.
================
*/
export interface ExperimentalVideo {
	readonly renderScale: RenderScale;
	readonly phoneRenderCap: boolean;
	readonly postProcessing: boolean;
	readonly anisotropicFiltering: boolean;
	readonly heightFog: boolean;
	readonly dynamicSun: boolean;
	readonly floatBloom: boolean;
	readonly hdrToneMap: boolean;
	readonly sunShadow: boolean;
	readonly perPixelLighting: boolean;
	readonly ambientOcclusion: boolean;
	readonly skyDetail: boolean;
	readonly hideWeather: boolean;
	readonly msaa: boolean;
	readonly sceneFxaa: boolean;
	readonly lowerInputDelay: boolean;
	readonly smoothCamera: boolean;
	readonly enchantSparks: boolean;
	readonly vHidesCompanions: boolean;
}

/*
================
experimentalVideo
================
*/
export function experimentalVideo( options: ExperimentalOptions ): ExperimentalVideo {
	return {
		renderScale: options.renderScale,
		phoneRenderCap: options.phoneRenderCap,
		postProcessing: options.postProcessing,
		anisotropicFiltering: options.anisotropicFiltering,
		heightFog: options.heightFog,
		dynamicSun: options.dynamicSun,
		floatBloom: options.floatBloom,
		hdrToneMap: options.hdrToneMap,
		sunShadow: options.sunShadow,
		perPixelLighting: options.perPixelLighting,
		ambientOcclusion: options.ambientOcclusion,
		skyDetail: options.skyDetail,
		hideWeather: options.hideWeather,
		msaa: options.msaa,
		sceneFxaa: options.sceneFxaa,
		lowerInputDelay: options.lowerInputDelay,
		smoothCamera: options.smoothCamera,
		enchantSparks: options.enchantSparks,
		vHidesCompanions: options.vHidesCompanions
	};
}

/*
================
ExperimentalGameplay

The simulation worker's slice of the preferences. Every flag off is the
native client.
================
*/
export interface ExperimentalGameplay {
	readonly predictedRunUp: boolean;
	readonly jobKillNotices: boolean;
	readonly dropPlusNotices: boolean;
	readonly breakNotices: boolean;
	readonly highlightEventNotices?: boolean;
	readonly webTransport: boolean;
	readonly homingProjectiles?: boolean;
	// Port-only (v1.696 art): the coloured quest markers; off is native.
	readonly questMarkerColors?: boolean;
	// Port-only (#4527): the server reloads the quiver from the
	// smallest matching bag stack while on; off (or unset) is native.
	readonly smallestAmmoStack?: boolean;
	// Port-only (#4740): predict a server-queued cast; off (or unset) is native.
	readonly predictedQueuedCast?: boolean;
	readonly sunDropMarker?: boolean;
	// Port-only, custom: junk drops stay unseen; off (or unset) is native.
	readonly hideJunkDrops?: boolean;
	readonly christmasCarols?: boolean;
	// Port-only, custom: the 0.8 s Magic Pang roll; off (or unset) is native.
	readonly quickMagicPang?: boolean;
	// Port-only (#3907): the SRO Macro's automation runs only while on.
	readonly sroMacro?: boolean;
	readonly macroVigor?: ExperimentalOptions["macroVigor"];
	readonly macroStayInCenter?: boolean;
	readonly macroDotLimit?: boolean;
	readonly unifiedPotionRecovery?: boolean;
	readonly macroEmptyAttackSwing?: boolean;
	readonly macroBerserkMode?: HuntBerserkMode;
	readonly macroMonsterPriority?: HuntMonsterPriority;
	readonly macroMunitionReturn?: boolean;
	readonly macroPartyRevive?: boolean;
	readonly macroPetSkills?: boolean;
	// The pickup pet filter's kind mask (ground-item's PICKUP_KIND bits);
	// undefined while the filter row is off, which is the native loop.
	readonly petPickupKinds?: number;
	// Port-only (SRO_ATTACK_PET_EXPANSION): detailed pet-gear filter rules
	// applied to PICKUP_KIND_PET_GEAR drops while the pickup filter is on.
	readonly petGearFilter?: PetGearFilter;
}

/*
================
petPickupKinds

The pickup pet filter's kind mask: each kind row that is on.
================
*/
function petPickupKinds( options: ExperimentalOptions ): number {
	return (options.petFilterGold ? PICKUP_KIND_GOLD : 0) |
		(options.petFilterEquipment ? PICKUP_KIND_EQUIPMENT : 0) |
		(options.petFilterAlchemy ? PICKUP_KIND_ALCHEMY : 0) |
		(options.petFilterPotions ? PICKUP_KIND_POTIONS : 0) |
		(options.petFilterOther ? PICKUP_KIND_OTHER : 0) |
		(options.petFilterPetGear ? PICKUP_KIND_PET_GEAR : 0) |
		(options.petFilterStones ? PICKUP_KIND_STONES : 0) |
		(options.petFilterEvent ? PICKUP_KIND_EVENT : 0);
}

/*
================
experimentalGameplay
================
*/
export function experimentalGameplay( options: ExperimentalOptions ): ExperimentalGameplay {
	return {
		predictedRunUp: options.predictedRunUp,
		webTransport: options.webTransport,
		jobKillNotices: options.jobKillNotices,
		dropPlusNotices: options.dropPlusNotices,
		breakNotices: options.breakNotices,
		highlightEventNotices: options.highlightEventNotices,
		homingProjectiles: options.homingProjectiles,
		questMarkerColors: options.questMarkerColors,
		smallestAmmoStack: options.smallestAmmoStack,
		predictedQueuedCast: options.predictedQueuedCast,
		sunDropMarker: options.sunDropMarker,
		hideJunkDrops: options.hideJunkDrops,
		christmasCarols: options.christmasCarols,
		quickMagicPang: options.quickMagicPang,
		sroMacro: options.sroMacro,
		unifiedPotionRecovery: options.unifiedPotionRecovery,
		...((options.unifiedPotionRecovery || options.macroPotionSliders) && options.macroVigor ?
			{ macroVigor: options.macroVigor } :
			{}),
		macroStayInCenter: options.macroStayInCenter,
		macroDotLimit: options.macroDotLimit,
		macroEmptyAttackSwing: options.macroEmptyAttackSwing,
		macroBerserkMode: options.macroHuntPolicies ? options.macroBerserkMode : undefined,
		macroMonsterPriority: options.macroHuntPolicies ? options.macroMonsterPriority : undefined,
		macroMunitionReturn: options.macroMunitionReturn,
		macroPartyRevive: options.macroPartyRevive,
		macroPetSkills: options.macroPetSkills,
		petPickupKinds: options.petPickupFilter ? petPickupKinds( options ) : undefined,
		petGearFilter: options.petPickupFilter && options.petFilterPetGear ? options.petGearFilter : undefined
	};
}
