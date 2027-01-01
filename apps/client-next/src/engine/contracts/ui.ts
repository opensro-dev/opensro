/*
===========================================================================

ui.ts - semantic controls, input events and rendered interface contracts

The DOM bridge reports gestures without executing gameplay. The HUD owns
control metadata and resolves those gestures against the current view.
===========================================================================
*/
import type { BugReportControl } from "./bug-report";
import type { ExperimentalOptions } from "../foundation/ui/experimental-options";
import type { UniqueNotifySettings } from "../foundation/gameplay/unique-status";
import type { WindowPositions } from "../foundation/ui/window-positions";
import type { SessionState } from "./session";
import type { GameplayState } from "./gameplay";
import type { EntityState } from "./world";
/*
================
UiFrameProbe

Optional observer supplied by the frame owner. The UI never consults a
global profiler. Nested paint stages are sampled only on request.
================
*/
export interface UiFrameProbe {
	uiMark?( stage?: string ): void;
	uiChanges?( dirty: boolean, last: UiView | undefined | null, next: UiView ): void;
	detailBegin( stage: string ): void;
	detailEnd( stage: string ): void;
}

/*
================
UiRect
================
*/
export type UiRect = readonly [number, number, number, number];
// The staff nameplate's layers (staff-nameplate.ts): the halo behind the
// board and the sparks over it.
export type UiQuadFx = "staff-aura" | "staff-spark";
// Shared text-layout sidecar; consumed before scene publication, never by GPU code.
/*
================
UiTextLayout
================
*/
export interface UiTextLayout {
	readonly box: UiRect;
	// The shortened (ellipsis) run that replaces this one when its ink would
	// enter a neighbouring text box; null when no glyph of it fits, absent
	// when the text fits its box.
	readonly fitted?: UiQuad | null;
	// Port-only (the former Experimental "Fit window labels"): the text on two
	// lines inside its box's columns, tried before the shortened run;
	// absent when the text has no space or a line would not fit.
	readonly wrapped?: UiQuad;
	// Port-only (the same row): the line in the UI's narrow face, when the
	// text is in face 0 and that line fits its box ("Experience" on the
	// job ranking's 56-pixel head); tried after a label's slide.
	readonly narrow?: UiQuad;
	// A label (an authored static's text key, not a value in its field)
	// may be slid or kept whole past its box by the label fitting.
	readonly label?: boolean;
}
/*
================
UiTextGlyph

One glyph of a text run: its rectangle relative to the run quad's rect
origin, and its atlas window.
================
*/
export interface UiTextGlyph {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly uv: UiRect;
}
/*
================
UiTextRun

A laid-out string carried as one quad. The quad's rect is the glyphs'
bounding box, so moving the rect moves every glyph; its color, clip,
texture and anchors apply to each glyph. Layouts are frozen and cached, so
a string costs one quad however many glyphs it has. Every text the UI
draws is a run; the GPU packer writes one record per glyph, and
expandTextRuns (text-run.ts) defines the glyph quads a run stands for.
================
*/
export interface UiTextRun {
	readonly glyphs: readonly UiTextGlyph[];
}
/*
================
UiQuad
================
*/
export interface UiQuad {
	readonly textLayout?: UiTextLayout;
	readonly run?: UiTextRun;
	readonly sampling?: "linear" | "nearest";
	readonly depth?: number;
	readonly occlusion?: "scene" | "none";
	readonly doll?: {
		readonly gid: number;
		readonly yaw: number;
		// Port-only: the 3D viewer's framing camera (viewer-camera.ts). Absent,
		// the doll keeps the inventory's fixed camera.
		readonly camera?: import("./scene").WorldCamera;
		// Port-only: draw the actor's linked ride with it (the viewer's
		// riding uniques). The inventory and party portraits never show one.
		readonly mount?: boolean;
		// Port-only: frame the actor from its bind bounds (viewer-camera.ts)
		// instead of the inventory's fixed camera (the pet window's wolf).
		readonly fit?: boolean;
		// Port-only: how much closer than the fixed camera the doll is seen
		// (the Item Mall mannequin's wheel, mall-doll.ts). Absent, 1.
		readonly zoom?: number;
	};
	readonly worldAnchor?: Omit<import("./gameplay").Pose, "angle">;
	readonly portraitGid?: number;
	readonly rotation?: number;
	readonly uvTurn?: 0 | 1 | 2 | 3;
	// The texture repeats across the quad: uv runs from 0 past 1, one unit
	// per texture (CIFNormalTile, normal-tile.ts). One quad, so no seams.
	readonly tiled?: boolean;
	readonly alphaCutoff?: number;
	// Drawn with additive blending (source added to what is behind it). Effect sheets such as
	// ga_effect_*, alcm_effect_prepare and alcm_effect_success carry no alpha: black is "nothing",
	// so the quad adds light.
	readonly additive?: boolean;
	// Port-only, not native (owner 2026-11-28): one layer of the animated
	// staff nameplate (staff-nameplate.ts), animated by the device from its
	// own clock, so the retained interface never rebuilds for it.
	readonly fx?: UiQuadFx;
	readonly characterAnchor?: number;
	// A placed world label's row in the anchor table (UiAnchors,
	// world-labels.ts): the UI vertex stage projects the anchor and adds
	// rect, so a camera move alone rewrites no record.
	readonly anchorSlot?: number;
	readonly mask?: { readonly texture: string; readonly rect: UiRect; };
	readonly layer?: "background";
	readonly rect: UiRect;
	readonly uv: UiRect;
	readonly color: readonly [number, number, number, number];
	readonly rightColor?: readonly [number, number, number, number];
	readonly texture: string;
	readonly clip: UiRect;
}
/*
================
UiAnchors

The world anchors placed labels name (UiQuad.anchorSlot): count rows of
region-relative x, y, z and a mode (world-labels.ts), and the view the
UI vertex stage projects them through.
================
*/
export interface UiAnchors {
	readonly table: Float32Array;
	readonly count: number;
	readonly matrix: Float32Array;
}
/*
================
UiUploads

What the UI device's last prepare wrote: its quad records and its anchor
rows and view, in writes and bytes (a frame's UI uploads).
================
*/
export interface UiUploads {
	readonly recordWrites: number;
	readonly recordBytes: number;
	readonly anchorWrites: number;
	readonly anchorBytes: number;
}
/*
================
UiScene

damageText: the world's annotations show, so the renderer draws the
current damage text after them every frame. Damage text rises and fades
with time, so it is not part of the retained product: a rebuild per frame
for it was most of a fight's interface cost.
================
*/
export interface UiScene {
	readonly revision: number;
	readonly width: number;
	readonly height: number;
	readonly quads: readonly UiQuad[];
	readonly damageText?: boolean;
}
// viewer: a CIFBuffViewer cell (6DE6F0). Its entry never carries a remaining
// time, and an owner without a character (party) formats abnormal bits unlevelled.
/*
================
UiHelpSource
================
*/
export type UiHelpSource = {
	readonly kind: "effect";
	readonly gid: number;
	readonly token: number;
	readonly skill: number;
	readonly viewer?: boolean;
	// Local board slot state, captured with the displayed icon at its refresh.
	readonly suppressed?: boolean;
} | {
	readonly kind: "abnormal";
	readonly gid: number;
	readonly bit: number;
	readonly viewer?: boolean;
	readonly unlevelled?: boolean;
};
/*
================
UiControl
================
*/
export interface UiControl {
	// Optional convex hit outline in the same absolute UI coordinates as rect.
	readonly hitPolygon?: readonly (readonly [number, number])[];
	// Optional pointer area larger than rect, in the same coordinates: the
	// control takes presses and drops there while drawing in rect (a bag
	// cell's share of the gap to its neighbours). controlHitRect reads it.
	readonly hitRect?: UiRect;
	// Last first-row index for a wheel region, from the layout that published it.
	readonly wheelLimit?: number;
	readonly multiline?: boolean;
	readonly valueText?: string;
	readonly whisperTarget?: string;
	readonly textAlign?: "left" | "center" | "right";
	readonly textInsets?: UiRect;
	// How much smaller than its font a fitted text control is drawn
	// (fitUiGroup); the browser's editor takes the same size. 1 when absent.
	readonly textScale?: number;
	readonly rightActivate?: boolean;
	readonly helpSource?: UiHelpSource;
	readonly helpText?: string;
	readonly captureKeys?: boolean;
	// A passive region can raise its window without starting a drag.
	readonly pressable?: boolean;
	readonly draggable?: boolean;
	// A click lifts the control's item onto the cursor and the next press
	// places it, as the retail inventory does; a drag still works too.
	readonly carry?: boolean;
	// Port-only: a page arrow. A press on it while an item rides the cursor turns
	// the page and keeps the item, so the next press can place it there.
	readonly keepsCarry?: boolean;
	// Port-only (#1243): an item or skill slot whose tooltip a touch tap keeps
	// up after the tap's own action, until the next touch elsewhere or a
	// scroll. Set only while the Experimental touchInspect option is on.
	readonly inspect?: boolean;
	// Port-only (SRO_CHAT_ITEM_LINKS): a text editor that keeps its focus
	// through an Alt press on another control, so an Alt+click on an item
	// links it into the line being typed (chat-link-hud.ts).
	readonly keepFocusOnAltPress?: boolean;
	// A range only its thumb's drag may move: the bridge refuses a press
	// on the groove, which a browser answers by jumping the value to the
	// press point. The drawn prev/next buttons still step the choice
	// (creation sliders, #4121).
	readonly thumbDragOnly?: boolean;
	readonly min?: number;
	readonly max?: number;
	readonly maxLength?: number;
	readonly id: string;
	readonly label: string;
	readonly rect: UiRect;
	readonly kind: "button" | "text" | "password" | "range" | "region";
	readonly value?: string;
	readonly disabled?: boolean;
	readonly selected?: boolean;
}
/*
================
UiSemantics
================
*/
/** The glyph a feature menu entry wears (platform/feature-menu.ts draws them). */
export type UiFeatureMenuIcon =
	| "attendance"
	| "market"
	| "calendar"
	| "unique"
	| "history"
	| "ranking"
	| "pvp"
	| "honor"
	| "temple"
	| "crafting"
	| "achievements"
	| "changelog"
	| "collection"
	| "title";

