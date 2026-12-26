/*
===========================================================================

block-list-window.ts - draws the Block List window

CIFWhisperBlocking and CIFChattingBlocking (resinfo ifwhisperblocking.txt,
ifchattingblocking.txt and their slot pages) behind two tabs in one window.
block-list-hud.ts owns the state and takes the clicks; ui.ts draws the
question the window asks before it adds or removes a name.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import {
	type AuthoredControl,
	type AuthoredLayout,
	authoredPaintOrder,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { buttonAccess, buttonTextColor } from "@/engine/foundation/ui/button-state";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { AuthoredFormPaint, UiAuthoredFrame, WindowButtonPaint } from "../frame/frame-contract";
import { BLOCK_LIST_ROWS, BLOCK_LIST_TRACK, type createBlockListHud } from "./block-list-hud";
import { COMMUNITY_COUNT_IDS, communityCount, WHISPER_BLOCK_LIMIT } from "./community-count";

const PANEL = "Blocking";
const OWNER = "primary";
const WIDTH = 477;
const HEIGHT = 400;
const CLOSE_AT = [ 451, 10 ] as const;
const COMMUNITY_BUTTON = { x: 16, y: 35, width: 110 } as const;

const GUILD_ART = "Media/interface/guild/";
const TAB_ON = nativeImage( GUILD_ART + "gil_subj_tab_on.ddj" );
const TAB_OFF = nativeImage( GUILD_ART + "gil_subj_tab_off.ddj" );
const TABS: UiRect = [ 25, 68, 76, 28 ];
const TAB_CAPTION_TOP = 8;
const TAB_CAPTION_HEIGHT = 20;
const TAB_KEYS = [ "UIIT_STT_GET_WHISPER", "UIIT_CTL_WARENETWORK_DETAIL_TOTAL" ] as const;

// The shown page's place in the window.
const PAGE_LEFT = 19;
const PAGE_TOP = 92;
const ROW_PLAIN = nativeImage( GUILD_ART + "gil_bar02_deselect.ddj" );
const ROW_SELECTED = nativeImage( GUILD_ART + "gil_bar02_select.ddj" );
// On the page: the list, one of its rows, the scrollbar and the refusal.
const LIST: UiRect = [ 11, 34, 328, 233 ];
const ROW_WIDTH = 312;
const ROW_HEIGHT = 24;
const ROW_PITCH = 23;
const SCROLL: UiRect = [ 323, 50, 16, BLOCK_LIST_TRACK ];
const REFUSAL: UiRect = [ 346, 108, 88, 125 ];
const GOLD: UiQuad["color"] = [ .94, .85, .63, 1 ];

/*
================
BlockListPaint
================
*/
export type BlockListPaint = AuthoredFormPaint & Pick<WindowButtonPaint, "button" | "windowBox">;

/*
================
BlockListPage

The shown list's page: its corner, its layouts, the prefix of its control
names, and the help it gives.
================
*/
interface BlockListPage {
	readonly ox: number;
	readonly oy: number;
	readonly layout: AuthoredLayout;
	readonly slot: AuthoredLayout;
	readonly prefix: string;
	readonly helpKey: string;
	readonly limit: number | undefined;
}

type BlockListHud = ReturnType<typeof createBlockListHud>;

/*
================
blockListPage
================
*/
function blockListPage( frame: UiAuthoredFrame, whispers: boolean, [px, py]: UiRect ): BlockListPage {
	const windows = frame.hud!.windows, at = { ox: px + PAGE_LEFT, oy: py + PAGE_TOP };
	if ( whispers ) {
		return {
			...at,
			layout: windows.ifwhisperblocking!,
			slot: windows.ifwhisperblockingslot!,
			prefix: "GDR_WHISPER_",
			helpKey: "UIIT_STT_CHATING_SHUT_SAVE_SERVER_HELP",
			limit: WHISPER_BLOCK_LIMIT
		};
	}
	return {
		...at,
		layout: windows.ifchattingblocking!,
		slot: windows.ifchattingblockingslot!,
		prefix: "GDR_CHATTING_",
		helpKey: "UIIT_STT_CHATING_SHUT_SAVE_PC_HELP",
		limit: undefined
	};
}

/*
================
drawTabs
================
*/
function drawTabs(
	frame: UiAuthoredFrame,
	draw: BlockListPaint,
	{ px, py, current }: { px: number; py: number; current: number; }
) {
	for ( const [index, key] of TAB_KEYS.entries() ) {
		const r: UiRect = [ px + TABS[0] + index * TABS[2], py + TABS[1], TABS[2], TABS[3] ];
		const label = frame.copy( key ), at: UiRect = [ r[0], r[1] + TAB_CAPTION_TOP, r[2], TAB_CAPTION_HEIGHT ];
		draw.image( frame, { r, path: current === index ? TAB_ON : TAB_OFF } );
		frame.quads.push( ...frame.text.quads( label, at, frame.full, GOLD, { hAlign: 1, vAlign: 0 } ) );
		frame.controls.push( { id: "blocking-tab:" + index, label, rect: r, kind: "button" } );
	}
}

/*
================
drawPageArt

The page without its two action buttons. Both pages replace the layout's
com_bar01_ on their ten rows (61B5D4, 61E214).
================
*/
function drawPageArt( frame: UiAuthoredFrame, draw: BlockListPaint, { ox, oy, layout }: BlockListPage ) {
	for ( const node of authoredPaintOrder( layout ) ) {
		if ( COMMUNITY_COUNT_IDS.includes( node.id ) || /BTN_[12]$/.test( node.name ) ) continue;
		if ( node.type === "CIFWnd" ) draw.image( frame, { r: authoredRect( node, ox, oy ), path: ROW_PLAIN } );
		else if ( node.type === "CIFButton" ) drawHeader( frame, draw, { node, ox, oy } );
		else draw.authoredChrome( frame, { node, ox, oy } );
	}
}

