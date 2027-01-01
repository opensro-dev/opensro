/*
===========================================================================

alchemy-parts.ts - the drawn parts the Alchemy window's own pages share

Port-only, not native to v1.150: the later client's tile and frame, its
button, a question with two answers, and the row of tabs. The dismantle alert
(#3915) and the Socket page (#3911) ask with the same question; the Socket and
the Upgrade page (#4574) share the bar.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { ALCHEMY_BOX_TABS } from "@/engine/foundation/ui/alchemy-selection";
import { frameRing, nativeFrameParts } from "@/engine/foundation/ui/frame-ring";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import { textLines } from "@/engine/foundation/ui/text-lines";
import type { UiAuthoredFrame } from "../frame/frame-contract";

const INTERFACE = "Media/interface/";
const TILE = nativeImage( INTERFACE + "ifcommon/bg_tile/com_bg_tile_b.ddj" );
const FRAME_PARTS = nativeFrameParts( INTERFACE + "frame/frameg_wnd_" );
const BUTTON = INTERFACE + "ifcommon/com_mid_button02.ddj";
const TAB = INTERFACE + "alchemy/alcm_tab.ddj";
const FULL_UV: UiRect = [ 0, 0, 1, 1 ];
const WHITE: UiQuad["color"] = [ 1, 1, 1, 1 ];
const DIM: UiQuad["color"] = [ .62, .62, .62, 1 ];
const CENTER = { hAlign: 1, vAlign: 0 } as const;
const BUTTON_TEXT_INSET = 6;
const LINE_HEIGHT = 14;

const QUESTION_SIZE = [ 300, 118 ] as const;
const QUESTION_TEXT_RECT: UiRect = [ 16, 16, 268, 44 ];
const YES_RECT: UiRect = [ 32, 76, 112, 24 ];
const NO_RECT: UiRect = [ 156, 76, 112, 24 ];

// The tabs' row, from the window's corner. Tabs that do not fit at the
// authored step share the row's width by their names (tabSpans).
const TAB_LEFT = 18;
const TAB_TOP = 49;
const TAB_STEP = 86;
const TAB_GAP = 2;
const TAB_SIZE = [ 80, 24 ] as const;
const TAB_ROW_WIDTH = 344;
// The most room a tab gets past its name.
const TAB_SPARE = 12;
const TAB_TEXT_TOP = 5;
const TAB_TEXT_INSET = 4;
const NARROW_TEXT_INSET = 1;
const LAMP_WIDTH = 20;
const LAMP = INTERFACE + "alchemy/alcm_lamp_";

// The bar of a request the server takes its time over, from the page's corner.
const GAUGE_FRAME = nativeImage( INTERFACE + "party/pt_progress_window.ddj" );
const GAUGE_FILL = nativeImage( INTERFACE + "party/pt_progress.ddj" );
const GAUGE_RECT: UiRect = [ 22, 148, 332, 24 ];
const GAUGE_FILL_RECT: UiRect = [ 28, 154, 320, 12 ];
// The server's wait (action/alchemybatch.go, compoundClock).
const GAUGE_MS = 4000;

/*
================
placed
================
*/
export function placed( r: UiRect, x: number, y: number ): UiRect {
	return [ x + r[0], y + r[1], r[2], r[3] ];
}

/*
================
drawImage
================
*/
export function drawImage( frame: UiAuthoredFrame, rect: UiRect, texture: string, uv: UiRect = FULL_UV ) {
	frame.paths.push( texture );
	if ( frame.resources.has( texture ) ) frame.quads.push( { rect, texture, uv, clip: frame.full, color: WHITE } );
}

/*
================
drawPanel

The later page's tile inside its frame.
================
*/
export function drawPanel( frame: UiAuthoredFrame, rect: UiRect ) {
	frame.paths.push( TILE, ...FRAME_PARTS );
	frame.quads.push(
		...normalTile( rect, TILE, frame.resources.size( TILE ), frame.full ),
		...frameRing( rect, FRAME_PARTS, FRAME_PARTS.map( part => frame.resources.size( part ) ), frame.full )
	);
}