/** One entry of the feature menu beside the minimap. */
export interface UiFeatureMenuEntry {
	/** The activate id a click sends. */
	readonly id: string;
	readonly label: string;
	readonly icon: UiFeatureMenuIcon;
	/** Something waits there (the menu button and the entry wear a dot). */
	readonly due?: boolean;
	/** Its window is open. */
	readonly open?: boolean;
}

/*
================
UiAttendanceNotice

Port-only, custom (wave 1 slice 9): the attendance reward notice under
the Features button. id is activated by its Receive button; text names
the waiting tier's rewards.
================
*/
export interface UiAttendanceNotice {
	readonly id: string;
	readonly text: string;
}

export interface UiSemantics {
	readonly loadingVisible?: boolean;
	/** The login screen is up: the page shell shows its project credit in the lower letterbox band. */
	readonly titleCredit?: boolean;
	/**
	 * Port-only, not native (#5856): the feature menu beside the minimap, one
	 * button whose dropdown opens the windows the original's Escape menu never
	 * carried. Absent: no button.
	 */
	readonly featureMenu?: readonly UiFeatureMenuEntry[];
	/** Port-only, custom (wave 1 slice 9): an earned attendance tier's notice. Absent: none. */
	readonly attendanceNotice?: UiAttendanceNotice;
	readonly hudCorner?: UiRect;
	/** Top of the port-only tool row, clear of native player, target and companion chrome. */
	readonly hudToolsTop?: number;
	readonly hudToolsHidden?: boolean;
	readonly focusRequest?: {
		readonly id: string | null;
		readonly revision: number;
		readonly caret: number;
		readonly anchor?: number;
	};
	readonly loadingStatus?: string;
	readonly loadingProgress?: number;
	readonly loading?: boolean;
	readonly loadingError?: string;
	readonly title: string;
	readonly message: string;
	readonly controls: readonly UiControl[];
}
/*
================
UiEvent
================
*/
export type UiEvent =
	| { kind: "whisper-target"; gid: number; }
	| { kind: "world-select"; gid: number; }
	| { kind: "player-menu"; gid: number; x: number; y: number; }
	| {
		kind: "quickslot-preferences";
		value: import("@/engine/foundation/ui/extended-quickslot").ExtendedQuickslotOptions;
	}
	| { kind: "chat-blocks"; value: readonly string[]; }
	| { kind: "window-positions"; value: import("@/engine/foundation/ui/window-positions").WindowPositions | null; }
	| { kind: "video-preferences"; value: import("@/engine/foundation/rendering/video-options").VideoOptions; }
	| { kind: "input-preferences"; value: import("@/engine/foundation/ui/input-options").InputOptions; }
	| { kind: "camera-preferences"; value: import("@/engine/foundation/rendering/camera-options").SightMode; }
	| { kind: "audio-preferences"; value: import("@/engine/foundation/audio/options").AudioOptions; }
	| {
		kind: "experimental-preferences";
		value: import("@/engine/foundation/ui/experimental-options").ExperimentalOptions;
	}
	| { kind: "preferences"; value: import("@/engine/foundation/gameplay/game-options").GameOptions; }
	| { kind: "drag-end"; id: string; x: number; y: number; }
	// The bridge abandoned the drag or click-carry that `id` started.
	| { kind: "drag-cancel"; id: string; }
	| { kind: "region-double"; id: string; x: number; y: number; }
	| { kind: "drag"; id: string; dx: number; dy: number; x?: number; y?: number; }
	| { kind: "scroll"; x: number; y: number; delta: number; }
	| {
		kind: "activate" | "double-activate" | "right-activate";
		id: string;
		shift?: boolean;
		ctrl?: boolean;
		alt?: boolean;
	}
	| { kind: "hover" | "press"; id: string | null; }
	| {
		kind: "edit";
		id: string;
		value: string;
		start: number;
		end: number;
		direction?: "forward" | "backward" | "none";
		composing: boolean;
	}
	| { kind: "focus"; id: string | null; }
	| { kind: "key"; code: string; shift?: boolean; ctrl?: boolean; space?: boolean; alt?: boolean; }; // Port-only, not native (v1.696 interface, #5118): Alt modifier.
