/*
===========================================================================

hud-view.ts - per-frame values lent to HUD owners

===========================================================================
*/
import type { UiRect, UiView } from "@/engine/contracts/ui";
import type { HudData } from "../frame/frame-contract";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";
import type { CharacterRecord } from "@/engine/contracts/session";
import type { BuffViewerState } from "@/engine/foundation/ui/buff-viewer";
import type { petMiniInfo } from "@/engine/foundation/ui/pet-mini-info";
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
	/** Caution visibility, read and written by playerGaugeHud.draw. */
	cautionVisible: boolean;
	/** Current frame input for player and pet rendering. */
	next: UiView | null;
	/** Selected roster character. */
	character: CharacterRecord | undefined;
	/** Local character vitals. */
	local: NonNullable<UiView["gameplay"]>["vitals"][number] | undefined;
	/** Vital warning preferences. */
	options: { hpWarning: boolean; mpWarning: boolean; partyBuffs: boolean; };
	/** Frame clock for gauge animation. */
	now: number;
	/** Whether player ability details are open. */
	abilityDetails: boolean;
	/** Actor driving the berserk animation. */
	berserkActor: number;
	/** Berserk animation frame used in the retained key. */
	berserkFrame: number;
	/** Start time of the berserk animation. */
	berserkStarted: number;
	/** Current pet buff viewer state. */
	petBuffState: BuffViewerState | null;
	/** Pet mini info written by playerGaugeHud.draw. */
	pet: ReturnType<typeof petMiniInfo>;
	/** Bottom of upper HUD content, read by the player, party, target, and minimap owners. */
	targetBottom: number;
	/** Local pose used to draw the minimap. */
	pose: NonNullable<UiView["gameplay"]>["pose"] | undefined;
	/** Current interpolated minimap zoom. */
	minimapZoom: number;
	/** Quest tracked on the minimap. */
	trackedQuest: number;
	/** Lower edge available to the party board. */
	partyFloor: number;
	/** Party member buff viewer states. */
	partyBuffStates: ReadonlyMap<number, BuffViewerState>;
	/** Selected target entity. */
	target: UiView["entities"][number] | undefined;
	/** Current target buff viewer state. */
	targetBuffState: BuffViewerState | null;
	/** Telemetry top, read and written by targetWindowHud.draw. */
	compactTelemetryTop: number;
	/** Buff slots currently suppressed by the board. */
	boardSuppressed: ReadonlySet<number>;
	/** Simulation clock used by the buff board. */
	simulationTimeMs: number;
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
		cautionVisible: false,
		next: null,
		character: undefined,
		local: undefined,
		options: { hpWarning: false, mpWarning: false, partyBuffs: false },
		now: 0,
		abilityDetails: false,
		berserkActor: 0,
		berserkFrame: -1,
		berserkStarted: 0,
		petBuffState: null,
		pet: null,
		targetBottom: 0,
		pose: undefined,
		minimapZoom: 0,
		trackedQuest: 0,
		partyFloor: 0,
		partyBuffStates: new Map(),
		target: undefined,
		targetBuffState: null,
		compactTelemetryTop: 0,
		boardSuppressed: new Set(),
		simulationTimeMs: 0,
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