/*
================
drawWords

A whole sentence, broken into lines at the rect's width.
================
*/
export function drawWords( frame: UiAuthoredFrame, value: string, rect: UiRect ) {
	const lines = textLines( value, rect[2], line => frame.text.run( line ).width );
	lines.forEach( ( line, i ) => {
		const at: UiRect = [ rect[0], rect[1] + i * LINE_HEIGHT, rect[2], LINE_HEIGHT ];
		frame.quads.push( ...frame.text.quads( line, at, frame.full, WHITE ) );
	} );
}

/*
================
drawButton
================
*/
export function drawButton(
	frame: UiAuthoredFrame,
	spec: { readonly id: string; readonly label: string; readonly rect: UiRect; readonly disabled: boolean; }
) {
	const { id, label, rect, disabled } = spec;
	const face = disabled ? "_disable" : frame.pressed === id ? "_press" : frame.hover === id ? "_focus" : "";
	drawImage( frame, rect, face ? nativeImageState( BUTTON, face ) : nativeImage( BUTTON ) );
	const text: UiRect = [ rect[0], rect[1] + BUTTON_TEXT_INSET, rect[2], rect[3] - BUTTON_TEXT_INSET ];
	frame.quads.push( ...frame.text.quads( label, text, frame.full, disabled ? DIM : WHITE, CENTER ) );
	frame.controls.push( { id, label, rect, kind: "button", disabled } );
}

/*
================
drawGauge

Empty while nothing runs (no startedAtMs).
================
*/
export function drawGauge(
	frame: UiAuthoredFrame,
	spec: {
		readonly px: number;
		readonly py: number;
		readonly nowMs: number;
		readonly startedAtMs: number | undefined;
	}
) {
	const { px, py, nowMs, startedAtMs } = spec;
	drawImage( frame, placed( GAUGE_RECT, px, py ), GAUGE_FRAME );
	if ( startedAtMs === undefined ) return;
	const done = Math.min( 1, Math.max( 0, (nowMs - startedAtMs) / GAUGE_MS ) );
	const fill = placed( GAUGE_FILL_RECT, px, py );
	drawImage( frame, [ fill[0], fill[1], fill[2] * done, fill[3] ], GAUGE_FILL, [ 0, 0, done, 1 ] );
}

/*
================
drawQuestion
================
*/
export function drawQuestion(
	frame: UiAuthoredFrame,
	spec: {
		readonly x: number;
		readonly y: number;
		readonly text: string;
		readonly yes: { readonly id: string; readonly label: string; };
		readonly no: { readonly id: string; readonly label: string; };
		readonly disabled?: boolean;
	}
) {
	const { x, y, yes, no, disabled = false } = spec, back: UiRect = [ x, y, ...QUESTION_SIZE ];
	frame.blocks.push( back );
	drawPanel( frame, back );
	drawWords( frame, spec.text, placed( QUESTION_TEXT_RECT, x, y ) );
	drawButton( frame, { ...yes, rect: placed( YES_RECT, x, y ), disabled } );
	drawButton( frame, { ...no, rect: placed( NO_RECT, x, y ), disabled } );
}

/*
================
tabSpans

Each tab's left edge in the row and its width. The tabs are 80 wide as long as
every name fits; otherwise each takes what its name needs. Names of one row
that are too long together are all cut by the same share.
================
*/
function tabSpans( frame: UiAuthoredFrame, tabs: readonly { readonly label: string; readonly lamp?: string; }[] ) {
	const needs = tabs.map( ( { label, lamp } ) =>
		frame.text.run( label ).width + (lamp ? LAMP_WIDTH : NARROW_TEXT_INSET) + NARROW_TEXT_INSET
	);
	if ( tabs.length * TAB_STEP <= TAB_ROW_WIDTH && needs.every( need => need <= TAB_SIZE[0] ) ) {
		return tabs.map( ( _, at ) => ({ left: at * TAB_STEP, width: TAB_SIZE[0] }) );
	}
	const room = TAB_ROW_WIDTH - tabs.length * TAB_GAP, needed = needs.reduce( ( sum, need ) => sum + need, 0 );
	const spare = Math.min( TAB_SPARE, Math.max( 0, room - needed ) / tabs.length ),
		share = Math.min( 1, room / needed );
	let left = 0;
	return needs.map( need => {
		const span = { left, width: need * share + spare };
		left += span.width + TAB_GAP;
		return span;
	} );
}

