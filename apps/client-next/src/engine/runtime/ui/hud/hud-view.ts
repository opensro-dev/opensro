/*
===========================================================================

hud-view.ts - per-frame values lent to HUD owners

===========================================================================
*/
import type { UiRect, UiView } from "@/engine/contracts/ui";
import type { HudData } from "../frame/frame-contract";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";
import type { GameplayState } from "@/engine/contracts/gameplay";

/*
================
HudItemSlotContext
================
*/
export interface HudItemSlotContext {
	readonly gameplay: GameplayState | null | undefined;
	readonly sex: number | undefined;
	readonly simulationTimeMs: number;
	readonly warningPhase: number;
	iconPath( icon: string | undefined ): string | null;
	carryFree(): boolean;
	touchInspect(): boolean;
	markEffect(): void;
	warningShown(): void;
}

/*
================
HudCompactLayout
================
*/
export interface HudCompactLayout {
	readonly slots: UiRect[];
	readonly exp: UiRect | null;
	readonly tools: UiRect[];
	readonly top: number;
	readonly overlay: string;
}

/*
================
HudView
================
*/
export interface HudView {
	/** Authored HUD resources for this frame. */
	hudData: HudData | null;
	/** Gameplay state for this frame. */
	game: UiView["gameplay"];
	/** Compact HUD layout, when active. */
	compact: HudCompactLayout | null;
	/** Revision of resources used in retained layout keys. */
	layoutResourcesRevision: number;
	/** Active quickslot page. */
	hotbarPage: number;
	/** Simulation clock used for shortcut feedback and cooldowns. */
	quickslotTime: number;
	/** Item slot drawing context for this frame. */
	itemSlots: HudItemSlotContext | null;
	/** Skill catalogue and training lookup for this frame. */
	training: { skill( id: number | undefined ): SkillMetadata | undefined; } | null;
	/** Extended bar orientation. */
	extVertical: boolean;
	/** Extended bar row count setting. */
	extDouble: boolean;
	/** Whether extended slots are open. */
	extOpen: boolean;
	/** Whether extended bar chrome is translucent. */
	extTransparent: boolean;
	/** Whether extended slots are locked. */
	extSlotLock: boolean;
	/** Whether the extended bar position is locked. */
	extPositionLock: boolean;
	/** Whether extended options are visible. */
	extOptions: boolean;
	/** Draft extended quickslot option values. */
	extDraft: boolean[];
	/** Underbar horizontal origin. */
	barX: number;
	/** Underbar vertical origin. */
	barY: number;
}

/*
================
createHudView
================
*/
export function createHudView(): HudView {
	return {
		hudData: null,
		game: null,
		compact: null,
		layoutResourcesRevision: 0,
		hotbarPage: 0,
		quickslotTime: 0,
		itemSlots: null,
		training: null,
		extVertical: false,
		extDouble: false,
		extOpen: false,
		extTransparent: false,
		extSlotLock: false,
		extPositionLock: false,
		extOptions: false,
		extDraft: [],
		barX: 0,
		barY: 0
	};
}
