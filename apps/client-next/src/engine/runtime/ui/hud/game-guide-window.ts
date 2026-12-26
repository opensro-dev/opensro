/*
===========================================================================

game-guide-window.ts - draws the Game Guide window

The paper with the chosen article, its scrollbar, and the index that opens
to the left of it: the general topics, the server's guide events and the
quests of the player's level. game-guide-hud.ts owns the choices and the
scroll places.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { frameRing, nativeFrameParts } from "@/engine/foundation/ui/frame-ring";
import type { GuideArticle } from "@/engine/foundation/ui/guide-catalog";
import { type GuideToken, guideTokens } from "@/engine/foundation/ui/guide-content";
import { withJobWarGuide } from "@/engine/foundation/ui/job-war-guide";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { AuthoredFormPaint, UiAuthoredFrame, UiFrame } from "../frame/frame-contract";
import type { createGuideResources, GuideData } from "../guide/resources";
import {
	type createGameGuideHud,
	GUIDE_HEIGHT,
	GUIDE_INDEX_LEFT,
	GUIDE_INDEX_ROWS,
	GUIDE_INDEX_TOP,
	GUIDE_INDEX_TRACK,
	type GuideTab,
	GUIDE_WIDTH
} from "./game-guide-hud";
import type { createWindowPlacement } from "./window-placement";

const PANEL = "Game Guide";
const OWNER = "primary";
const TITLE_DRAG: UiRect = [ 10, 5, 380, 25 ];
const CLOSE_AT = [ 399, 10 ] as const;
const PAPER = [
	"GDR_GUIDE_FRAME_1",
	"GDR_GUIDE_TILE_1",
	"GDR_GUIDE_TILE_2",
	"GDR_GUIDE_PAPER",
	"GDR_GUIDE_DATA_SCL_BG"
] as const;

// The strip and the handle that open the index, from the window's left edge.
const STRIP_CLOSED = -19;
const STRIP_OPEN = -221;
const STRIP_TOP = 45;
const HANDLE_AT = [ 4, 138 ] as const;

const INDEX_WIDTH = 213;
const INDEX_HEIGHT = 390;
const INDEX_FRAME = "Media/interface/messagebox/msgbox_window_";
const TABS = [
	{ tab: "general", text: "UIIT_STT_GAMEGUIDE" },
	{ tab: "events", text: "UIIT_STT_EVENTGUIDE" },
	{ tab: "quests", text: "UIIT_STT_QUESTGUIDE1" }
] as const;
const TAB: UiRect = [ 14, 12, 60, 24 ];
const TAB_PITCH = 62;
const INDEX_BAR: UiRect = [ 179, 61, 16, GUIDE_INDEX_TRACK ];

// One row of the index: a group with its open or closed mark, or an article
// with the lamp of the chosen one.
const ROW: UiRect = [ 17, 45, 164, 28 ];
const ROW_PITCH = 30;
const ROW_TEXT_TOP = 8;
const ROW_TEXT_HEIGHT = 12;
const GROUP_TEXT = { left: 28, width: 131 } as const;
const EVENT_TEXT = { left: 18, width: 132 } as const;
const ARTICLE_TEXT = { left: 43, width: 107 } as const;
const EVENT_LAMP_LEFT = 8;
const ARTICLE_LAMP_LEFT = 33;
const LAMP: UiRect = [ 0, 7, 8, 16 ];
const GROUP_MARK: UiRect = [ 4, 4, 24, 24 ];
const QUEST_TITLE_WIDTH = 90;
const ELLIPSIS = "...";

const START_TEXTS = [ 1, 2 ] as const;
// A quest's page starts under its name.
const QUEST_PAGE: UiRect = [ 53, 116, 290, 273 ];
const SCROLL_ART = "Media/interface/guide/gd_scroll_";
const SCROLL_ENDS = 48;
const ARROW = 16;

const EUROPE = 1;
const CENTERED = 1;
const BOLD = 2;

/*
================
GameGuidePaint
================
*/
export interface GameGuidePaint extends AuthoredFormPaint {
	frameCaption( frame: UiFrame, caption: string, r: UiRect ): void;
}

/*
================
GameGuideView

level is the character's, undefined before the server told it.
================
*/
export interface GameGuideView {
	readonly hud: ReturnType<typeof createGameGuideHud>;
	readonly guide: ReturnType<typeof createGuideResources>;
	readonly game: GameplayState | null;
	readonly level: number | undefined;
	readonly placement: ReturnType<typeof createWindowPlacement>;
}

type GuideState = ReturnType<ReturnType<typeof createGameGuideHud>["state"]>;