/*
================
drawTab

Span is the tab's place in the row. Lamp is the art stem of the classic pages' lamp.
================
*/
function drawTab(
	frame: UiAuthoredFrame,
	spec: {
		readonly px: number;
		readonly py: number;
		readonly span: { readonly left: number; readonly width: number; };
		readonly id: string;
		readonly label: string;
		readonly selected: boolean;
		readonly disabled: boolean;
		readonly lamp?: string;
	}
) {
	const { id, label, selected, disabled, lamp, span: { left: at, width } } = spec, face = selected ? "_on" : "_off";
	const r: UiRect = [ spec.px + TAB_LEFT + at, spec.py + TAB_TOP, width, TAB_SIZE[1] ];
	drawImage( frame, r, nativeImageState( TAB, face ) );
	if ( lamp ) drawImage( frame, [ r[0], r[1], LAMP_WIDTH, r[3] ], nativeImageState( lamp, face ) );
	const inset = width !== TAB_SIZE[0] ? NARROW_TEXT_INSET : TAB_TEXT_INSET;
	const left = lamp ? LAMP_WIDTH : inset, right = lamp ? 0 : inset;
	const text: UiRect = [ r[0] + left, r[1] + TAB_TEXT_TOP, width - left - right, r[3] - TAB_TEXT_TOP ];
	frame.quads.push( ...frame.text.quads( label, text, frame.full, WHITE ) );
	frame.controls.push( { id, label, rect: r, kind: "button", disabled, selected } );
}

/*
================
WindowTab

Label is a text key; lamp the art stem of a classic page's lamp.
================
*/
export interface WindowTab {
	readonly key: string;
	readonly id: string;
	readonly label: string;
	readonly lamp?: string;
}

/*
================
windowTabs

The later client's box names four pages; the classic window has two, with a
lamp each. The later pages (alchemy-pages.ts) follow either set.
================
*/
function windowTabs( box: boolean, pages: readonly WindowTab[] ): readonly WindowTab[] {
	const tabs: WindowTab[] = box ?
		ALCHEMY_BOX_TABS.map( ( { tab, label } ) => ({ key: tab, id: "alchemy-tab:" + tab, label }) ) :
		[
			{
				key: "compound",
				id: "alchemy-mode:compound",
				label: "UIIT_STT_ALCHEMYBOX_MATERIAL_PROCESSING",
				lamp: LAMP + "enchant.ddj"
			},
			{
				key: "reinforce",
				id: "alchemy-mode:reinforce",
				label: "UIIT_STT_ALCHEMYBOX_REINFORCE_ATTR",
				lamp: LAMP + "reinforcement.ddj"
			}
		];
	return [ ...tabs, ...pages ];
}

/*
================
drawTabs
================
*/
export function drawTabs(
	frame: UiAuthoredFrame,
	spec: {
		readonly px: number;
		readonly py: number;
		readonly box: boolean;
		readonly pages: readonly WindowTab[];
		readonly current: string;
		readonly disabled: boolean;
		readonly copy: ( key: string ) => string;
	}
) {
	const { px, py, current, disabled } = spec;
	const tabs = windowTabs( spec.box, spec.pages ).map( tab => ({ ...tab, label: spec.copy( tab.label ) }) );
	const spans = tabSpans( frame, tabs );
	tabs.forEach( ( { key, id, label, lamp }, at ) =>
		drawTab( frame, { px, py, span: spans[at]!, id, label, selected: key === current, disabled, lamp } )
	);
}
