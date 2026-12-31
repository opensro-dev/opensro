/*
===========================================================================

hud-view.ts - per-frame values lent to HUD owners

===========================================================================
*/
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { UiRect, UiView } from "@/engine/contracts/ui";
import type { InventoryItem, InventorySortContainer } from "@/engine/contracts/gameplay";
import type { UiPanel } from "@/engine/foundation/ui/panels";
import type { HudData } from "../frame/frame-contract";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";
import type { CharacterRecord } from "@/engine/contracts/session";
import type { BuffViewerState } from "@/engine/foundation/ui/buff-viewer";
import type { petMiniInfo } from "@/engine/foundation/ui/pet-mini-info";
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { GuideColumn } from "./right-column-layout";
const EMPTY_LOCAL_QUICKSLOTS: readonly import("@/engine/foundation/ui/v1696-quickslots").V1696QuickslotRow[] = Object
	.freeze( [] ); // Port-only, not native (v1.696 interface, #5118): shared empty result.

/*
================
HudActivation

NONE leaves the id to the caller; DIRTY consumes it and reaches the tail;
CLEAN consumes it and skips the tail.
================
*/
export type HudActivation = 0 | 1 | 2;
export const ACTIVATION_NONE: HudActivation = 0;
export const ACTIVATION_DIRTY: HudActivation = 1;
export const ACTIVATION_CLEAN: HudActivation = 2;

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
ItemCellPaint

An item slot and its stack count, drawn with the frame's shared slot state.
================
*/
export interface ItemCellPaint {
	nativeItem(
		frame: UiAuthoredFrame,
		slots: HudItemSlotContext,
		spec: { id: string; item: InventoryItem | undefined; r: UiRect; disabled: boolean; }
	): void;
	itemCount(
		frame: UiAuthoredFrame,
		slots: HudItemSlotContext,
		spec: { item: { readonly quantity: number; }; r: UiRect; }
	): void;
}

/*
================
ItemMarkPaint

What an item's icon carries besides its count: the overlay of a piece that
can not be worn, and its effects (item-slot.ts).
================
*/
export interface ItemMarkPaint {
	equipmentOverlay(
		frame: UiAuthoredFrame,
		slots: HudItemSlotContext,
		spec: { item: InventoryItem | undefined; r: UiRect; }
	): void;
	itemEffects(
		frame: UiAuthoredFrame,
		slots: HudItemSlotContext,
		spec: { id: string; owned: InventoryItem; r: UiRect; }
	): void;
}

/*
================
HudCompactLayout
================
*/
export interface HudCompactLayout {
	readonly chatCapacity: number;
	readonly slots: UiRect[];
	readonly exp: UiRect | null;
	readonly tools: UiRect[];
	readonly top: number;
	readonly bottom: number;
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
	/** Vital warning, guide and system-message option rows. */
	options: {
		hpWarning: boolean;
		mpWarning: boolean;
		partyBuffs: boolean;
		guide: boolean;
		eventGuide: boolean;
		hideSystemMessages: boolean;
		// The title indication rows (#3502): the chat prefix follows
		// the name board's own-title / other-titles switches.
		ownTitle: boolean;
		otherTitles: boolean;
	};
	/** Frame clock for gauge animation. */
	now: number;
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
	/** Where the pet panel is drawn this frame; null when it is not. */
	petRect: UiRect | null;
	/** Draws the open stats page, and a pet panel below it, after the party board; null where the player window drew it. */
	statsPage: (( drawFrame: UiAuthoredFrame ) => void) | null;
	/** Bottom of upper HUD content, read by the player, party, target, and minimap owners. */
	targetBottom: number;
	/** Local pose used to draw the minimap. */
	pose: NonNullable<UiView["gameplay"]>["pose"] | undefined;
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
	/** Underbar horizontal origin. */
	barX: number;
	/** Underbar vertical origin. */
	barY: number;
	// Port-only, not native (v1.696 interface, #5118): later bar layout lent to shortcut drawing.
	underMenuBar:
		| { layout: import("@/engine/foundation/ui/res-layout").ResLayout; origin: readonly [number, number]; }
		| null;
	// Port-only, not native (v1.696 interface, #5118): validated browser-only bindings.
	localQuickslots: readonly import("@/engine/foundation/ui/v1696-quickslots").V1696QuickslotRow[];
	/** Active panel id, or "" when none. */
	panel: UiPanel | "";
	/** Chat input draft text. */
	chatText: string;
	/** Selected chat tab index. */
	chatTab: number;
	/** Caret blink visibility. */
	caretVisible: boolean;
	/** Whether an IME composition holds the chat input. */
	composing: boolean;
	/** Text selection range, [start, end]. */
	selection: number[];
	/** Underbar height at the current scale. */
	underbarHeight: number;
	/** Underbar width scale below the native width. */
	underbarScale: number;
	/** Chat rows shown this frame: the player's size, less what a small window takes. */
	chatRows: number;
	/** Chat strip height the popups clear. */
	chatStrip: number;
	/** Whether the region banner's art and font are ready. */
	regionReady: boolean;
	/** Transient banner drawing lent from the step, returning its bottom. */
	transientBanners: ( top?: number ) => number;
	/** Container sort button drawing lent from the step. */
	inventorySortButton: ( closeX: number, closeY: number, container: InventorySortContainer ) => void;
	/** Selected guild window tab. */
	guildTab: number;
	/** Pending event guide id. */
	guidePending: number;
	/** Beginner bubble for the pending event (port-only, #5735), or null. */
	guideBubble: { event: number; title: string; } | null;
	/** Event guide icon rect this step, published by guide-icons-hud. */
	guideIconRect: UiRect | null;
	/** Whether the world is on screen this step. */
	worldVisible: boolean;
	/** Minimap corner rect this step, read by the macro guide. */
	hudCorner: UiRect | undefined;
	/** The right column this step (guide-icons-hud.ts), on the desktop v1.150 layout. */
	guideColumn: GuideColumn | undefined;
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
		options: {
			hpWarning: false,
			mpWarning: false,
			partyBuffs: false,
			guide: false,
			eventGuide: false,
			hideSystemMessages: false,
			ownTitle: true,
			otherTitles: true
		},
		now: 0,
		berserkActor: 0,
		berserkFrame: -1,
		berserkStarted: 0,
		petBuffState: null,
		pet: null,
		petRect: null,
		statsPage: null,
		targetBottom: 0,
		pose: undefined,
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
		barX: 0,
		barY: 0,
		underMenuBar: null,
		localQuickslots: EMPTY_LOCAL_QUICKSLOTS,
		panel: "",
		chatText: "",
		chatTab: 0,
		caretVisible: true,
		composing: false,
		selection: [ 0, 0 ],
		underbarHeight: 0,
		underbarScale: 1,
		chatRows: 0,
		chatStrip: 0,
		regionReady: false,
		transientBanners: () => 0,
		inventorySortButton: () => undefined,
		guildTab: 0,
		guidePending: 0,
		guideBubble: null,
		guideIconRect: null,
		worldVisible: false,
		hudCorner: undefined,
		guideColumn: undefined
	};
}
