/*
===========================================================================

alchemy-parts.ts - the drawn parts the Alchemy window's own pages share

Port-only, not native to v1.150: the later client's tile and frame, its
button, a question with two answers, and the row of tabs. The dismantle alert
(#3915) and the Socket page (#3911) ask with the same question.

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
// authored step share the row's width.
const TAB_LEFT = 18;
const TAB_TOP = 49;
const TAB_STEP = 86;
const TAB_GAP = 2;
const TAB_SIZE = [ 80, 24 ] as const;
const TAB_ROW_WIDTH = 344;
const TAB_TEXT_TOP = 5;
const TAB_TEXT_INSET = 4;
const NARROW_TEXT_INSET = 1;
const LAMP_WIDTH = 20;
const LAMP = INTERFACE + "alchemy/alcm_lamp_";
const SOCKET = "socket";
export const SOCKET_TAB_ID = "alchemy-tab:" + SOCKET;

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
drawTab

Tab at of count in the row. Lamp is the art stem of the classic pages' lamp.
================
*/
function drawTab(
	frame: UiAuthoredFrame,
	spec: {
		readonly px: number;
		readonly py: number;
		readonly at: number;
		readonly count: number;
		readonly id: string;
		readonly label: string;
		readonly selected: boolean;
		readonly disabled: boolean;
		readonly lamp?: string;
	}
) {
	const { id, label, selected, disabled, lamp } = spec, face = selected ? "_on" : "_off";
	const step = Math.min( TAB_STEP, TAB_ROW_WIDTH / spec.count ), width = Math.min( TAB_SIZE[0], step - TAB_GAP );
	const r: UiRect = [ spec.px + TAB_LEFT + spec.at * step, spec.py + TAB_TOP, width, TAB_SIZE[1] ];
	drawImage( frame, r, nativeImageState( TAB, face ) );
	if ( lamp ) drawImage( frame, [ r[0], r[1], LAMP_WIDTH, r[3] ], nativeImageState( lamp, face ) );
	const inset = width < TAB_SIZE[0] ? NARROW_TEXT_INSET : TAB_TEXT_INSET;
	const left = lamp ? LAMP_WIDTH : inset, right = lamp ? 0 : inset;
	const text: UiRect = [ r[0] + left, r[1] + TAB_TEXT_TOP, width - left - right, r[3] - TAB_TEXT_TOP ];
	frame.quads.push( ...frame.text.quads( label, text, frame.full, WHITE ) );
	frame.controls.push( { id, label, rect: r, kind: "button", disabled, selected } );
}

/*
================
windowTabs

The later client's box names four pages; the classic window has two, with a
lamp each. The Socket page follows either set.
================
*/
function windowTabs( box: boolean, sockets: boolean ) {
	const tabs: { key: string; id: string; label: string; lamp?: string; }[] = box ?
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
	if ( sockets ) tabs.push( { key: SOCKET, id: SOCKET_TAB_ID, label: "UIIT_CTL_SOCKET_TAP_TITLE" } );
	return tabs;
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
		readonly sockets: boolean;
		readonly current: string;
		readonly disabled: boolean;
		readonly copy: ( key: string ) => string;
	}
) {
	const { px, py, current, disabled } = spec, tabs = windowTabs( spec.box, spec.sockets );
	tabs.forEach( ( { key, id, label, lamp }, at ) =>
		drawTab( frame, {
			px,
			py,
			at,
			count: tabs.length,
			id,
			label: spec.copy( label ),
			selected: key === current,
			disabled,
			lamp
		} )
	);
}