/*
================
IndexRow
================
*/
interface IndexRow {
	readonly id: number;
	readonly title: string;
	readonly depth: 0 | 1;
	readonly color?: UiQuad["color"];
}

/*
================
GuidePage

The window at its corner on the screen. articles are the open tab's, but
for the events, which are the guide's own.
================
*/
interface GuidePage {
	readonly x: number;
	readonly y: number;
	readonly data: GuideData;
	readonly state: GuideState;
	readonly articles: readonly GuideArticle[];
}

/*
================
within
================
*/
function within( x: number, y: number, r: UiRect ): UiRect {
	return [ x + r[0], y + r[1], r[2], r[3] ];
}

/*
================
tabArticles
================
*/
function tabArticles( { guide, game, level }: GameGuideView, data: GuideData, tab: GuideTab ): readonly GuideArticle[] {
	if ( tab === "general" ) {
		return withJobWarGuide( data.general, data.jobWar, {
			jobWar: game?.jobWarGuide === true,
			topics: game?.shardHelp,
			honor: game?.activityHonor === true
		} );
	}
	if ( tab === "events" || level === undefined ) return [];
	return guide.quests( level, (game?.quests ?? []).map( q => q.refId ), game?.completedQuests ?? [] );
}

/*
================
indexRows

The events the player has had, or the groups with the articles of the open
ones.
================
*/
function indexRows( { data, state, articles }: GuidePage, seen: number ): readonly IndexRow[] {
	if ( state.tab !== "events" ) return articles.filter( a => a.depth === 0 || state.groups.has( a.parent ) );
	return data.articles.filter( a => !!(seen & (1 << (a.id - 1))) ).map( a => ({
		id: a.id,
		title: a.title,
		depth: 1
	}) );
}

/*
================
drawImage
================
*/
function drawImage( frame: UiAuthoredFrame, draw: GameGuidePaint, r: UiRect, path: string ) {
	draw.image( frame, { r, path } );
}

/*
================
drawFrame
================
*/
function drawFrame( frame: UiAuthoredFrame, r: UiRect, prefix: string ) {
	const parts = nativeFrameParts( prefix );
	frame.paths.push( ...parts );
	frame.quads.push( ...frameRing( r, parts, parts.map( frame.resources.size ), frame.full ) );
	frame.blocks.push( r );
}

/*
================
drawHandle

The strip beside the paper with the button that opens the index.
================
*/
function drawHandle( frame: UiAuthoredFrame, draw: GameGuidePaint, { x, y, data, state }: GuidePage ) {
	const { side, expanded, collapsed } = data.artwork, handle = state.indexOpen ? expanded : collapsed;
	const left = x + (state.indexOpen ? STRIP_OPEN : STRIP_CLOSED), top = y + STRIP_TOP;
	const strip = frame.resources.size( side ), size = frame.resources.size( handle );
	frame.paths.push( side, handle );
	if ( strip ) drawImage( frame, draw, [ left, top, ...strip ], side );
	if ( !size ) return;
	const r: UiRect = [ left + HANDLE_AT[0], top + HANDLE_AT[1], ...size ];
	drawImage( frame, draw, r, handle );
	frame.controls.push( {
		id: "guide-sidebar",
		label: state.indexOpen ? "Collapse guide index" : "Expand guide index",
		kind: "button",
		rect: r
	} );
	frame.blocks.push( r );
}

/*
================
drawTabs
================
*/
function drawTabs(
	frame: UiAuthoredFrame,
	draw: GameGuidePaint,
	{ data, state }: GuidePage,
	[left, top]: readonly [number, number]
) {
	const { tabOn, tabOff } = data.artwork;
	frame.paths.push( tabOn, tabOff );
	for ( const [i, { tab, text }] of TABS.entries() ) {
		const selected = state.tab === tab, r = within( left + i * TAB_PITCH, top, TAB ), label = data.strings[text]!;
		drawImage( frame, draw, r, selected ? tabOn : tabOff );
		frame.quads.push(
			...frame.text.quads( label, r, frame.full, frame.white, { hAlign: CENTERED, vAlign: CENTERED } )
		);
		frame.controls.push( { id: "guide-tab:" + tab, label, kind: "button", rect: r, selected } );
	}
}

/*
================
rowTitle

A quest's name is cut to the row's width.
================
*/
function rowTitle( frame: UiAuthoredFrame, { title, depth }: IndexRow, tab: GuideTab ): string {
	const wide = ( value: string ) => frame.text.run( value ).width > QUEST_TITLE_WIDTH;
	if ( tab !== "quests" || depth === 0 || !wide( title ) ) return title;
	let cut = title;
	while ( cut && wide( cut ) ) cut = cut.slice( 0, -1 );
	return cut + ELLIPSIS;
}

