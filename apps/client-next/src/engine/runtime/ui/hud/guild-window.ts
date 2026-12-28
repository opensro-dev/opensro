/*
===========================================================================

guild-window.ts - the community window: guild, relations, war, friends, mail

CIFCommunity (GDR_COMMUNITY): the window, its tab bar and the ring around
the pages, and which page a tab opens. The pages draw themselves; their
owners keep what is selected and how far each list is scrolled. The compact
page (community-compact-page.ts) and the v1.696 windows are other layouts of
the same tabs.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { WAR_UNLIMITED, warScoreLimits } from "@/engine/foundation/gameplay/guild-war";
import { guildSelf, type SocialState } from "@/engine/foundation/gameplay/social-roster";
import type { AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { panelBody, panelCloseId } from "@/engine/foundation/ui/panels";
import type { AuthoredControlPaint, HudData, UiAuthoredFrame } from "../frame/frame-contract";
import type { CompactPagePaint, CompactWarView } from "./community-compact-page";
import { drawFriendPage, type FriendPagePaint, type FriendPageView } from "./community-friend-page";
import { drawUnionPage, type UnionPageView } from "./community-union-page";
import { drawWarPage } from "./community-war-page";
import { drawGuildInfoPage, type GuildInfoPaint, type GuildInfoView } from "./guild-info-page";
import type { LetterHudPaint } from "./letter-windows";

const WINDOW_NAME = "Guild";
const WINDOW_WIDTH = 477;
const WINDOW_HEIGHT = 393;
// Where the pages stand in the window, and the union and war pages in theirs.
const PAGE_X = 13;
const PAGE_Y = 61;
const SUBPAGE_X = 6;
const SUBPAGE_Y = 29;

const TAB_KEYS = [
	"UIIT_STT_GUILD_INFO",
	"UIIT_CTL_GUILD_RESPECT",
	"UIIT_CTL_WARSIT_WARSITUATION",
	"UIIT_CTL_FRIEND",
	"UIIT_STT_BLOCKMAN_BLOCK",
	"UIIT_STT_LETTER"
] as const;
export const GUILD_RELATIONS_TAB = 1;
export const GUILD_WAR_TAB = 2;
export const GUILD_FRIENDS_TAB = 3;
export const GUILD_LETTERS_TAB = 5;
// Port-only, later-native (v1.696): the later window's list of guild points.
export const GUILD_POINTS_TAB = 7;
const TAB_X = 15;
const TAB_Y = 39;
const TAB_PITCH = 75;
const TAB_WIDTH = 72;
const TAB_HEIGHT = 24;
// 5DFCF0: the captions start five pixels down.
const TAB_STYLE: { readonly family: string; readonly client: UiRect; } = {
	family: "com_long_tab",
	client: [ 6, 5, 6, 0 ]
};

// The relations page's two buttons (ifguildrelations.txt), drawn here with
// the picture of the one that is open.
const RELATION_KEYS = [ "UIIT_STT_GUILD_RESPECT_ALLY", "UIIT_STT_GUILD_RESPECT_WAR" ] as const;
const RELATION_IDS = [ 9, 10 ] as const;
const UNION_RELATION = 0;
const RELATION_ON = nativeImage( "Media/interface/guild/gil_subj_tab_on.ddj" );
const RELATION_OFF = nativeImage( "Media/interface/guild/gil_subj_tab_off.ddj" );
const RELATION_X = 12;
const RELATION_Y = 5;
const RELATION_WIDTH = 76;
const RELATION_HEIGHT = 28;
const RELATION_TEXT_Y = 8;
const RELATION_TEXT_HEIGHT = 14;

export type GuildWindowPaint =
	& Pick<AuthoredControlPaint, "beginWindow" | "windowOrigin" | "nativeFrame">
	& Pick<CompactPagePaint, "nativeTab">
	& GuildInfoPaint
	& FriendPagePaint
	& { endWindow( frame: UiAuthoredFrame, mark: ReturnType<AuthoredControlPaint["beginWindow"]> ): void; };

/*
================
GuildLetterView

The letter page, lent by its owner.
================
*/
export interface GuildLetterView {
	page(
		frame: UiAuthoredFrame,
		paint: LetterHudPaint,
		hudData: HudData,
		page: AuthoredLayout,
		slot: AuthoredLayout,
		x: number,
		y: number
	): void;
}

