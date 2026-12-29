/*
===========================================================================

gm-console-view.ts - the GM console's panel, as drawn

The native console: its last lines over a prompt. Port-only: while a
codename catalogue is open (gm-helper.ts) the panel grows downward and lists
that instead.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { UiAuthoredFrame } from "../frame/frame-contract";

type Color = UiQuad["color"];

// 720090: fixed 600x112.
const WIDTH = 600;
const HEIGHT = 112;
const LEFT = 5;
const TOP = 2;
const LINE_HEIGHT = 13;
const SHOWN_LINES = 7;
const WHOLE = [ 0, 0, 1, 1 ] as const;
const CLEAR = [ 0, 0, 0, 0 ] as const;
// 5086E0: black alpha C8 at left, 0 at right.
const SHADE = [ 0, 0, 0, 200 / 255 ] as const;
const LIST_SHADE = [ 0, 0, 0, 215 / 255 ] as const;
const TEXT_COLOR = [ 200 / 255, 200 / 255, 200 / 255, 1 ] as const;
const CHOSEN_COLOR = [ 1, 1, 1, 1 ] as const;
const DIM_COLOR = [ 160 / 255, 160 / 255, 160 / 255, 1 ] as const;
const PINK = [ 1, 128 / 255, 1, 1 ] as const;
const MARKED = [ .2, .4, .7, .6 ] as const;
const PROMPT = "C:>";
const PROMPT_GAP = 2;
const INPUT_HEIGHT = 16;
const INPUT_MAX = 255;
const CARET_WIDTH = 2;
// How far the caret stays inside the input's right edge.
const CARET_ROOM = 3;
const TAB_LEFT = 6;
const TAB_HEIGHT = 14;
const TAB_PADDING = 8;
const TAB_GAP = 8;
// A tab takes clicks this far left of its name.
const TAB_REACH = 2;
const LIST_TOP = 20;
// The tabs above the list and the prompt under it.
const LIST_MARGIN = 44;
const NAME_LEFT = 300;
const NAME_WIDTH = 300;
const CODENAME_WIDTH = 295;
const COLUMN_HEIGHT = 22;
const BAR_LEFT = 596;
const BAR_WIDTH = 4;
const THUMB_MIN = 12;
const TRACK_COLOR = [ 0, 0, 0, 120 / 255 ] as const;
const THUMB_COLOR = [ 160 / 255, 160 / 255, 160 / 255, 220 / 255 ] as const;

/*
================
GmConsolePaint
================
*/
export interface GmConsolePaint {
	rect( frame: UiAuthoredFrame, spec: { r: UiRect; color: Color; clip?: UiRect; } ): void;
	label(
		frame: UiAuthoredFrame,
		spec: { value: string; x: number; y: number; color?: Color; clip?: UiRect; }
	): void;
}

/*
================
GmCatalogueView

The open catalogue: its panel's height, the height of one row, how many
entries each tab has and the rows from first on that show.
================
*/
export interface GmCatalogueView {
	readonly height: number;
	readonly rowHeight: number;
	readonly tab: string;
	readonly counts: { readonly items: number; readonly monsters: number; readonly uniques: number; };
	readonly first: number;
	readonly selected: number;
	readonly total: number;
	readonly rows: readonly { readonly codename: string; readonly name: string; }[];
}

/*
================
GmConsoleView

y is the panel's top while it slides in. catalogue is null while the
console shows its lines.
================
*/
export interface GmConsoleView {
	readonly y: number;
	readonly lines: readonly string[];
	readonly text: string;
	readonly selection: readonly number[];
	readonly focused: boolean;
	readonly caretVisible: boolean;
	readonly caretHeight: number;
	readonly catalogue: GmCatalogueView | null;
}

/*
================
drawGmConsole
================
*/
export function drawGmConsole( frame: UiAuthoredFrame, draw: GmConsolePaint, view: GmConsoleView ) {
	const { y, catalogue } = view, panel: UiRect = [ 0, y, WIDTH, catalogue?.height ?? HEIGHT ];
	frame.blocks.push( panel );
	if ( catalogue ) {
		// The catalogue is port-only, so it uses a solid panel behind its two
		// columns instead of the native fade that would leave the name
		// column hard to read.
		shade( frame, panel, LIST_SHADE, LIST_SHADE );
		drawTabs( frame, draw, panel, catalogue );
		drawRows( frame, draw, panel, catalogue );
		drawScrollbar( frame, draw, panel, catalogue );
	} else {
		shade( frame, panel, SHADE, CLEAR );
		for ( const [i, value] of view.lines.slice( -SHOWN_LINES ).entries() ) {
			draw.label( frame, { value, x: LEFT, y: y + TOP + i * LINE_HEIGHT, color: TEXT_COLOR, clip: panel } );
		}
	}
	drawPrompt( frame, draw, panel, view );
}

/*
================
shade
================
*/
function shade( frame: UiAuthoredFrame, rect: UiRect, color: Color, rightColor: Color ) {
	frame.quads.push( { rect, uv: WHOLE, color, rightColor, texture: "", clip: frame.full } );
}