/*
================
drawRow
================
*/
function drawRow( frame: UiAuthoredFrame, draw: GameGuidePaint, { data, state }: GuidePage, row: IndexRow, r: UiRect ) {
	const { artwork } = data, group = row.depth === 0, events = state.tab === "events";
	const selected = state.article === row.id;
	const { left, width } = group ? GROUP_TEXT : events ? EVENT_TEXT : ARTICLE_TEXT;
	drawImage( frame, draw, r, group ? artwork.group : events ? artwork.event : artwork.article );
	frame.quads.push(
		...frame.text.quads(
			rowTitle( frame, row, state.tab ),
			[ r[0] + left, r[1] + ROW_TEXT_TOP, width, ROW_TEXT_HEIGHT ],
			r,
			row.color ?? frame.white,
			{ hAlign: group ? CENTERED : 0 }
		)
	);
	if ( group ) {
		const mark = state.groups.has( row.id ) ? artwork.groupOpen : artwork.groupClosed;
		drawImage( frame, draw, within( r[0], r[1], GROUP_MARK ), mark );
	} else if ( selected ) {
		const lamp = within( r[0] + (events ? EVENT_LAMP_LEFT : ARTICLE_LAMP_LEFT), r[1], LAMP );
		drawImage( frame, draw, lamp, artwork.selected );
	}
	frame.controls.push( {
		id: (group ? "guide-group:" : "guide-article:") + row.id,
		label: row.title,
		kind: "button",
		rect: r,
		selected
	} );
}

