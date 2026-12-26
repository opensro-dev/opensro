/*
===========================================================================

experimental-window.ts - draws the Experimental window

Port-only, not native. Options-style tabs over one framed list that scrolls
by whole items (foundation/ui/experimental-list.ts): section headers, then
rows of a box, a label, an ON / OFF word and a help line. The window keeps
the native option window's width and one height on every tab.
experimental-hud.ts owns the preferences and takes the clicks.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { OTHER_PLAYER_EFFECT_LABELS, OTHER_PLAYER_EFFECTS_STEPS } from "@/engine/foundation/animation/effect-owner";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { petGearFilterEqual, petGearFilterSummary } from "@/engine/foundation/gameplay/pet-gear-filter";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { AMBER, INK, JADE } from "@/engine/foundation/ui/board-art";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { chatTranslateLanguageLabel } from "@/engine/foundation/ui/chat-translate";
import {
	EXPERIMENTAL_COLUMN_GAP,
	EXPERIMENTAL_COLUMN_WIDTH,
	EXPERIMENTAL_DESCRIPTION_WIDTH,
	EXPERIMENTAL_HEAD_HEIGHT,
	EXPERIMENTAL_INDENT,
	EXPERIMENTAL_LIST_HEIGHT,
	EXPERIMENTAL_NUMERIC_LABEL_RIGHT,
	EXPERIMENTAL_ROW_HEIGHT,
	EXPERIMENTAL_STATUS_LEFT,
	EXPERIMENTAL_TEXT_GAP,
	experimentalListItems,
	experimentalListRange,
	experimentalListView
} from "@/engine/foundation/ui/experimental-list";
import {
	type ExperimentalOptions,
	renderScales,
	UI_SCALE_MAX,
	UI_SCALE_MIN
} from "@/engine/foundation/ui/experimental-options";
import type { ExperimentalRow, ExperimentalTab } from "@/engine/foundation/ui/experimental-tabs";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import type { AuthoredFormPaint, UiAuthoredFrame, WindowPaint } from "../frame/frame-contract";
import { EXPERIMENTAL_KEY_EDITOR_ID, type createExperimentalHud } from "./experimental-hud";

const PANEL = "Experimental";
const OWNER = "primary";
const WIDTH = 710;
const HEIGHT = 488;
const CLOSE_AT = [ WIDTH - 26, 10 ] as const;

// The native tab is 78 pixels; more tabs than the window holds share its width.
const TAB_WIDTH = 78;
const TAB_GAP = 2;
const TAB_TOP = 40;
const TAB_HEIGHT = 24;
const TAB_CLIENT: UiRect = [ 0, 9, 0, 6 ];
const TABS_SIDES = 10;

// The option page's tile and frame, stretched to this window.
const TILE: UiRect = [ 27, 78, WIDTH - 54, HEIGHT - 140 ];
const FRAME: UiRect = [ 11, 62, WIDTH - 22, HEIGHT - 108 ];
// The list holds two columns of rows, their gap and the scrollbar, and sits
// directly on the window's inner frame: a second frame around it read as a
// section nested in a section.
const LIST_TOP = 72;
const SCROLL: UiRect = [ 664, 92, 16, EXPERIMENTAL_LIST_HEIGHT - 56 ];

const COLUMN_LEFT = 27;
const COLUMN_PITCH = EXPERIMENTAL_COLUMN_WIDTH + EXPERIMENTAL_COLUMN_GAP;
const HEAD_BAR = 28;
const HEAD_MARK = 3;
const HEAD_TEXT_INSET = 12;

// One row, from its own corner: the plate, the mark of a changed or hovered
// row, its two lines of text and the value on the right.
const ROW_HOVER: UiQuad["color"] = [ 1, 0.85, 0.55, 0.12 ];
const ROW_PLATE_HEIGHT = EXPERIMENTAL_ROW_HEIGHT - 2;
const ROW_MARK: UiRect = [ 0, 2, 2, EXPERIMENTAL_ROW_HEIGHT - 6 ];
// A row whose parent option is off.
const DIM_ALPHA = 0.5;
const LINE_TOP = 4;
const LINE_HEIGHT = 16;
const LABEL_CLIENT: UiRect = [ 0, 2, 0, 0 ];
const SWITCH_LABEL_LEFT = 30;
const VALUE_LABEL_LEFT = 12;
const HELP_LEFT = 8;
const SWITCH_HELP_TOP = 22;
const VALUE_HELP_TOP = 26;
const HELP_GREY = 180 / 255;
const BOX_LEFT = 8;
const BOX_SIZE = 16;
// The ON / OFF word: gold when on, grey when off.
const STATUS_WIDTH = 48;
const ON_COLOR: UiQuad["color"] = [ 1, 0.85, 0.54, 1 ];
const OFF_COLOR: UiQuad["color"] = [ 0.55, 0.55, 0.5, 1 ];
const CENTERED = 1;
const RIGHT = 2;

// The rows with a value instead of a switch.
const VALUE_KEYS: readonly string[] = [
	"renderScale",
	"uiScale",
	"otherPlayerEffects",
	"petGearFilter",
	"chatTranslateLanguage",
	"quickbarKeyEditor"
];
const CHOICES_LEFT = 150;
const CHOICE_PITCH = 56;
const CHOICE_WIDTH = 54;
const OPENER_LEFT = 220;
const OPENER_WIDTH = 84;
const VALUE_BUTTON_TOP = 2;
const PREVIOUS_LEFT = 156;
const LANGUAGE: UiRect = [ 182, LINE_TOP, 96, LINE_HEIGHT ];
const NEXT_LEFT = 280;
const STEP_WIDTH = 24;
// The option slider's thumb over a drawn groove, as the Audio tab draws its
// thumb; the range control under it owns the drag and the keys.
const SLIDER: UiRect = [ 141, 0, 140, 16 ];
const GROOVE_TOP = 7;
const GROOVE_HEIGHT = 2;
const GROOVE_COLOR: UiQuad["color"] = [ 0.45, 0.45, 0.45, 1 ];
const THUMB_SIZE = 16;
const THUMB_ART = nativeImage( "Media/interface/ifcommon/com_scroll_button.ddj" );
const PERCENT: UiRect = [ 273, LINE_TOP, 34, LINE_HEIGHT ];

// The option page's own three buttons, in the band under the frame.
const FOOTER_PITCH = 103;
const FOOTER_TOP = 46;
const FOOTER_EDGE = 5;
const FOOTER = [
	{ key: "GDR_OPTION_BTN_DEF", id: "experimental-default" },
	{ key: "GDR_OPTION_BTN_OK", id: "experimental-confirm" },
	{ key: "GDR_OPTION_BTN_CANC", id: "experimental-cancel" }
] as const;

/*
================
ExperimentalPaint
================
*/
export interface ExperimentalPaint extends AuthoredFormPaint {
	windowBox: WindowPaint["windowBox"];
	image( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; color?: UiQuad["color"]; } ): void;
	button(
		frame: UiAuthoredFrame,
		spec: {
			id: string;
			value: string;
			x: number;
			y: number;
			width: number;
			disabled?: boolean;
			selected?: boolean;
		}
	): void;
	nativeTab(
		frame: UiAuthoredFrame,
		spec: {
			id: string;
			caption: string;
			r: UiRect;
			selected: boolean;
			style: { family: string; client?: UiRect; };
		}
	): void;
}