/*
================
drawTabs
================
*/
function drawTabs( frame: UiAuthoredFrame, draw: GmConsolePaint, panel: UiRect, { counts, tab }: GmCatalogueView ) {
	const tabs = [
		[ "items", "Items", counts.items ],
		[ "monsters", "Monsters", counts.monsters ],
		[ "uniques", "Uniques", counts.uniques ]
	] as const;
	const y = panel[1] + TOP;
	let x = TAB_LEFT;
	for ( const [id, name, count] of tabs ) {
		const value = name + " " + count, width = frame.text.run( value ).width + TAB_PADDING;
		draw.label( frame, { value, x, y, color: id === tab ? PINK : DIM_COLOR, clip: panel } );
		frame.controls.push( {
			id: "gm-helper-tab:" + id,
			label: name,
			kind: "button",
			rect: [ x - TAB_REACH, y, width, TAB_HEIGHT ]
		} );
		x += width + TAB_GAP;
	}
}

/*
================
drawRows
================
*/
function drawRows( frame: UiAuthoredFrame, draw: GmConsolePaint, panel: UiRect, list: GmCatalogueView ) {
	const top = panel[1] + LIST_TOP, { rows, first, selected, rowHeight } = list;
	if ( !rows.length ) {
		draw.label( frame, { value: "No matching codename", x: LEFT, y: top, color: TEXT_COLOR, clip: panel } );
	}
	for ( const [i, { codename, name }] of rows.entries() ) {
		const index = first + i, y = top + i * rowHeight, chosen = index === selected;
		const rect: UiRect = [ 0, y, WIDTH, rowHeight ], color = chosen ? CHOSEN_COLOR : TEXT_COLOR;
		if ( chosen ) draw.rect( frame, { r: rect, color: MARKED, clip: panel } );
		draw.label( frame, { value: codename, x: LEFT, y, color, clip: [ 0, y, CODENAME_WIDTH, COLUMN_HEIGHT ] } );
		draw.label( frame, { value: name, x: NAME_LEFT, y, color, clip: [ NAME_LEFT, y, NAME_WIDTH, COLUMN_HEIGHT ] } );
		frame.controls.push( { id: "gm-helper-row:" + index, label: codename + " " + name, kind: "button", rect } );
	}
}

/*
================
drawScrollbar

Only while the catalogue has more entries than fit.
================
*/
function drawScrollbar( frame: UiAuthoredFrame, draw: GmConsolePaint, panel: UiRect, list: GmCatalogueView ) {
	const top = panel[1] + LIST_TOP, height = panel[3] - LIST_MARGIN, { total, first, rowHeight } = list;
	const fits = Math.max( 1, Math.floor( height / rowHeight ) );
	if ( total <= fits ) return;
	const thumb = Math.max( THUMB_MIN, Math.round( height * fits / total ) );
	const y = top + Math.round( (height - thumb) * first / Math.max( 1, total - fits ) );
	draw.rect( frame, { r: [ BAR_LEFT, top, BAR_WIDTH, height ], color: TRACK_COLOR, clip: panel } );
	draw.rect( frame, { r: [ BAR_LEFT, y, BAR_WIDTH, thumb ], color: THUMB_COLOR, clip: panel } );
}

/*
================
drawPrompt

The line being typed. It scrolls left once the caret would leave the box.
================
*/
function drawPrompt( frame: UiAuthoredFrame, draw: GmConsolePaint, panel: UiRect, view: GmConsoleView ) {
	const { text, focused, caretVisible } = view, measure = ( value: string ) => frame.text.run( value ).width;
	const y = panel[1] + panel[3] - INPUT_HEIGHT, left = LEFT + measure( PROMPT ) + PROMPT_GAP;
	const box: UiRect = [ left, y, WIDTH - left, INPUT_HEIGHT ];
	draw.label( frame, { value: PROMPT, x: LEFT, y, color: PINK, clip: panel } );
	const start = Math.max( 0, Math.min( text.length, view.selection[0] ?? 0 ) );
	const end = Math.max( start, Math.min( text.length, view.selection[1] ?? start ) );
	const before = measure( text.slice( 0, start ) ), through = measure( text.slice( 0, end ) );
	const scroll = focused ? Math.max( 0, through - box[2] + CARET_ROOM ) : 0;
	if ( focused && end > start ) {
		const r: UiRect = [ left + before - scroll, y, through - before, INPUT_HEIGHT ];
		draw.rect( frame, { r, color: MARKED, clip: box } );
	}
	const line: UiRect = [ left - scroll, y, Math.max( box[2], measure( text ) ), INPUT_HEIGHT ];
	frame.quads.push( ...frame.text.quads( text, line, box, PINK ) );
	if ( focused && caretVisible ) {
		const r: UiRect = [ left + through - scroll, y, CARET_WIDTH, view.caretHeight ];
		draw.rect( frame, { r, color: PINK, clip: box } );
	}
	frame.controls.push( {
		id: "gm-input",
		label: "GM command",
		kind: "text",
		value: text,
		rect: box,
		maxLength: INPUT_MAX
	} );
}