/*
================
GuildWindowView

The open tab, the layouts, the social state, and what each tab's owner
keeps: the friend list's choice and scroll, the member list, the notice and
rights panels, the union's order, the wars and the letters.
================
*/
export interface GuildWindowView {
	readonly tab: number;
	readonly hudData: HudData;
	readonly social: SocialState | undefined;
	readonly socialMember: number;
	readonly friends: Pick<FriendPageView, "rows" | "selected" | "offset">;
	readonly info: Pick<
		GuildInfoView,
		| "list"
		| "noticeOpen"
		| "noticePanel"
		| "grantOpen"
		| "grantRows"
		| "grantRowCount"
		| "grantRights"
	>;
	readonly unionOrder: ( rows: UnionPageView["rows"] ) => UnionPageView["rows"];
	readonly war: CompactWarView;
	readonly letters: GuildLetterView;
	readonly letterPaint: LetterHudPaint;
	readonly copy: ( key: string ) => string;
}

/*
================
GuildWindowResult

The friend choice and the two scroll offsets, clamped to their rows.
================
*/
export interface GuildWindowResult {
	readonly memberOffset: number;
	readonly friendSelected: number;
	readonly friendOffset: number;
}

// The window being drawn and where its page stands.
interface GuildPage {
	readonly frame: UiAuthoredFrame;
	readonly draw: GuildWindowPaint;
	readonly view: GuildWindowView;
	readonly x: number;
	readonly y: number;
}

/*
================
drawTabs
================
*/
function drawTabs( frame: UiAuthoredFrame, draw: GuildWindowPaint, view: GuildWindowView, x: number, y: number ) {
	for ( const [i, key] of TAB_KEYS.entries() ) {
		draw.nativeTab( frame, {
			id: "guild-tab:" + i,
			caption: view.copy( key ),
			r: [ x + TAB_X + i * TAB_PITCH, y + TAB_Y, TAB_WIDTH, TAB_HEIGHT ],
			selected: view.tab === i,
			style: TAB_STYLE
		} );
	}
}

/*
================
drawWars

600120's list of hostile guilds, or the score page. Both show the war
state's one choice.
================
*/
function drawWars( { frame, draw, view, x, y }: GuildPage, scores: boolean ) {
	const { social, war, copy, hudData: { windows } } = view;
	war.reconcile( social );
	drawWarPage( frame, draw, {
		scores,
		x: x + SUBPAGE_X,
		y: y + SUBPAGE_Y,
		page: windows[scores ? "ifguildwar" : "ifhostileguild"]!,
		slot: scores ? undefined : windows.ifhostileguildslot,
		...war.state(),
		rows: war.order( social?.wars ?? [] ),
		// The hostile list shows no ranking.
		members: scores ? war.members( social?.guild?.members ?? [] ) : [],
		master: guildSelf( social )?.grade === 0,
		scoreLimits: scores ? warScoreLimits() : [],
		unlimited: WAR_UNLIMITED,
		copy
	} );
}

/*
================
drawUnion
================
*/
function drawUnion( { frame, draw, view, x, y }: GuildPage ) {
	const { social, socialMember, copy, hudData: { windows, countries } } = view;
	drawUnionPage( frame, draw, {
		page: windows.ifallianceguild!,
		slot: windows.ifallianceguildslot!,
		x: x + SUBPAGE_X,
		y: y + SUBPAGE_Y,
		social,
		socialMember,
		countries,
		rows: view.unionOrder( social?.alliances ?? [] ),
		copy
	} );
}

