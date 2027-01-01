/*
===========================================================================

frame-contract.ts - data and capabilities the coordinator lends to drawing

HUD metadata keeps the shape decoded by hud/resources. Frame primitives
borrow only the resource, text, placement and compact-layout operations they
use; the coordinator owns every provider's lifetime.

===========================================================================
*/
import type { WindowOp, WindowScrollbarOp } from "@/engine/foundation/ui/window-ops";
import type { WindowBoxSpec } from "@/engine/foundation/ui/window-box";
import type { UiRect, UiQuad, UiControl } from "@/engine/contracts/ui";
import type { GlyphStyle } from "@/engine/foundation/rendering/ui-glyphs";
import type { PanelCloseId } from "@/engine/foundation/ui/panels";
import type { PortalCatalog } from "@/engine/foundation/gameplay/portal";
import type { TooltipMastery } from "@/engine/foundation/ui/mastery-tooltip";
import type { MallNotify } from "@/engine/foundation/ui/mall-notify";
import type { EventInterfaceData } from "@/engine/foundation/ui/event-interface";
import type { RenewalMallData } from "@/engine/foundation/ui/renewal-mall";
import type { JobExpThresholds } from "@/engine/foundation/gameplay/player-info-job";
import type { TooltipSkillCatalog } from "@/engine/foundation/ui/skill-tooltip-data";
import type { ActionSlot } from "@/engine/foundation/ui/action-layout";
import type { WorldMapLayout, MapLabel, MapIcon } from "@/engine/foundation/ui/world-map";
import type { NameRules } from "@/engine/foundation/ui/character-create";
import type { SkillUi } from "@/engine/foundation/ui/skill-layout";
import type { MessageTip } from "@/engine/foundation/ui/message-tips";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import type { CosReference } from "@/engine/foundation/ui/cos-command";
import type { FortressMapCatalog } from "@/engine/foundation/gameplay/fortress-map";
import type { CameraDataRow } from "@/engine/foundation/ui/camera-waypoints";
import type { GuideBlock, GuideToken } from "@/engine/foundation/ui/guide-content";

/*
================
HudData
================
*/
export interface HudData {
	readonly withdrawalPage: AuthoredLayout;
	readonly stallPricePage: AuthoredLayout;
	readonly stallTextPage: AuthoredLayout;
	readonly cosReferences: ReadonlyMap<number, CosReference>;
	// The battle aide's fortress map; null in a build that publishes none.
	readonly fortressMap: FortressMapCatalog | null;
	readonly portals: PortalCatalog;
	readonly tooltipMasteries: ReadonlyMap<number, TooltipMastery>;
	readonly masteryCosts: Readonly<Record<number, number>>;
	readonly withdrawalGoldPrices: Readonly<Record<number, number>>;
	// levelgold.txt column 2 by level: the trade scale's basis (649050).
	readonly tradeGoldBases: Readonly<Record<number, number>>;
	readonly mallNotify: MallNotify;
	// CIFEventInterface's three layouts (547750); PC-room and winter are
	// null when the later import never published them.
	readonly eventInterface: EventInterfaceData;
	// The later client's renewal mall window, the desktop Item Mall;
	// null when the later import never published it.
	readonly renewalMall: RenewalMallData | null;
	// The Battle Arena's and the Forgotten World's M pages (#3910), null
	// unless the later client was imported.
	readonly arenaMap: import("@/engine/foundation/ui/world-map-arena").LaterPageSet | null;
	readonly forgottenWorldMap: import("@/engine/foundation/ui/world-map-arena").LaterPageSet | null;
	// The Collection Book's catalogue (#4898), null when the temple import
	// never published it (SRO_CAP110_TEMPLE off at the asset build).
	readonly collectionBook: import("@/engine/contracts/collection-book").CollectionBookCatalog | null;
	// config\command.txt: the debug console's command names by id (68D9C0).
	readonly commandTable: ReadonlyMap<string, number>;
	// config\cameradata.txt rows: the /cw* waypoint store's keyframes (#1716).
	readonly cameraDataRows: readonly CameraDataRow[];
	readonly jobExpThresholds: JobExpThresholds;
	readonly extended: readonly AuthoredLayout[];
	readonly countries: Readonly<Record<number, number>>;
	readonly tooltipSkills: TooltipSkillCatalog;
	readonly mapLayout: WorldMapLayout;
	readonly mapIcons: readonly MapIcon[];
	readonly actions: readonly ActionSlot[];
	readonly mapLabels: readonly MapLabel[];
	readonly expandedMapIcons: readonly MapIcon[];
	readonly expandedMapLabels: readonly MapLabel[];
	readonly nameRules: NameRules;
	// The same filter's guild-name column (790A30).
	readonly guildNameRules: NameRules;
	// The same filter's chat column (790C70): what a composed chat line
	// may not contain (545EF0's local refusal).
	readonly chatRules: NameRules;
	readonly skillUi: SkillUi;
	readonly popupArt: {
		readonly tab: string;
		readonly blocked: string;
		readonly portrait: string;
		readonly sockets: Readonly<Record<number, string>>;
	};
	readonly warmPaths: readonly string[];
	readonly windows: Readonly<Record<string, AuthoredLayout>>;
	readonly tips: readonly MessageTip[];
	readonly targets: Readonly<Record<string, AuthoredLayout>>;
	readonly root: AuthoredLayout;
	readonly player: AuthoredLayout;
	readonly bar: AuthoredLayout;
	readonly minimap: AuthoredLayout;
	readonly map: AuthoredLayout;
	readonly chat: AuthoredLayout;
	readonly status: AuthoredLayout;
	readonly regionCodes: Readonly<Record<string, string>>;
	readonly zones: Readonly<Record<string, string>>;
	readonly strings: Readonly<Record<string, string>>;
}