/*
================
drawIndex
================
*/
function drawIndex( frame: UiAuthoredFrame, draw: GameGuidePaint, at: GuidePage, view: GameGuideView ) {
	const left = at.x + GUIDE_INDEX_LEFT, top = at.y + GUIDE_INDEX_TOP;
	drawFrame( frame, [ left, top, INDEX_WIDTH, INDEX_HEIGHT ], INDEX_FRAME );
	for ( const node of Object.values( at.data.menu ) ) draw.authoredChrome( frame, { node, ox: left, oy: top } );
	drawTabs( frame, draw, at, [ left, top ] );
	const rows = indexRows( at, view.game?.guide?.seenMask ?? 0 ), scroll = view.hud.fitIndex( rows.length );
	const first = Math.round( scroll );
	for ( const [i, row] of rows.slice( first, first + GUIDE_INDEX_ROWS ).entries() ) {
		drawRow( frame, draw, at, row, within( left, top + i * ROW_PITCH, ROW ) );
	}
	const bar = chatScrollbar(
		"guide-index",
		within( left, top, INDEX_BAR ),
		rows.length,
		GUIDE_INDEX_ROWS,
		Math.max( 0, rows.length - GUIDE_INDEX_ROWS ) - scroll,
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.quads.push( ...bar.quads );
	frame.paths.push( ...bar.paths );
	frame.controls.push(
		...bar.controls.map( c => ({ ...c, label: c.draggable ? "Scroll guide index" : c.label }) )
	);
}

/*
================
drawStart

The page before an article is chosen.
================
*/
function drawStart( frame: UiAuthoredFrame, draw: GameGuidePaint, { x, y, data: { layout, strings } }: GuidePage ) {
	draw.authoredImage( frame, { node: layout.GDR_GUIDE_STARTPGDECO!, ox: x, oy: y } );
	for ( const n of START_TEXTS ) {
		const node = layout["GDR_GUIDE_STARTPGDECO_TEXT_" + n]!, r = authoredRect( node, x, y );
		const tokens = guideTokens( strings["UIIT_STT_GAMEGUIDE_START_" + n] ?? "" );
		frame.quads.push( ...frame.text.guide( tokens, r, r, node.color, frame.resources.size ).quads );
	}
}

/*
================
pageTokens

The chosen article's words. Some events have a page of their own for the
European race.
================
*/
function pageTokens( { data, state, articles }: GuidePage, country: number | undefined ): readonly GuideToken[] {
	if ( state.tab !== "events" ) return articles.find( a => a.id === state.article )?.tokens ?? [];
	const event = data.articles.find( a => a.id === state.article );
	return (country === EUROPE ? event?.european : event?.tokens) ?? [];
}

/*
================
drawArrow
================
*/
function drawArrow(
	frame: UiAuthoredFrame,
	draw: GameGuidePaint,
	{ end, x, y, disabled }: { end: "up" | "down"; x: number; y: number; disabled: boolean; }
) {
	const path = nativeImage( SCROLL_ART + end + ".ddj" );
	const [width, height] = frame.resources.size( path ) ?? [ ARROW, ARROW ];
	const r: UiRect = [ x, y, width, height ];
	drawImage( frame, draw, r, path );
	frame.controls.push( { id: "guide-" + end, label: "Scroll guide " + end, kind: "button", rect: r, disabled } );
	frame.blocks.push( r );
}

/*
================
drawArticle

The words on the paper and their scrollbar.
================
*/
function drawArticle( frame: UiAuthoredFrame, draw: GameGuidePaint, at: GuidePage, view: GameGuideView ) {
	const { x, y, state, data: { layout } } = at, { text, resources } = frame;
	const node = layout.GDR_GUIDE_DATA_PML!, tokens = pageTokens( at, view.game?.guide?.country );
	const page = state.tab === "quests" ? within( x, y, QUEST_PAGE ) : authoredRect( node, x, y );
	const { height } = text.guide( tokens, page, page, node.color, resources.size );
	const overflow = Math.max( 0, height - page[3] );
	const track = authoredRect( layout.GDR_GUIDE_DATA_SCL!, x, y ), travel = node.rect[3] - SCROLL_ENDS;
	const thumbPath = nativeImage( SCROLL_ART + "button.ddj" ), thumb = resources.size( thumbPath );
	const thumbTravel = thumb ? Math.max( 0, travel - thumb[1] ) : 0;
	const scroll = view.hud.fitPage( overflow, thumbTravel );
	const shown: UiRect = [ page[0], page[1] - scroll, page[2], page[3] ];
	const content = text.guide( tokens, shown, page, node.color, resources.size );
	frame.paths.push( ...content.paths, thumbPath );
	frame.quads.push( ...content.quads );
	drawArrow( frame, draw, { end: "up", x: track[0], y: track[1], disabled: scroll === 0 } );
	const bottom = track[1] + travel + ARROW;
	drawArrow( frame, draw, { end: "down", x: track[0], y: bottom, disabled: scroll >= overflow } );
	if ( !overflow || !thumb ) return;
	const r: UiRect = [ track[0], track[1] + ARROW + Math.floor( thumbTravel * scroll / overflow ), ...thumb ];
	drawImage( frame, draw, r, thumbPath );
	frame.controls.push( { id: "guide-thumb", label: "Scroll guide", kind: "button", draggable: true, rect: r } );
}

/*
================
drawQuestName
================
*/
function drawQuestName( frame: UiAuthoredFrame, { x, y, data, state, articles }: GuidePage ) {
	const quest = state.tab === "quests" ? articles.find( a => a.id === state.article ) : undefined;
	if ( quest?.depth !== 1 ) return;
	const node = data.layout.GDR_GUIDE_QUEST_NAME_STA!;
	frame.quads.push(
		...frame.text.quads( quest.title, authoredRect( node, x, y ), frame.full, node.color, { fontStyle: BOLD } )
	);
}

/*
================
drawGameGuideWindow
================
*/
export function drawGameGuideWindow( frame: UiAuthoredFrame, draw: GameGuidePaint, view: GameGuideView ) {
	const data = view.guide.data();
	if ( !data ) return;
	const admission = draw.beginWindow( frame ), state = view.hud.state();
	const [x, y] = view.hud.place(
		[ frame.w, frame.h ],
		() => view.placement.takeRemembered( "gameGuide", frame.w, frame.h, [ GUIDE_WIDTH, GUIDE_HEIGHT ] )
	);
	const at: GuidePage = { x, y, data, state, articles: tabArticles( view, data, state.tab ) };
	const window: UiRect = [ x, y, GUIDE_WIDTH, GUIDE_HEIGHT ];
	frame.controls.push( {
		id: "guide-drag",
		label: "Move Game Guide",
		kind: "button",
		draggable: true,
		rect: within( x, y, TITLE_DRAG )
	} );
	drawFrame( frame, window, frame.chrome.frame );
	const title = state.tab === "quests" ? data.strings.UIIT_STT_QUESTGUIDE2! : data.caption;
	draw.frameCaption( frame, title, window );
	draw.closeButton( frame, x + CLOSE_AT[0], y + CLOSE_AT[1], panelCloseId( PANEL ) );
	for ( const name of PAPER ) draw.authoredChrome( frame, { node: data.layout[name]!, ox: x, oy: y } );
	drawHandle( frame, draw, at );
	if ( state.indexOpen ) drawIndex( frame, draw, at, view );
	if ( state.article === 0 ) drawStart( frame, draw, at );
	drawQuestName( frame, at );
	drawArticle( frame, draw, at, view );
	draw.endWindow( frame, admission, OWNER );
}