/*
================
ExperimentalView

tabs are the ones this session lists. installStatus is how far the whole
game's download has got and translateStatus how the chat translation does;
"" when there is nothing to tell.
================
*/
export interface ExperimentalView {
	readonly hud: ReturnType<typeof createExperimentalHud>;
	readonly tabs: readonly ExperimentalTab[];
	readonly installStatus: string;
	readonly translateStatus: string;
}

/*
================
PlacedRow

A row at its corner on the screen, with what its parts share.
================
*/
interface PlacedRow {
	readonly row: ExperimentalRow;
	readonly x: number;
	readonly y: number;
	readonly draft: ExperimentalOptions;
	readonly label: AuthoredControl;
	readonly indent: number;
	readonly numeric: boolean;
	readonly alpha: number;
	readonly changed: boolean;
	// This row's own share of the download's progress.
	readonly installStatus: string;
}

/*
================
within

A rectangle given from the corner of the part it belongs to.
================
*/
function within( x: number, y: number, r: UiRect ): UiRect {
	return [ x + r[0], y + r[1], r[2], r[3] ];
}

/*
================
rowChanged
================
*/
function rowChanged( { key }: ExperimentalRow, draft: ExperimentalOptions, saved: ExperimentalOptions ): boolean {
	if ( key === "quickbarKeyEditor" ) return false;
	if ( key === "petGearFilter" ) return !petGearFilterEqual( draft.petGearFilter, saved.petGearFilter );
	return draft[key] !== saved[key];
}