/*
================
CloseControlId

A panel's own close id or a service window's named close control. A bare
"close" cannot distinguish windows that share the same frame primitives.
================
*/
export type CloseControlId = PanelCloseId | `${string}-close` | "stall-leave";

/*
================
UiFrameChrome

The coordinator's shared window skin, reused by every frame.
================
*/
export interface UiFrameChrome {
	readonly frame: string;
	readonly parts: readonly string[];
	readonly button: string;
	readonly buttonFocus: string;
	readonly buttonPress: string;
	readonly buttonDisable: string;
	readonly close: string;
	readonly closePress: string;
	readonly closeFocus: string;
}

/*
================
AdmittedWindow

A complete window retained until its replacement has its own chrome.
================
*/
export interface AdmittedWindow {
	key: string;
	quads: UiQuad[];
	controls: UiControl[];
	blocks: UiRect[];
	paths: string[];
}

/*
================
UiGameWindowLayers

The desktop manager's per-frame capture handle: the frame carries it while
a pass draws so each window can be captured, raised and moved. Declared here
so the contract holds no import of the module that implements it.
================
*/
export interface UiGameWindowLayers {
	readonly panel: string;
	capture( frame: UiFrame, start: UiWindowMark, owner?: string, end?: UiWindowMark ): void;
	child( frame: UiFrame, key: string ): void;
	takeChildren(): { mark: UiWindowMark; key: string; }[];
	prepend( count: number ): void;
}

export type UiWindowMark = readonly [number, number, number, number];

/*
================
UiFrame

Arrays are live aliases of step's output. When a modal replaces an array,
the coordinator replaces this reference in the same assignment. Input
changes during drawing follow the same rule; no helper holds a stale copy.
================
*/
export interface UiFrame {
	readonly gameWindows?: UiGameWindowLayers;
	// The HUD's text lookup: a control's accessible label is a key.
	copy( key: string ): string;
	quads: UiQuad[];
	controls: UiControl[];
	blocks: UiRect[];
	paths: string[];
	readonly w: number;
	readonly h: number;
	readonly full: UiRect;
	readonly hud: HudData | null;
	readonly text: {
		quads( value: string, rect: UiRect, clip: UiRect, color: UiQuad["color"], style?: GlyphStyle ): UiQuad[];
		run( value: string, fontStyle?: number, fontIndex?: number ): { width: number; };
	};
	readonly resources: {
		has( path: string ): boolean;
		size( path: string ): readonly [number, number] | undefined;
		// True for an image no load will ever deliver (absent from the
		// manifest); it must not hold a window (#3407).
		absent?( path: string ): boolean;
	};
	readonly windowPlacement: {
		frame(
			id: string,
			initial: UiRect,
			viewport: readonly [number, number],
			restoreExtent?: readonly [number, number]
		): UiRect;
	};
	readonly compact: { readonly top: number; readonly bounds: UiRect; } | null;
	readonly chrome: UiFrameChrome;
	readonly compactPolicy: {
		windowDrag( control: UiControl ): boolean;
		closeControl( control: UiControl, bounds: UiRect ): UiControl;
	};
	readonly white: UiQuad["color"];
	readonly commonWindowPaths: readonly string[];
	readonly admittedWindows: Map<string, AdmittedWindow>;
	readonly windowMissing: string[];
	readonly contentImages: Set<string>;
	readonly phase: string;
	readonly fontPath: string | null;
	pressed: string | null;
	hover: string | null;
	focus: string | null;
}

/*
================
LabelFit

The lines fittedLabel lays, their face and the room and node they keep.
================
*/
export interface LabelFit {
	node: AuthoredControl;
	room: UiRect;
	fontIndex: number;
	lines: readonly string[];
}