/*
================
drawHeader

A column's header: a button in the layout that nothing answers.
================
*/
function drawHeader(
	frame: UiAuthoredFrame,
	draw: BlockListPaint,
	spec: { node: AuthoredControl; ox: number; oy: number; }
) {
	draw.authoredImage( frame, spec );
	if ( spec.node.text ) draw.authoredText( frame, { ...spec, value: frame.copy( spec.node.text ) } );
}

/*
================
drawActions
================
*/
function drawActions( frame: UiAuthoredFrame, draw: BlockListPaint, hud: BlockListHud, page: BlockListPage ) {
	const held = hud.pending(),
		actions = [
			{ suffix: "BTN_1", id: "blocking-add", disabled: held },
			{ suffix: "BTN_2", id: "blocking-remove", disabled: held || !hud.state().selected }
		];
	for ( const { suffix, id, disabled } of actions ) {
		const button = page.layout[page.prefix + "BLOCKING_" + suffix]!, caption = frame.copy( button.text );
		const node = { ...button, color: buttonTextColor( button.color, buttonAccess( false, disabled ) ) };
		draw.authoredLabeledButton( frame, { node, ox: page.ox, oy: page.oy, id, caption, disabled } );
	}
}

/*
================
drawRows

The listed names over the page's rows, and their scrollbar.
================
*/
function drawRows(
	frame: UiAuthoredFrame,
	draw: BlockListPaint,
	hud: BlockListHud,
	{ page: { ox, oy, slot, prefix }, first }: { page: BlockListPage; first: number; }
) {
	const names = hud.names(), { selected, offset } = hud.state(), left = ox + LIST[0], top = oy + LIST[1];
	const list: UiRect = [ left, top, LIST[2], LIST[3] ];
	frame.controls.push( { id: "blocking-list", label: "Block list", rect: list, kind: "button" } );
	// Asked for before a name is picked, so its row never waits for the art.
	frame.paths.push( ROW_SELECTED );
	for ( const [i, name] of names.slice( first, first + BLOCK_LIST_ROWS ).entries() ) {
		const y = top + i * ROW_PITCH, r: UiRect = [ left, y, ROW_WIDTH, ROW_HEIGHT ];
		draw.image( frame, { r, path: name === selected ? ROW_SELECTED : ROW_PLAIN } );
		draw.authoredImage( frame, { node: slot[prefix + "BLOCKING_SLOT_CONTACT"]!, ox: left, oy: y } );
		draw.authoredText( frame, { node: slot[prefix + "BLOCKING_SLOT_NAME"]!, ox: left, oy: y, value: name } );
		frame.controls.push( { id: "blocking-row:" + (first + i), label: name, rect: r, kind: "button" } );
	}
	const bar = chatScrollbar(
		"blocking",
		[ ox + SCROLL[0], oy + SCROLL[1], SCROLL[2], SCROLL[3] ],
		Math.max( BLOCK_LIST_ROWS, names.length ),
		BLOCK_LIST_ROWS,
		Math.max( 0, names.length - BLOCK_LIST_ROWS ) - offset,
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...bar.paths );
	frame.quads.push( ...bar.quads );
	frame.controls.push( ...bar.controls );
}

/*
================
drawBlockListWindow

refusal is the server's answer to the last name, shown beside the whisper
list. The help mark uses the HUD's helper bubble.
================
*/
export function drawBlockListWindow(
	frame: UiAuthoredFrame,
	draw: BlockListPaint,
	{ hud, refusal }: { hud: BlockListHud; refusal: string | null | undefined; }
) {
	const initial: UiRect = [
		Math.max( 0, Math.floor( (frame.w - WIDTH) / 2 ) ),
		Math.max( 0, Math.floor( (frame.h - HEIGHT) / 2 ) ),
		WIDTH,
		HEIGHT
	];
	const mark = draw.beginWindow( frame ), origin = draw.windowOrigin( frame, { name: PANEL, initial } );
	const [px, py] = origin, title = frame.copy( "UIIT_STT_BLOCKMAN_LIST" );
	draw.windowBox( frame, { title, x: px, y: py, width: WIDTH, height: HEIGHT } );
	draw.closeButton( frame, px + CLOSE_AT[0], py + CLOSE_AT[1], panelCloseId( PANEL ) );
	const { x, y, width } = COMMUNITY_BUTTON;
	draw.button( frame, { id: "open-window:Guild", value: "Community", x: px + x, y: py + y, width } );

	const { tab } = hud.state(), whispers = tab === 0, page = blockListPage( frame, whispers, origin );
	const { ox, oy, layout } = page, first = hud.page( BLOCK_LIST_ROWS );
	drawTabs( frame, draw, { px, py, current: tab } );
	drawPageArt( frame, draw, page );
	communityCount( frame, layout, ox, oy, hud.names().length, page.limit );
	drawActions( frame, draw, hud, page );
	if ( whispers && refusal ) {
		const at: UiRect = [ ox + REFUSAL[0], oy + REFUSAL[1], REFUSAL[2], REFUSAL[3] ];
		frame.quads.push( ...frame.text.quads( refusal, at, frame.full, GOLD ) );
	}
	drawRows( frame, draw, hud, { page, first } );
	frame.controls.push( {
		id: "blocking-help",
		label: frame.copy( page.helpKey ),
		rect: authoredRect( layout[page.prefix + "BLOCK_LIST_BTN_SHAPE_END"]!, ox, oy ),
		kind: "button"
	} );
	draw.endWindow( frame, mark, OWNER );
}