/*
================
rowHelp

The row is one line. Hover also explains prerequisites, pending edits and
install progress.
================
*/
function rowHelp( { row, draft, changed, installStatus }: PlacedRow, enabled: boolean ): string {
	return [
		row.label + (enabled ? "  ON" : "  OFF"),
		row.help ?? row.description,
		row.parent && !draft[row.parent] ? "Enable the pickup filter for this setting to take effect." : "",
		changed ? "Unsaved change. Press Confirm to keep this setting." : "",
		installStatus
	].filter( Boolean ).join( "\n" );
}

/*
================
rowDescription
================
*/
function rowDescription( { row, draft, installStatus }: PlacedRow, translateStatus: string ): string {
	if ( row.key === "petGearFilter" ) return petGearFilterSummary( draft.petGearFilter );
	if ( row.key === "chatAutoTranslate" && translateStatus ) return translateStatus;
	if ( row.key === "chatTranslateLanguage" && draft.chatAutoTranslate ) {
		return `Incoming chat translates to ${chatTranslateLanguageLabel( draft.chatTranslateLanguage )}.`;
	}
	return installStatus || row.description;
}

/*
================
drawTabs
================
*/
function drawTabs(
	frame: UiAuthoredFrame,
	draw: ExperimentalPaint,
	{ px, py, tabs, current }: { px: number; py: number; tabs: readonly ExperimentalTab[]; current: number; }
) {
	const pitch = Math.min( TAB_WIDTH, Math.floor( (WIDTH - TABS_SIDES) / tabs.length ) );
	const start = px + (WIDTH - (tabs.length * pitch - TAB_GAP)) / 2;
	for ( const [i, { title }] of tabs.entries() ) {
		draw.nativeTab( frame, {
			id: "experimental-tab:" + i,
			caption: title,
			r: [ start + i * pitch, py + TAB_TOP, pitch - TAB_GAP, TAB_HEIGHT ],
			selected: i === current,
			style: { family: "com_tab", client: TAB_CLIENT }
		} );
	}
}

/*
================
drawHead

A section's header bar across both columns.
================
*/
function drawHead( frame: UiAuthoredFrame, draw: ExperimentalPaint, title: string, x: number, y: number ) {
	const bar: UiRect = [
		x + COLUMN_LEFT,
		y + (EXPERIMENTAL_HEAD_HEIGHT - HEAD_BAR) / 2,
		COLUMN_PITCH + EXPERIMENTAL_COLUMN_WIDTH,
		HEAD_BAR
	];
	draw.rect( frame, { r: bar, color: INK } );
	draw.rect( frame, { r: [ bar[0], bar[1], HEAD_MARK, bar[3] ], color: JADE } );
	const at: UiRect = [ bar[0] + HEAD_TEXT_INSET, bar[1], bar[2] - HEAD_TEXT_INSET, bar[3] ];
	frame.quads.push( ...frame.text.quads( title, at, frame.full, JADE, { vAlign: 1 } ) );
}