/*
================
UiBridge
================
*/
export interface UiBridge {
	present( state: UiSemantics ): void;
	/** /cwsave's browser form: download the waypoint store's text as cw.txt (#1716). */
	saveCameraWaypoints( text: string ): void;
	/** The crest register's image pick (#2282): the chosen file's bytes, or null on cancel. */
	pickCrestImage(): Promise<Uint8Array | null>;
	dispose(): void;
}
/*
================
UiView
================
*/
export interface UiView {
	readonly worldError?: string | null;
	readonly worldRetrying?: boolean;
	readonly resourceError?: string | null;
	readonly dropNamesHeld?: boolean;
	readonly blindHeld?: boolean;
	readonly simulationTimeMs?: number;
	readonly hoveredEntity?: number | null;
	readonly travel?: import("./world").WorldTravel | null;
	readonly worldTransitionRegion?: number;
	readonly loadingProgress?: number;
	readonly berserkGauge?: import("./orb").BerserkGauge;
	readonly frontend?: import("./frontend").FrontendSnapshot;
	readonly session: SessionState | null;
	readonly gameplay: GameplayState | null;
	readonly entities: readonly EntityState[];
	readonly width: number;
	readonly height: number;
	readonly worldReady: boolean;
}

/*
================
QuickbarStorage

Loads throw on an unreadable record; the owner starts clean then.
================
*/
export interface QuickbarStorage {
	loadClickBar(): unknown;
	saveClickBar(
		options: import("@/engine/foundation/ui/click-bar").ClickBarOptions,
		scope: string,
		rows: readonly import("@/engine/foundation/ui/click-bar").ClickBarRow[]
	): void;
	loadQuickbarKeys(): unknown;
	saveQuickbarKeys( record: unknown ): void;
	claimQuickbarKeys(
		keys: import("@/engine/foundation/ui/quickbar-keys").QuickbarKeys | null,
		capture: boolean
	): void;
}