/*
================
drawRelations

The union or the hostile guilds, by the button that is on.
================
*/
function drawRelations( at: GuildPage ) {
	const { frame, draw, view, x, y } = at, open = view.war.relation();
	draw.nativePage( frame, {
		layout: view.hudData.windows.ifguildrelations!,
		px: x,
		py: y,
		exclude: RELATION_IDS
	} );
	for ( const [i, key] of RELATION_KEYS.entries() ) {
		const selected = open === i, label = view.copy( key );
		const rect: UiRect = [ x + RELATION_X + i * RELATION_WIDTH, y + RELATION_Y, RELATION_WIDTH, RELATION_HEIGHT ];
		const line: UiRect = [ rect[0], rect[1] + RELATION_TEXT_Y, rect[2], RELATION_TEXT_HEIGHT ];
		draw.image( frame, { r: rect, path: selected ? RELATION_ON : RELATION_OFF } );
		frame.quads.push( ...frame.text.quads( label, line, frame.full, frame.white, { hAlign: 1 } ) );
		frame.controls.push( { id: "war-relation:" + i, label, rect, kind: "button", selected } );
	}
	if ( open === UNION_RELATION ) drawUnion( at );
	else drawWars( at, false );
}

/*
================
drawPage

The open tab's page. The block tab opens its own window, and a tab only the
v1.696 window has shows the guild.
================
*/
function drawPage( at: GuildPage ): GuildWindowResult {
	const { frame, draw, view, x, y } = at, { social, friends, info, copy, hudData } = view, { windows } = hudData;
	const kept = {
		memberOffset: info.list.offset,
		friendSelected: friends.selected,
		friendOffset: friends.offset
	};
	switch ( view.tab ) {
		case GUILD_RELATIONS_TAB:
			drawRelations( at );
			return kept;
		case GUILD_WAR_TAB:
			draw.nativePage( frame, { layout: windows.ifwarstate!, px: x, py: y } );
			drawWars( at, true );
			return kept;
		case GUILD_LETTERS_TAB:
			view.letters.page( frame, view.letterPaint, hudData, windows.ifletter!, windows.ifletterslot!, x, y );
			return kept;
		case GUILD_FRIENDS_TAB: {
			const { selected, offset } = drawFriendPage( frame, draw, {
				...friends,
				page: windows.iffriend!,
				slot: windows.iffriendslot!,
				x,
				y,
				countries: hudData.countries,
				copy
			} );
			return { ...kept, friendSelected: selected, friendOffset: offset };
		}
	}
	const memberOffset = drawGuildInfoPage( frame, draw, {
		list: info.list,
		noticeOpen: info.noticeOpen,
		noticePanel: info.noticePanel,
		grantOpen: info.grantOpen,
		grantRows: info.grantRows,
		grantRowCount: info.grantRowCount,
		grantRights: info.grantRights,
		windows,
		x,
		y,
		guild: social?.guild,
		self: guildSelf( social ),
		selected: view.socialMember,
		countries: hudData.countries,
		copy
	} );
	return { ...kept, memberOffset };
}

/*
================
drawGuildWindow
================
*/
export function drawGuildWindow(
	frame: UiAuthoredFrame,
	draw: GuildWindowPaint,
	view: GuildWindowView
): GuildWindowResult {
	const { hudData, copy } = view, root = hudData.root.GDR_COMMUNITY!, mark = draw.beginWindow( frame );
	const [x, y] = draw.windowOrigin( frame, {
		name: WINDOW_NAME,
		initial: [
			Math.max( 0, (frame.w - WINDOW_WIDTH) / 2 ),
			Math.max( 0, (frame.h - WINDOW_HEIGHT) / 2 ),
			root.rect[2],
			root.rect[3]
		]
	} );
	draw.nativeFrame( frame, {
		node: root,
		px: x,
		py: y,
		caption: copy( root.text ),
		closeId: panelCloseId( WINDOW_NAME )
	} );
	frame.controls.splice( mark[1], 0, panelBody( WINDOW_NAME, [ x, y, root.rect[2], root.rect[3] ] ) );
	drawTabs( frame, draw, view, x, y );
	// The ring around the pages is a frame, whatever its layout row says.
	const ring = { ...hudData.windows.ifcommunity!.GDR_COMMUNITY_GUILD!, type: "CIFFrame" };
	draw.authoredChrome( frame, { node: ring, ox: x, oy: y } );
	const result = drawPage( { frame, draw, view, x: x + PAGE_X, y: y + PAGE_Y } );
	draw.endWindow( frame, mark );
	return result;
}