/*
================
drawChoices

The row's few values, one button each.
================
*/
function drawChoices(
	frame: UiAuthoredFrame,
	draw: ExperimentalPaint,
	{ row, x, y }: PlacedRow,
	choices: readonly { readonly value: string | number; readonly caption: string; readonly selected: boolean; }[]
) {
	for ( const [i, { value, caption, selected }] of choices.entries() ) {
		draw.button( frame, {
			id: row.id + ":" + value,
			value: caption,
			x: x + CHOICES_LEFT + i * CHOICE_PITCH,
			y,
			width: CHOICE_WIDTH,
			selected
		} );
	}
}

/*
================
drawSlider
================
*/
function drawSlider( frame: UiAuthoredFrame, draw: ExperimentalPaint, { row, x, y, draft, label }: PlacedRow ) {
	const r = within( x, y, SLIDER ), value = draft.uiScale, valueText = value + "%";
	const travel = (value - UI_SCALE_MIN) * (r[2] - THUMB_SIZE) / (UI_SCALE_MAX - UI_SCALE_MIN);
	draw.rect( frame, { r: [ r[0], y + GROOVE_TOP, r[2], GROOVE_HEIGHT ], color: GROOVE_COLOR } );
	draw.image( frame, { r: [ r[0] + Math.trunc( travel ), y, THUMB_SIZE, THUMB_SIZE ], path: THUMB_ART } );
	draw.authoredText( frame, {
		node: { ...label, rect: PERCENT, client: LABEL_CLIENT },
		ox: x,
		oy: y,
		value: valueText
	} );
	frame.controls.push( {
		id: row.id,
		label: row.label,
		kind: "range",
		rect: r,
		min: UI_SCALE_MIN,
		max: UI_SCALE_MAX,
		value: String( value ),
		valueText,
		helpText: row.label + " " + valueText + "\n" + row.description
	} );
}

/*
================
drawOpener

The button that opens the row's own window.
================
*/
function drawOpener( frame: UiAuthoredFrame, draw: ExperimentalPaint, { row, x, y, draft }: PlacedRow ) {
	const keys = row.key === "quickbarKeyEditor";
	draw.button( frame, {
		id: keys ? EXPERIMENTAL_KEY_EDITOR_ID : row.id + ":open",
		value: keys ? "Keys" : "Configure",
		x: x + OPENER_LEFT,
		y: y + VALUE_BUTTON_TOP,
		width: OPENER_WIDTH,
		disabled: keys && !draft.quickbarKeys
	} );
}

/*
================
drawLanguage
================
*/
function drawLanguage( frame: UiAuthoredFrame, draw: ExperimentalPaint, { row, x, y, draft, alpha }: PlacedRow ) {
	const step = { y: y + VALUE_BUTTON_TOP, width: STEP_WIDTH, disabled: !draft.chatAutoTranslate };
	const name = chatTranslateLanguageLabel( draft.chatTranslateLanguage ), style = { hAlign: CENTERED, vAlign: 1 };
	draw.button( frame, { id: row.id + ":prev", value: "<", x: x + PREVIOUS_LEFT, ...step } );
	frame.quads.push( ...frame.text.quads( name, within( x, y, LANGUAGE ), frame.full, [ 1, 1, 1, alpha ], style ) );
	draw.button( frame, { id: row.id + ":next", value: ">", x: x + NEXT_LEFT, ...step } );
}

/*
================
drawSwitch

The box and the ON / OFF word. The whole row takes the click, and a drag on
it scrolls the list.
================
*/
function drawSwitch( frame: UiAuthoredFrame, draw: ExperimentalPaint, placed: PlacedRow ) {
	const { row, x, y, draft, indent, alpha } = placed, enabled = !!draft[row.key as keyof ExperimentalOptions];
	const box: UiRect = [ x + BOX_LEFT + indent, y + LINE_TOP, BOX_SIZE, BOX_SIZE ];
	draw.image( frame, { r: box, path: tickBoxArt( "check", enabled ), color: [ 1, 1, 1, alpha ] } );
	const [red, green, blue, opacity] = enabled ? ON_COLOR : OFF_COLOR;
	const word: UiRect = [ x + EXPERIMENTAL_STATUS_LEFT, y + LINE_TOP, STATUS_WIDTH, LINE_HEIGHT ];
	frame.quads.push(
		...frame.text.quads( enabled ? "ON" : "OFF", word, frame.full, [ red, green, blue, opacity * alpha ], {
			hAlign: RIGHT,
			vAlign: 1
		} )
	);
	frame.controls.push( {
		id: row.id,
		label: row.label,
		kind: "button",
		rect: [ x, y, EXPERIMENTAL_COLUMN_WIDTH, EXPERIMENTAL_ROW_HEIGHT ],
		selected: enabled,
		draggable: true,
		helpText: rowHelp( placed, enabled )
	} );
}