/*
================
UiAuthoredFrame

The frame the authored widgets (authored.ts) draw into: the whole text
owner (widths, line height and SML2 layout besides quads), the system-text
catalogue and the button art family of a texture. The coordinator's
drawFrame is one.
================
*/
export interface UiAuthoredFrame extends UiFrame {
	readonly text: UiFrame["text"] & {
		// Text wrapped to rect's width.
		box( value: string, rect: UiRect, clip: UiRect, color: UiQuad["color"], style?: GlyphStyle ): UiQuad[];
		extentHeight( index?: number, style?: number ): number;
		boardHeight(): number;
		lineInk( index?: number, style?: number ): { top: number; height: number; };
		guide(
			tokens: readonly GuideToken[],
			rect: UiRect,
			clip: UiRect,
			color: UiQuad["color"],
			size: ( path: string ) => readonly [number, number] | undefined,
			block?: GuideBlock
		): { quads: UiQuad[]; paths: string[]; height: number; };
	};
	buttonFamily( texture: string ): readonly string[];
}

/*
================
WindowPaint

The frame drawing primitives ui.ts lends the window renderer.
================
*/
export interface WindowPaint {
	beginWindow( frame: UiFrame ): readonly [number, number, number, number];
	endWindow( frame: UiFrame, mark: readonly [number, number, number, number] ): void;
	windowOrigin(
		frame: UiFrame,
		spec: { readonly name: string; readonly initial: UiRect; readonly id?: string; }
	): UiRect;
	windowBox(
		frame: UiFrame,
		spec: WindowBoxSpec
	): void;
	closeButton( frame: UiFrame, x: number, y: number, id: CloseControlId ): void;
}

/*
================
WindowOpsPaint

The common window chrome plus the shared shapes (frame/window-ops.ts).
================
*/
export interface WindowOpsPaint extends WindowPaint {
	paintWindowOps( frame: UiFrame, ops: readonly WindowOp[] ): void;
}

/*
================
OpsWindow

name keys the remembered place and size is the window's own; place is where it
first opens, the middle of the screen when not given. A title asks for the
HUD's window chrome; a window without one brings its frame in its shapes.
view lists the shapes for the window's top left corner.
================
*/
export interface OpsWindow {
	readonly name: string;
	readonly size: readonly [number, number];
	readonly place?: readonly [number, number];
	readonly title?: string;
	readonly closeId: CloseControlId;
	readonly view: ( origin: readonly [number, number] ) => readonly WindowOp[];
}

/*
================
ScrolledOpsPaint

What a window painting its own mix of shapes and a scrollbar draws with; its
end names the window that owns what it covers.
================
*/
export interface ScrolledOpsPaint extends WindowPaint {
	endWindow( frame: UiFrame, mark: readonly [number, number, number, number], owner?: string ): void;
	paintWindowOp( frame: UiFrame, op: WindowOp ): void;
	paintScrollbarOp( frame: UiFrame, op: WindowScrollbarOp ): number;
}

/*
================
WindowButtonPaint

The common window chrome plus a standard action button.
================
*/
export interface WindowButtonPaint extends WindowPaint {
	button(
		frame: UiFrame,
		spec: {
			id: string;
			value: string;
			x: number;
			y: number;
			width: number;
			disabled?: boolean;
			selected?: boolean;
			clientTop?: number;
		}
	): void;
}

/*
================
AuthoredWindowPaint

What a window laid out by its resinfo page draws with: the native frame,
the page's chrome, and its statics and buttons with live values.
================
*/
export interface AuthoredWindowPaint {
	beginWindow( frame: UiAuthoredFrame ): UiWindowMark;
	endWindow( frame: UiAuthoredFrame, mark: UiWindowMark, owner: string ): void;
	windowOrigin(
		frame: UiAuthoredFrame,
		spec: {
			name: string;
			initial: UiRect;
			options?: { drag?: UiRect; nativeExtent?: readonly [number, number]; };
		}
	): UiRect;
	nativeFrame(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; px: number; py: number; caption: string; closeId: CloseControlId; }
	): void;
	nativePage(
		frame: UiAuthoredFrame,
		spec: { layout: AuthoredLayout; px: number; py: number; exclude?: readonly number[]; }
	): void;
	authoredText(
		frame: UiAuthoredFrame,
		spec: {
			node: AuthoredControl;
			ox: number;
			oy: number;
			value: string;
			clipToControl?: boolean | "clip";
			label?: boolean;
		}
	): void;
	authoredLabeledButton(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; caption: string; disabled?: boolean; }
	): void;
}