/*
================
UiExtensions

Browser-only integrations are grouped separately from native preferences.
Sinks added after the positional list (window positions) live here too,
rather than as another createUi parameter.
================
*/
export interface UiExtensions {
	bugReport?: BugReportControl | null;
	setRenderMode?: ( mode: number, enabled: boolean ) => void;
	setWorldFieldOfView?: ( degrees: number ) => void;
	setCameraZoomRail?: ( capped: boolean ) => void;
	setFreeCamera?: ( free: boolean ) => void;
	setFreeCameraSpeed?: ( speed: number ) => void;
	setCameraCollision?: ( collision: boolean ) => void;
	setCameraWaypoints?: (
		keyframes: readonly import("@/engine/foundation/ui/camera-waypoints").CameraWaypoint[]
	) => void;
	setCameraPlaying?: ( playing: boolean ) => void;
	setCursorVisible?: ( visible: boolean ) => void;
	// The /id byte for the character owner's hit damage numbers (8D5856).
	setDamageNumbers?: ( shown: boolean ) => void;
	saveCameraWaypoints?: ( text: string ) => void;
	// The crest register's image picker (owner's 2026-11-07 contract,
	// #2282): resolves the picked file's bytes, or null on cancel. The
	// page leaves it out where no picker exists; the register then
	// prints its fail line, as a native read failure does.
	pickCrestImage?: () => Promise<Uint8Array | null>;
	playSoundByName?: ( name: string ) => void;
	saveExperimental?: ( value: ExperimentalOptions ) => void;
	// Port-only, custom: the Click bar and the player's own skill bar keys,
	// as the browser keeps them (runtime/platform/quickbar-platform.ts).
	quickbar?: QuickbarStorage;
	saveWindowPositions?: ( value: WindowPositions ) => void;
	// Port-only (#3531): the Unique Status window's per-character notify
	// book as loaded by the page, and the sink its Save button writes
	// through. Both absent leaves the window its in-memory defaults.
	uniqueNotifyBook?: () => Readonly<Record<string, UniqueNotifySettings>>;
	saveUniqueNotify?: ( character: string, value: UniqueNotifySettings ) => void;
	// Port-only, custom (SRO_SERVER_MISSIONS, owner F49): the characters
	// that hid the Server Mission gauge, and the sink a hide or a restore
	// writes through, kept like the notify book. Absent: shown, unsaved.
	serverMissionGaugeBook?: () => Readonly<Record<string, true>>;
	saveServerMissionGauge?: ( character: string, hidden: boolean ) => void;
	// Where the Item Mall notice's closes are remembered (mall-notice-memory.ts)
	// and the release they belong to. The page leaves both out: localStorage
	// and the build's stamped revision are used.
	mallNoticeStorage?: Pick<Storage, "getItem" | "setItem"> | null;
	clientRevision?: string;
}