/*
================
drawValue

What the row sets.
================
*/
function drawValue( frame: UiAuthoredFrame, draw: ExperimentalPaint, placed: PlacedRow ) {
	const { row: { key }, draft } = placed;
	if ( key === "renderScale" ) {
		const choices = renderScales().map( scale => ({
			value: scale,
			caption: scale + "%",
			selected: draft.renderScale === scale
		}) );
		drawChoices( frame, draw, placed, choices );
	} else if ( key === "otherPlayerEffects" ) {
		const choices = OTHER_PLAYER_EFFECTS_STEPS.map( step => ({
			value: step,
			caption: OTHER_PLAYER_EFFECT_LABELS[step],
			selected: draft.otherPlayerEffects === step
		}) );
		drawChoices( frame, draw, placed, choices );
	} else if ( key === "uiScale" ) drawSlider( frame, draw, placed );
	else if ( key === "petGearFilter" || key === "quickbarKeyEditor" ) drawOpener( frame, draw, placed );
	else if ( key === "chatTranslateLanguage" ) drawLanguage( frame, draw, placed );
	else drawSwitch( frame, draw, placed );
}

/*
================
drawRow
================
*/
function drawRow(
	frame: UiAuthoredFrame,
	draw: ExperimentalPaint,
	placed: PlacedRow,
	translateStatus: string
) {
	const { row, x, y, label, indent, numeric, alpha, changed } = placed, hovered = frame.hover === row.id;
	const plate: UiRect = [ x, y, EXPERIMENTAL_COLUMN_WIDTH, ROW_PLATE_HEIGHT ];
	draw.rect( frame, { r: plate, color: hovered ? ROW_HOVER : INK } );
	if ( changed || hovered ) draw.rect( frame, { r: within( x, y, ROW_MARK ), color: changed ? AMBER : JADE } );
	const left = (numeric ? VALUE_LABEL_LEFT : SWITCH_LABEL_LEFT) + indent, color = label.color;
	const right = numeric ? EXPERIMENTAL_NUMERIC_LABEL_RIGHT : EXPERIMENTAL_STATUS_LEFT - EXPERIMENTAL_TEXT_GAP;
	// An empty node text fits one painted line; the control still carries the
	// full label.
	const line = { ox: x, oy: y, clipToControl: true };
	draw.authoredText( frame, {
		...line,
		node: {
			...label,
			text: "",
			rect: [ left, LINE_TOP, right - left, LINE_HEIGHT ],
			client: LABEL_CLIENT,
			color: [ color[0], color[1], color[2], color[3] * alpha ]
		},
		value: row.label
	} );
	drawValue( frame, draw, placed );
	const top = numeric ? VALUE_HELP_TOP : SWITCH_HELP_TOP;
	draw.authoredText( frame, {
		...line,
		node: {
			...label,
			text: "",
			rect: [ HELP_LEFT + indent, top, EXPERIMENTAL_DESCRIPTION_WIDTH - indent, LINE_HEIGHT ],
			client: [ 0, 0, 0, 0 ],
			color: [ HELP_GREY, HELP_GREY, HELP_GREY, alpha ]
		},
		value: rowDescription( placed, translateStatus )
	} );
}