/*
================
MessageBoxPaint

A window in the client's message box (message-box.ts) with authored buttons.
================
*/
export interface MessageBoxPaint
	extends Pick<AuthoredWindowPaint, "beginWindow" | "endWindow" | "authoredLabeledButton"> {
	messageChrome(
		frame: UiFrame,
		box: { readonly frame: UiRect; readonly background: UiRect; readonly title: UiRect; },
		caption: string
	): void;
}

/*
================
AuthoredArtPaint

An authored window that also draws pictures of its own: a control's texture
with another path or tint or in part, or an image at a computed place.
================
*/
export interface AuthoredArtPaint extends AuthoredWindowPaint {
	image( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; } ): void;
	authoredImage(
		frame: UiAuthoredFrame,
		spec: {
			node: AuthoredControl;
			ox: number;
			oy: number;
			path?: string;
			fraction?: number;
			tint?: UiQuad["color"];
		}
	): void;
}

/*
================
AuthoredControlPaint

An authored window that also draws one control's own art, a button by its
texture alone and the page arrows.
================
*/
/*
================
FittedLabelPaint

Lays the first value that fits the room: on one line, on two, or in the
narrow face. False when none fits, with nothing drawn.
================
*/
export interface FittedLabelPaint {
	fittedLabel(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; room: UiRect; values: readonly string[]; }
	): boolean;
}
export interface AuthoredControlPaint extends AuthoredArtPaint {
	authoredChrome( frame: UiAuthoredFrame, spec: { node: AuthoredControl; ox: number; oy: number; } ): void;
	authoredButton(
		frame: UiAuthoredFrame,
		spec: {
			node: AuthoredControl;
			ox: number;
			oy: number;
			id: string;
			label: string;
			disabled?: boolean;
			keepsCarry?: boolean;
		}
	): void;
	nativeSpin(
		frame: UiAuthoredFrame,
		spec: {
			node: AuthoredControl;
			px: number;
			py: number;
			previous: string;
			next: string;
			page: number;
			pages: number;
			keepsCarry?: boolean;
		}
	): void;
}

/*
================
AuthoredFormPaint

An authored window with a form in it: closed drop-down boxes, the plain
fills behind their open lists, and the common close button.
================
*/
export interface AuthoredFormPaint extends AuthoredControlPaint {
	rect( frame: UiAuthoredFrame, spec: { r: UiRect; color: UiQuad["color"]; } ): void;
	comboBox(
		frame: UiAuthoredFrame,
		spec: { r: UiRect; id: string; label: string; value: string; disabled?: boolean; }
	): void;
	closeButton( frame: UiAuthoredFrame, x: number, y: number, id: CloseControlId ): void;
}

/*
================
TickBox

One line. inset keeps the box and caption off the control's sides, gap is
the space between the two. color is the caption's when it is not the
default of white for a ticked line and grey for the rest; tint fades the box.
A caption wider than its line ends in an ellipsis, or with whole draws past it.
helpText is the control's tooltip, when the line names itself in one, and
label is the control's accessible name when it has no caption.
================
*/
export interface TickBox {
	readonly id: string;
	readonly caption: string;
	readonly r: UiRect;
	readonly selected: boolean;
	readonly kind?: "check" | "radio";
	readonly inset?: number;
	readonly gap?: number;
	readonly color?: UiQuad["color"];
	readonly tint?: UiQuad["color"];
	readonly whole?: boolean;
	readonly helpText?: string;
	readonly label?: string;
}

/*
================
EditCursor

A text control's editing state. selection is the editor's start, end and
caret end; until the editor has reported them they are unknown.
================
*/
export interface EditCursor {
	readonly focused: boolean;
	readonly selection: readonly (number | undefined)[];
	readonly caretVisible: boolean;
}

/*
================
TextBoard

A multiline text control over r. label is its accessible name.
================
*/
export interface TextBoard extends EditCursor {
	readonly r: UiRect;
	readonly id: string;
	readonly label: string;
	readonly value: string;
	readonly maxLength: number;
}

/*
================
TextEdit

A single-line text control on an authored edit at the window origin ox, oy.
native keeps the control's own insets and horizontal alignment. display maps
a part of the value to what is drawn for it, and keepFocusOnAltPress leaves
the editor open on an Alt press: item links in a chat line use both. wrap
breaks a value wider than a tall control into lines; it stays one line of
text, so Enter still submits it.
================
*/
export interface TextEdit extends EditCursor {
	readonly node: AuthoredControl;
	readonly ox: number;
	readonly oy: number;
	readonly id: string;
	readonly value: string;
	readonly maxLength: number;
	readonly native?: boolean;
	readonly keepFocusOnAltPress?: boolean;
	readonly wrap?: boolean;
	readonly display?: ( part: string ) => string;
}