/*
================
drawList

The items in view and the list's scrollbar. A line holds up to two rows,
left to right.
================
*/
function drawList(
	frame: UiAuthoredFrame,
	draw: ExperimentalPaint,
	{ hud, tabs, installStatus, translateStatus }: ExperimentalView,
	{ px, py }: { px: number; py: number; }
) {
	const { tab, draft, scroll, saved } = hud.state(), label = frame.hud!.windows.ifgameoptionslot!;
	const items = experimentalListItems( tabs[tab]!.sections ), shown = experimentalListView( items, scroll );
	const top = py + LIST_TOP;
	/*
	================
	place
	================
	*/
	const place = ( row: ExperimentalRow, column: number, y: number ): PlacedRow => ({
		row,
		x: px + COLUMN_LEFT + column * COLUMN_PITCH,
		y,
		draft,
		label: label.GDR_GAME_OPTION_SLOT_STA1!,
		indent: row.parent ? EXPERIMENTAL_INDENT : 0,
		numeric: VALUE_KEYS.includes( row.key ),
		alpha: row.parent && !draft[row.parent] ? DIM_ALPHA : 1,
		changed: rowChanged( row, draft, saved ),
		// Port-only (#3926): live progress takes the first pixels on the
		// install row. The full description is still available on hover.
		installStatus: row.key === "wholeGameInstall" ? installStatus : ""
	});
	if ( shown.pinned !== null ) drawHead( frame, draw, shown.pinned, px, top );
	for ( const { item, top: itemTop } of shown.slots ) {
		if ( item.kind === "head" ) drawHead( frame, draw, item.title, px, top + itemTop );
		else item.rows.forEach( ( row, i ) => drawRow( frame, draw, place( row, i, top + itemTop ), translateStatus ) );
	}
	const range = experimentalListRange( items );
	if ( range <= 0 ) return;
	const { resources: { size }, full, hover, pressed } = frame, below = range - Math.trunc( scroll );
	const track = within( px, py, SCROLL );
	const bar = chatScrollbar( "experimental-scroll", track, range + 1, 1, below, size, full, hover, pressed );
	frame.paths.push( ...bar.paths );
	frame.quads.push( ...bar.quads );
	frame.controls.push( ...bar.controls );
}

/*
================
drawFooter
================
*/
function drawFooter(
	frame: UiAuthoredFrame,
	draw: ExperimentalPaint,
	{ px, py, layout }: { px: number; py: number; layout: AuthoredLayout; }
) {
	for ( const [i, { key, id }] of FOOTER.entries() ) {
		const button = layout[key]!, [width, height] = button.size;
		const left = Math.round( (WIDTH - (FOOTER_PITCH * (FOOTER.length - 1) + width)) / 2 ) + i * FOOTER_PITCH;
		const top = HEIGHT - FOOTER_TOP + Math.round( (FOOTER_TOP - FOOTER_EDGE - height) / 2 );
		const node = { ...button, rect: [ left, top, width, height ] as const };
		draw.authoredLabeledButton( frame, { node, ox: px, oy: py, id, caption: frame.copy( button.text ) } );
	}
}

/*
================
drawExperimentalWindow
================
*/
export function drawExperimentalWindow( frame: UiAuthoredFrame, draw: ExperimentalPaint, view: ExperimentalView ) {
	const initial: UiRect = [ (frame.w - WIDTH) / 2, (frame.h - HEIGHT) / 2, WIDTH, HEIGHT ];
	const mark = draw.beginWindow( frame ), [px, py] = draw.windowOrigin( frame, { name: PANEL, initial } );
	const layout = frame.hud!.windows.ifoption!;
	draw.windowBox( frame, { title: PANEL, x: px, y: py, width: WIDTH, height: HEIGHT } );
	draw.closeButton( frame, px + CLOSE_AT[0], py + CLOSE_AT[1], panelCloseId( PANEL ) );
	drawTabs( frame, draw, { px, py, tabs: view.tabs, current: view.hud.state().tab } );
	draw.authoredChrome( frame, { node: { ...layout.GDR_OPTION_BGTILE!, rect: TILE }, ox: px, oy: py } );
	const ring = { ...layout.GDR_OPTION_WND_GAME!, type: "CIFFrame", rect: FRAME };
	draw.authoredChrome( frame, { node: ring, ox: px, oy: py } );
	drawList( frame, draw, view, { px, py } );
	drawFooter( frame, draw, { px, py, layout } );
	draw.endWindow( frame, mark, OWNER );
}
