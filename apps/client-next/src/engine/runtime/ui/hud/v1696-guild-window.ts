/*
===========================================================================

v1696-guild-window.ts - later guild shell and guild information view

The view translates the existing guild state into the published layout and
emits the same interaction ids as the v1.150 community window. Other pages
fall back to that window until their own views are available.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import {
	guildMemberTextColor,
	guildRankSymbol,
	guildSelf,
	type GuildMember,
	type SocialState
} from "@/engine/foundation/gameplay/social-roster";
import { guildMemberCountText } from "@/engine/foundation/ui/alliance-guild";
import { gpHistoryLine } from "@/engine/foundation/gameplay/guild-introduce";
import type { GuildGpHistoryRow } from "@/engine/foundation/gameplay/social-roster";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import type { UiFrame } from "../frame/frame-contract";
import { RES_LAYOUT_TYPE_BUTTON, type ResLayoutWindow } from "../res-layout/res-layout";
import type { V1696Windows } from "./v1696-windows";
import { drawV1696GuildRelations, type V1696GuildRelationsInput } from "./v1696-guild-relations";
import { drawV1696Community, type V1696CommunityInput } from "./v1696-community-window";

// guild_ko.2dt: nine CNIFGuildUserSlot records in vertical order.
export const V1696_GUILD_VISIBLE_ROWS = 9;
// The authored scrollbar is 162 pixels tall, including two 16-pixel arrows.
export const V1696_GUILD_SCROLL_TRACK = 130;
const SCROLL_ARROW = 16;
const GRANT_SHIFT_X = 129 - 854; // Inference: the grant panel's authored name gives its intended x.
const GRANT_SHIFT_Y = 286 - 373; // Inference: the grant panel's authored name gives its intended y.
const GUILD_ROWS = [ "47/28", "47/663", "47/673", "47/683", "47/693", "47/703", "47/704", "47/705", "47/706" ] as const;
const GRANT_ROWS = [
	"47/1000/1100",
	"47/1000/1101",
	"47/1000/1102",
	"47/1000/1103",
	"47/1000/1104",
	"47/1000/1105",
	"47/1000/1106",
	"47/1000/1107",
	"47/1000/1108"
] as const;
const GUILD_TABS = [ [ "72", "UIIT_STT_GUILD_INFO" ], [ "73", "UIIT_CTL_GUILD_RESPECT" ], [
	"74",
	"UIIT_CTL_WARSIT_WARSITUATION"
] ] as const;
const HEADERS = [ "47/400", "47/401", "47/402", "47/403", "47/404", "47/405" ] as const;
const NAME_KEYS = [ "UIIT_STT_GUILDSMAN", "UIIT_STT_TITLE", "UIIT_STT_GUILD_POSITION" ] as const;
const ROLE_KEYS: Readonly<Record<number, string>> = {
	1: "COMMANDER",
	2: "SUBCOMMANDER",
	4: "BATTLEMANAGER",
	8: "PRODUCTMANAGER",
	16: "TRAINERMANAGER",
	32: "ENGINEER"
};
const SELECTED_TINT = [ 1, 1, 1, 1 ] as const;
const UNSELECTED_TINT = [ 0.75, 0.75, 0.75, 1 ] as const;
// The archive's disabled button face suffix (com_mid_button02_disable).
const DISABLED_FACE = "_disable";
const GRANT_CHECK_FIRST = 105;
const HIDDEN_ROW_CHILDREN = [ 69, 70, 1818 ] as const;
// The header values a player without a guild sees blank: level, master,
// member count, GP and the notice subject.
const NO_GUILD_BLANK = [ "47/115", "47/124", "47/126", "47/116", "47/222/117" ] as const;
// The guild group's caption: the original's title bar reads "Guild"
// (org_ss/guild_menu.png), the root's authored text.
const GUILD_CAPTION = "UIIT_CTL_GUILD";
// The command buttons and their captions, in layout order.
const COMMANDS = [
	[ "47/37", "UIIT_STT_GUILD_JOIN" ],
	[ "47/38", "UIIT_CTL_GUILD_UNION_CHAT_CONFIRM" ],
	[ "47/39", "UIIT_STT_GUILD_EXPULSION" ],
	[ "47/40", "UIIT_STT_GUILD_NAME_GRANT" ],
	[ "47/41", "UIIT_CTL_GUILD_POSITION_GRANT" ]
] as const;
const INVITE_RIGHT = 1;
const EXPEL_RIGHT = 2;
const NOTICE_RIGHT = 16;
const TITLE_LEVEL = 4; // CIFGuildMember permits a title grant at guild level four.
// The v1.150 tab ids the window draws: guild info, union, war, friends, block, note.
const RELATION_TAB = 1;
const WAR_TAB = 2;
const FRIEND_TAB = 3;
const BLOCK_TAB = 4;
const NOTE_TAB = 5;
// The later shell's own two guild tabs (layout tabs 178 and 179, the
// explain and GP-explain plates the shell already authors): the About
// Guild page and the GP usage history (v1.696, #3917). The port's tab
// ids continue the v1.150 set above.
const ABOUT_TAB = 6;
const GP_TAB = 7;
// One drawn history or About line (the notice board's line height).
const PAGE_LINE_HEIGHT = 16;
// The authority button reads "grant" for the master and "confirm" for the rest (v1.150 authorityLabel).
const AUTHORITY_GRANT = "UIIT_CTL_GUILD_UNION_CHAT_GRANT";
const AUTHORITY_CONFIRM = "UIIT_CTL_GUILD_UNION_CHAT_CONFIRM";
export const V1696_GRANT_VISIBLE_ROWS = 9; // guild_ko CNIFGuildGrantPow rows 1100..1108.
// The page layouts a tab switch can need, requested with the shell so a
// switch never waits on a fetch (port-only: the original reads its 2dt
// files from the local archive).
const PAGE_LAYOUTS = [
	"guild_r_ko",
	"guild_w_ko",
	"cumunity_friend_ko",
	"community_cut_ko",
	"community_note_mailbox"
] as const;
// The side buttons: the guild group and the community group.
const SIDE_GUILD = "220";
const SIDE_COMMUNITY = "221";
// Inference: the slot's 16-pixel race mark (231, x 157) runs 3 pixels into the
// name static (68, x 170), so the name starts past the mark's right edge.
const NAME_MARK_CLEARANCE = 6;

/*
================
V1696GuildInput

The caller supplies snapshots, including the grant draft owned by the
existing grant-power HUD. No state-changing callbacks cross this boundary.
================
*/
export interface V1696GuildInput extends V1696GuildRelationsInput, V1696CommunityInput {
	readonly windows: V1696Windows;
	readonly tab: number;
	readonly social: SocialState | null | undefined;
	readonly socialMember: number;
	readonly guildMemberOffset: number;
	readonly guildSort: number;
	readonly guildDescending: boolean;
	readonly guildNameMode: number;
	readonly countries: Readonly<Record<number, number>>;
	readonly grantOpen: boolean;
	readonly grantRows: readonly {
		readonly row: { readonly id: number; readonly name: string; };
		readonly mask: number;
	}[];
	// The five right bits in column order (grant-power-hud GRANT_RIGHTS), passed by value.
	readonly grantRights: readonly number[];
	readonly grantEditable: boolean;
	readonly grantFirst: number;
	readonly grantTotal: number;
	readonly grantCanPrevious: boolean;
	readonly grantCanNext: boolean;
	readonly noticeOpen: boolean;
	// The GP usage history read standing in the social state (0xB501,
	// #3917) and the GP page's first row.
	readonly gpHistory?: readonly GuildGpHistoryRow[];
	readonly gpHistoryOffset: number;
	readonly copy: ( key: string ) => string;
}

/*
================
V1696GuildResult
================
*/
export interface V1696GuildResult {
	readonly drawn: boolean;
	readonly guildMemberOffset: number;
	readonly gpHistoryOffset: number;
	// The GP page's scroll range (rows past the visible ones), so the
	// caller can move the offset by a thumb drag's fraction.
	readonly gpHistoryRange: number;
	readonly friendOffset: number;
	readonly friendSelected: number;
	readonly blockOffset: number;
	readonly blockSelected: string;
	readonly letterOffset: number;
	readonly rect: UiRect | null;
}

/*
================
GuildView
================
*/
interface GuildView {
	readonly frame: UiFrame;
	readonly input: V1696GuildInput;
	readonly window: ResLayoutWindow;
	readonly rect: UiRect;
}

/*
================
childKey

Repeated child ids are resolved inside their own row.
================
*/
function childKey( window: ResLayoutWindow, parent: string, id: number ): string {
	return window.control( parent )!.children.find( key => window.control( key )?.id === id )!;
}

/*
================
placedRect
================
*/
function placedRect( view: GuildView, key: string, shifted = false ): UiRect {
	const r = view.window.control( key )!.rect, root = view.window.layout.root.rect;
	return [
		view.rect[0] + r[0] - root[0] + (shifted ? GRANT_SHIFT_X : 0),
		view.rect[1] + r[1] - root[1] + (shifted ? GRANT_SHIFT_Y : 0),
		r[2],
		r[3]
	];
}

/*
================
kindredMark

The race mark stem v1.150 binds for a model (com_kindred_europe16 or
com_kindred_china16, by the model's country).
================
*/
function kindredMark( view: GuildView, model: number ): string {
	return "interface/ifcommon/com_kindred_" + (view.input.countries[model] === 1 ? "europe" : "china") + "16.ddj";
}

/*
================
interaction

Controls are registered separately so the existing disabled and selected
semantics survive the layout renderer's otherwise unconditional hit boxes.
================
*/
function interaction( view: GuildView, key: string, id: string, label: string, options: {
	readonly disabled?: boolean;
	readonly selected?: boolean;
	readonly shifted?: boolean;
} = {} ) {
	const rect = placedRect( view, key, options.shifted );
	view.frame.controls.push( {
		id,
		label,
		rect,
		kind: "button",
		disabled: options.disabled,
		selected: options.selected
	} );
	view.window.setStates( key, {
		focus: !options.disabled && view.frame.hover === id,
		press: !options.disabled && view.frame.pressed === id && view.frame.hover === id
	} );
	buttonFace( view, key, !!options.disabled );
}

/*
================
buttonFace

A disabled button draws its archive "_disable" face, as the original does
(org_ss/guild_menu.png greys the commands without a guild); an enabled one
its authored face.
================
*/
function buttonFace( view: GuildView, key: string, disabled: boolean ) {
	const node = view.window.control( key )!;
	if ( node.type !== RES_LAYOUT_TYPE_BUTTON ) return;
	view.window.setImage( key, disabled ? node.texture.replace( /\.ddj$/i, DISABLED_FACE + ".ddj" ) : "" );
}

/*
================
buttonCaption

The layout renderer draws button art, while the page owns button captions.
================
*/
function buttonCaption( view: GuildView, key: string, label: string, shifted = false ) {
	const r = placedRect( view, key, shifted );
	view.frame.quads.push(
		...view.frame.text.quads( label, r, view.frame.full, view.frame.white, {
			hAlign: 1,
			vAlign: 1,
			overflow: "clip"
		} )
	);
}

/*
================
button
================
*/
function button( view: GuildView, key: string, id: string, label: string, disabled = false, shifted = false ) {
	interaction( view, key, id, label, { disabled, shifted } );
	buttonCaption( view, key, label, shifted );
}

/*
================
sideButton

The tab and side button art carries no caption, so each names itself in
a hover tooltip (org_ss/union_menu.png: "Guild rel." over the second
tab). The current group's button stays inert; a disabled control keeps
its tooltip without a click.
================
*/
function sideButton( view: GuildView, key: string, id: string, label: string ) {
	const win = view.window;
	win.setId( key, id );
	win.setLabel( key, label );
	win.setHelp( key, label );
	if ( id ) return;
	view.frame.controls.push( {
		id: "v1696-guild-side:" + key,
		label,
		rect: placedRect( view, key ),
		kind: "button",
		disabled: true,
		helpText: label
	} );
}

/*
================
configureShell
================
*/
function configureShell( view: GuildView ) {
	const win = view.window, input = view.input;
	// The community group is the friend, block and note tabs only; the
	// About and GP tabs (6, 7) stay in the guild group.
	const communityGroup = input.tab >= FRIEND_TAB && input.tab <= NOTE_TAB;
	const caption = communityGroup ?
		view.frame.hud?.root.GDR_COMMUNITY?.text ?? "UIIT_CTL_FRIEND" :
		GUILD_CAPTION;
	win.setText( win.layout.root.key, input.copy( caption ) );
	// The storage plate (180) stays hidden: the port's guild storage
	// opens from its own panel, not this shell.
	win.hide( "180" );
	for ( const [index, [key, text]] of GUILD_TABS.entries() ) {
		win.show( key );
		win.setChecked( key, input.tab === index );
		win.setId( key, "guild-tab:" + index );
		win.setLabel( key, input.copy( text ) );
		win.setHelp( key, input.copy( text ) );
	}
	// The shell's own About and GP plates (178, 179), hidden until now:
	// the About Guild page and the GP usage history (#3917).
	for (
		const [key, tab, text] of [
			[ "178", ABOUT_TAB, "UIIT_PAG_GUILD_INTRODUCE" ],
			[ "179", GP_TAB, "UIIT_STT_GUILD_GP_HISTORY" ]
		] as const
	) {
		win.show( key );
		win.setChecked( key, input.tab === tab );
		win.setId( key, "guild-tab:" + tab );
		win.setLabel( key, input.copy( text ) );
		win.setHelp( key, input.copy( text ) );
	}
	// The side buttons switch between the guild and community groups; the
	// current group's button stays inert, so its id never repeats a page tab's.
	sideButton( view, SIDE_GUILD, communityGroup ? "guild-tab:0" : "", input.copy( GUILD_CAPTION ) );
	sideButton( view, SIDE_COMMUNITY, communityGroup ? "" : "guild-tab:3", input.copy( "UIIT_CTL_FRIEND" ) );
}

/*
================
resetGuildPage

Cached instances must not retain a previous frame's hidden rows or overlay.
================
*/
function resetGuildPage( view: GuildView ) {
	const win = view.window;
	win.show( "47" );
	for ( const key of win.control( "47" )!.children ) win.show( key );
	for ( const key of [ "47/120", "47/121", "47/21", "47/86", "47/1000", "47/1200" ] ) win.hide( key );
	for ( const row of GUILD_ROWS ) {
		win.setId( row, "" );
		win.setTint( row, null );
		for ( const key of win.control( row )!.children ) win.show( key );
	}
}

/*
================
memberName
================
*/
function memberName( view: GuildView, row: GuildMember ): string {
	if ( view.input.guildNameMode === 0 ) return row.name;
	if ( view.input.guildNameMode === 1 ) return row.grant;
	const role = ROLE_KEYS[row.role];
	return role ? view.input.copy( "UIIT_STT_FORT_GUILD_" + role ) : "";
}

/*
================
memberRow
================
*/
function memberRow( view: GuildView, key: string, row: GuildMember | undefined ) {
	const win = view.window;
	for ( const id of HIDDEN_ROW_CHILDREN ) win.hide( childKey( win, key, id ) );
	if ( !row ) {
		for ( const child of win.control( key )!.children ) win.hide( child );
		return;
	}
	const rank = guildRankSymbol( row.grade );
	const values: readonly (readonly [number, string])[] = [
		[ 68, memberName( view, row ) ],
		[ 71, String( row.level ) ],
		[ 1650, rank ? view.input.copy( rank ) : "" ],
		[ 1651, String( row.donated ) ]
	];
	for ( const [id, text] of values ) {
		const child = childKey( win, key, id );
		win.setText( child, text );
		win.setTint( child, guildMemberTextColor( row.grade, row.offline ) );
	}
	win.show( childKey( win, key, 64 ), !row.offline );
	win.setImage( childKey( win, key, 231 ), kindredMark( view, row.model ) );
	win.setShift( childKey( win, key, 68 ), NAME_MARK_CLEARANCE, 0 );
	// Inference: tint the authored bar for selection; no selected face was traced.
	win.setTint( key, row.id === view.input.socialMember ? SELECTED_TINT : UNSELECTED_TINT );
	interaction( view, key, "social-member:" + row.id, row.name, { selected: row.id === view.input.socialMember } );
}

/*
================
memberRows
================
*/
function memberRows( view: GuildView, rows: readonly GuildMember[], offset: number ) {
	const first = Math.round( offset );
	const firstRow = placedRect( view, GUILD_ROWS[0] );
	const lastRow = placedRect( view, GUILD_ROWS[GUILD_ROWS.length - 1]! );
	view.frame.controls.push( {
		id: "guild-list",
		label: view.input.copy( "UIIT_STT_GUILD_INFO" ),
		kind: "region",
		rect: [ firstRow[0], firstRow[1], firstRow[2], lastRow[1] + lastRow[3] - firstRow[1] ]
	} );
	for ( const [index, key] of GUILD_ROWS.entries() ) memberRow( view, key, rows[first + index] );
	const r = placedRect( view, "47/21" );
	const scroll = chatScrollbar(
		"guild-member",
		[ r[0], r[1] + SCROLL_ARROW, r[2], V1696_GUILD_SCROLL_TRACK ],
		Math.max( V1696_GUILD_VISIBLE_ROWS, rows.length ),
		V1696_GUILD_VISIBLE_ROWS,
		Math.max( 0, rows.length - V1696_GUILD_VISIBLE_ROWS ) - offset,
		view.frame.resources.size,
		view.frame.full,
		view.frame.hover,
		view.frame.pressed
	);
	view.frame.paths.push( ...scroll.paths );
	view.frame.quads.push( ...scroll.quads );
	view.frame.controls.push( ...scroll.controls );
}

/*
================
grantRow
================
*/
function grantRow( view: GuildView, key: string, entry: V1696GuildInput["grantRows"][number] | undefined ) {
	const win = view.window;
	win.show( key );
	for ( const child of win.control( key )!.children ) win.show( child, !!entry );
	if ( !entry ) return;
	win.setText( childKey( win, key, 68 ), entry.row.name );
	win.hide( childKey( win, key, 231 ) );
	for ( const [index, right] of view.input.grantRights.entries() ) {
		const child = childKey( win, key, GRANT_CHECK_FIRST + index );
		const selected = !!(entry.mask & right);
		win.setChecked( child, selected );
		win.setImage(
			child,
			selected ? "interface/ifcommon/com_checkbutton02_on.ddj" : "interface/ifcommon/com_checkbutton02_off.ddj"
		);
		interaction( view, child, "guild-grant:" + entry.row.id + ":" + right, entry.row.name, {
			shifted: true,
			disabled: !view.input.grantEditable,
			selected
		} );
	}
}

/*
================
grantScrollbar

The bar's art and thumb; its arrows click through the v1.150 pager ids
below, and the thumb has no v1.150 drag route.
================
*/
function grantScrollbar( view: GuildView ) {
	const r = placedRect( view, "47/1000/97", true ), input = view.input;
	const bar = chatScrollbar(
		"guild-grant",
		[ r[0], r[1] + SCROLL_ARROW, r[2], Math.max( 0, r[3] - 2 * SCROLL_ARROW ) ],
		Math.max( V1696_GRANT_VISIBLE_ROWS, input.grantTotal ),
		V1696_GRANT_VISIBLE_ROWS,
		Math.max( 0, input.grantTotal - V1696_GRANT_VISIBLE_ROWS - input.grantFirst ),
		view.frame.resources.size,
		view.frame.full,
		view.frame.hover,
		view.frame.pressed
	);
	view.frame.paths.push( ...bar.paths );
	view.frame.quads.push( ...bar.quads );
}

/*
================
grantPanel
================
*/
function grantPanel( view: GuildView ) {
	const win = view.window;
	win.show( "47/1000" );
	// Inference: the Korean authored name places this off-window panel at 129,286.
	for ( const key of win.layout.order ) {
		if ( key === "47/1000" || key.startsWith( "47/1000/" ) ) win.setShift( key, GRANT_SHIFT_X, GRANT_SHIFT_Y );
	}
	win.hide( "47/1000/97" );
	grantScrollbar( view );
	for ( const [index, key] of GRANT_ROWS.entries() ) grantRow( view, key, view.input.grantRows[index] );
	button(
		view,
		"47/1000/151",
		"guild-grant-ok",
		view.input.copy( "UIIT_CTL_CONFIRM" ),
		!view.input.grantEditable,
		true
	);
	button( view, "47/1000/152", "guild-grant-cancel", view.input.copy( "UIIT_CTL_CANCEL" ), false, true );
	for ( const key of [ "90", "91", "92", "93", "95", "96" ] ) {
		const full = "47/1000/" + key, node = win.control( full )!;
		buttonCaption( view, full, view.input.copy( node.textKey ), true );
	}
	const scroll = placedRect( view, "47/1000/97", true );
	view.frame.controls.push( {
		id: "guild-grant-prev",
		label: "Scroll up",
		rect: [ scroll[0], scroll[1], scroll[2], SCROLL_ARROW ],
		kind: "button",
		disabled: !view.input.grantCanPrevious
	} );
	view.frame.controls.push( {
		id: "guild-grant-next",
		label: "Scroll down",
		rect: [ scroll[0], scroll[1] + scroll[3] - SCROLL_ARROW, scroll[2], SCROLL_ARROW ],
		kind: "button",
		disabled: !view.input.grantCanNext
	} );
}

/*
================
noticePanel
================
*/
function noticePanel( view: GuildView ) {
	const guild = view.input.social?.guild;
	view.window.show( "47/1200" );
	const body = placedRect( view, "47/1200/155" );
	const contents = [ guild?.subject ?? "", guild?.contents ?? "" ].filter( Boolean ).join( "\n" );
	view.frame.controls.push( { id: "guild-notice-body", label: contents, rect: body, kind: "region" } );
	view.frame.quads.push(
		...view.frame.text.quads( contents, body, body, view.frame.white, { vAlign: 0, overflow: "clip" } )
	);
	button( view, "47/1200/153", "guild-notice-close", view.input.copy( "UIIT_CTL_CONFIRM" ) );
}

/*
================
guildCommands
================
*/
function guildCommands( view: GuildView ) {
	const guild = view.input.social?.guild, self = guildSelf( view.input.social );
	if ( !guild || view.input.grantOpen ) return;
	// Icon buttons: no caption over their art.
	interaction( view, "47/250", "guild-dialog:donate", view.input.copy( "UIIT_STT_GUILD_POINT" ), {
		disabled: !self
	} );
	interaction( view, "47/222/81", "guild-dialog:notice", view.input.copy( "UIIT_MSG_NOTIFY" ), {
		disabled: !(self?.permissions! & NOTICE_RIGHT)
	} );
	if ( view.input.noticeOpen ) return;
	button(
		view,
		"47/37",
		"guild-invite",
		view.input.copy( "UIIT_STT_GUILD_JOIN" ),
		!(self?.permissions! & INVITE_RIGHT)
	);
	button(
		view,
		"47/38",
		"guild-dialog:authority",
		view.input.copy( self?.grade === 0 ? AUTHORITY_GRANT : AUTHORITY_CONFIRM )
	);
	button(
		view,
		"47/39",
		"guild-kick",
		view.input.copy( "UIIT_STT_GUILD_EXPULSION" ),
		!(self?.permissions! & EXPEL_RIGHT)
	);
	// Port-only, not native (v1.696 interface, #5118): expose the later title-grant button.
	button(
		view,
		"47/40",
		"guild-dialog:title",
		view.input.copy( "UIIT_STT_GUILD_NAME_GRANT" ),
		self?.grade !== 0 || guild.level < TITLE_LEVEL
	);
	button( view, "47/41", "guild-dialog:role", view.input.copy( "UIIT_CTL_GUILD_POSITION_GRANT" ), self?.grade !== 0 );
}

/*
================
noGuild

The original keeps the whole page without a guild (org_ss/guild_menu.png):
the header reads "<No guild>" over empty values, the member list shows its
headers over empty slots, and the commands show their disabled faces.
================
*/
function noGuild( view: GuildView ) {
	const win = view.window;
	win.hide( "47/150" );
	win.setText( "47/66", view.input.copy( "UIIT_STT_NO_GUILD" ) );
	for ( const key of NO_GUILD_BLANK ) win.setText( key, "" );
	for ( const key of win.control( "47/222" )!.children ) win.show( key, key !== "47/222/81" );
	memberRows( view, [], 0 );
}

/*
================
guildHeader

The guild header every guild page shares: name, level, master, member
count, GP and the notice subject. False draws the no-guild page.
================
*/
function guildHeader( view: GuildView ): boolean {
	const win = view.window, input = view.input, guild = input.social?.guild;
	if ( !guild ) {
		noGuild( view );
		return false;
	}
	const leader = guild.members.find( member => member.grade === 0 );
	win.show( "47/150", !!leader );
	if ( leader ) win.setImage( "47/150", kindredMark( view, leader.model ) );
	for ( const key of [ "47/122", "47/123", "47/125" ] ) {
		const node = win.control( key )!;
		win.setText( key, input.copy( node.textKey ) );
	}
	for (
		const [key, value] of [
			[ "47/66", guild.name ],
			[ "47/115", input.copy( "UIIT_STT_LEVEL" ) + " " + guild.level ],
			[ "47/124", leader?.name ?? "" ],
			[ "47/126", guildMemberCountText( guild.members.length, guild.level ) ],
			[ "47/116", String( guild.gp ) ],
			[ "47/222/117", guild.subject || input.copy( "UIIT_MSG_GUILD_COMMON_NOTEXIST" ) ]
		] as const
	) win.setText( key, value );
	return true;
}

/*
================
hideMemberChrome

The About and GP pages stand where the member list stands: the rows,
their headers, the sort arrow, the commands and the notice bar leave;
the guild header stays.
================
*/
function hideMemberChrome( view: GuildView ) {
	const win = view.window;
	for ( const key of GUILD_ROWS ) win.hide( key );
	for ( const key of HEADERS ) win.hide( key );
	for ( const key of [ "47/37", "47/38", "47/39", "47/40", "47/41", "47/23", "47/222", "47/250" ] ) win.hide( key );
}

/*
================
pageBody

The member list's rect, where the About and GP pages draw.
================
*/
function pageBody( view: GuildView ): UiRect {
	const first = placedRect( view, GUILD_ROWS[0] );
	const last = placedRect( view, GUILD_ROWS[GUILD_ROWS.length - 1]! );
	return [ first[0], first[1], first[2], last[1] + last[3] - first[1] ];
}

/*
================
aboutPage

The About Guild page (#3917): the standing text, or the tip that
explains where it shows while the guild has written none. A member
holding the notice right gets the edit button; the editor itself is
the later client's guild_intro window (ui.ts).
================
*/
function aboutPage( view: GuildView ) {
	const win = view.window, input = view.input, guild = input.social?.guild;
	resetGuildPage( view );
	// Inference: no GP maximum is available, so show the value without a gauge.
	win.hide( "47/120" );
	win.hide( "47/121" );
	if ( !guildHeader( view ) || !guild ) return;
	hideMemberChrome( view );
	const body = pageBody( view );
	view.frame.quads.push(
		...view.frame.text.quads(
			guild.introduce || input.copy( "UIIT_STT_GUILD_INTRODUCE_TIP" ),
			body,
			body,
			view.frame.white,
			{ vAlign: 0, overflow: "clip" }
		)
	);
	if ( !(guildSelf( input.social )?.permissions! & NOTICE_RIGHT) ) return;
	const label = input.copy( "UIIT_PAG_GUILD_INTRODUCE" );
	const rect: UiRect = [ body[0], body[1] + body[3] + 6, 112, 24 ];
	view.frame.controls.push( { id: "guild-introduce-edit", label, rect, kind: "button" } );
	view.frame.quads.push(
		...view.frame.text.quads( label, rect, view.frame.full, view.frame.white, {
			hAlign: 1,
			vAlign: 1,
			overflow: "clip"
		} )
	);
}

/*
================
gpPage

The GP usage history page (#3917): the recorded spends, newest
first, one formatted line each. Nothing read yet says where the read
stands (the guild manager), in the port's own words.
================
*/
function gpPage( view: GuildView ): { offset: number; range: number; } {
	const win = view.window, input = view.input;
	resetGuildPage( view );
	// Inference: no GP maximum is available, so show the value without a gauge.
	win.hide( "47/120" );
	win.hide( "47/121" );
	if ( !guildHeader( view ) ) return { offset: 0, range: 0 };
	hideMemberChrome( view );
	const body = pageBody( view );
	const rows = input.gpHistory ?? [];
	view.frame.controls.push( {
		id: "guild-gp-history-list",
		label: input.copy( "UIIT_STT_GUILD_GP_HISTORY" ),
		kind: "region",
		rect: body
	} );
	if ( !rows.length ) {
		view.frame.quads.push(
			...view.frame.text.quads(
				input.copy( "UIIT_PORT_GUILD_GP_HISTORY_HINT" ),
				body,
				body,
				view.frame.white,
				{ vAlign: 0, overflow: "clip" }
			)
		);
		return { offset: 0, range: 0 };
	}
	const visible = Math.max( 1, Math.floor( body[3] / PAGE_LINE_HEIGHT ) );
	const range = Math.max( 0, rows.length - visible );
	const offset = Math.max( 0, Math.min( range, Math.round( input.gpHistoryOffset ) ) );
	for ( let i = 0; i < visible && offset + i < rows.length; i++ ) {
		view.frame.quads.push(
			...view.frame.text.quads(
				gpHistoryLine( rows[offset + i]!, input.copy ),
				[ body[0], body[1] + i * PAGE_LINE_HEIGHT, body[2], PAGE_LINE_HEIGHT ],
				body,
				view.frame.white,
				{ vAlign: 0, overflow: "clip" }
			)
		);
	}
	const r = placedRect( view, "47/21" );
	const scroll = chatScrollbar(
		"guild-gp-history-scroll",
		[ r[0], r[1] + SCROLL_ARROW, r[2], V1696_GUILD_SCROLL_TRACK ],
		Math.max( visible, rows.length ),
		visible,
		Math.max( 0, rows.length - visible ) - offset,
		view.frame.resources.size,
		view.frame.full,
		view.frame.hover,
		view.frame.pressed
	);
	view.frame.paths.push( ...scroll.paths );
	view.frame.quads.push( ...scroll.quads );
	view.frame.controls.push( ...scroll.controls );
	return { offset, range };
}

/*
================
guildInfo
================
*/
function guildInfo( view: GuildView ): number {
	const win = view.window, input = view.input, guild = input.social?.guild;
	resetGuildPage( view );
	// Inference: no GP maximum is available, so show the value without a gauge.
	win.hide( "47/120" );
	win.hide( "47/121" );
	if ( !guildHeader( view ) || !guild ) return 0;
	const rows = [ ...guild.members ].sort( ( a, b ) =>
		(input.guildSort === 122 ?
			a.level - b.level :
			input.guildSort === 123 ?
			a.grade - b.grade :
			input.guildSort === 124 ?
			a.donated - b.donated :
			a.name.localeCompare( b.name )) * (input.guildDescending ? -1 : 1)
	);
	const offset = Math.max(
		0,
		Math.min( Math.max( 0, rows.length - V1696_GUILD_VISIBLE_ROWS ), input.guildMemberOffset )
	);
	const overlay = input.grantOpen || input.noticeOpen;
	win.show( "47/222/81", !input.grantOpen );
	win.show( "47/250", !input.grantOpen );
	for ( const key of GUILD_ROWS ) win.show( key, !overlay );
	for ( const key of HEADERS ) win.show( key, !overlay );
	win.show( "47/23", !overlay );
	for ( const key of [ "47/37", "47/38", "47/39", "47/40", "47/41" ] ) win.show( key, !overlay );
	if ( !overlay ) memberRows( view, rows, offset );
	if ( input.grantOpen ) grantPanel( view );
	else if ( input.noticeOpen ) noticePanel( view );
	return offset;
}

/*
================
guildInfoControls

Draw after the layout so its art cannot cover captions and scrollbars.
================
*/
function guildInfoControls( view: GuildView ) {
	const guild = view.input.social?.guild;
	if ( !guild ) {
		// With no guild the commands have nothing to act on: they keep
		// their captions over the disabled face, with no action.
		for ( const [key, text] of COMMANDS ) {
			buttonFace( view, key, true );
			buttonCaption( view, key, view.input.copy( text ) );
		}
		for ( const key of HEADERS ) buttonCaption( view, key, view.input.copy( view.window.control( key )!.textKey ) );
		return;
	}
	interaction( view, "47/222", "guild-notice-read", guild.subject, { disabled: !guild.contents } );
	guildCommands( view );
	if ( view.input.grantOpen || view.input.noticeOpen ) return;
	const name = NAME_KEYS[view.input.guildNameMode] ?? NAME_KEYS[0];
	// v1.150 ids: the name header sorts (121), the arrow beside it cycles the name column (126).
	button( view, "47/400", "guild-sort:121", view.input.copy( name ) );
	interaction( view, "47/23", "guild-sort:126", view.input.copy( name ) );
	for ( const [key, id] of [ [ "47/403", 122 ], [ "47/404", 123 ], [ "47/405", 124 ] ] as const ) {
		const node = view.window.control( key )!;
		button( view, key, "guild-sort:" + id, view.input.copy( node.textKey ) );
	}
	for ( const key of [ "47/401", "47/402" ] ) {
		buttonCaption( view, key, view.input.copy( view.window.control( key )!.textKey ) );
	}
}

/*
================
drawV1696Guild

The guild info, union, war, friend, block, note, About and GP tabs; any
other tab, or the shell layout still loading, returns drawn false and the
caller keeps v1.150. A page layout still loading draws the shell alone:
falling back there swapped in the v1.150 window for a frame on every
first tab switch.
================
*/
export function drawV1696Guild( frame: UiFrame, input: V1696GuildInput ): V1696GuildResult {
	// Port-only, not native (v1.696 interface, #5118): the guild layout is optional.
	const fallback: V1696GuildResult = {
		drawn: false,
		guildMemberOffset: input.guildMemberOffset,
		gpHistoryOffset: input.gpHistoryOffset,
		gpHistoryRange: 0,
		friendOffset: input.friendOffset,
		friendSelected: input.friendSelected,
		blockOffset: input.blockOffset,
		blockSelected: input.blockSelected,
		letterOffset: input.letterOffset,
		rect: null
	};
	if ( input.tab < 0 || input.tab > GP_TAB ) return fallback;
	const window = input.windows.window( "guild_ko" );
	if ( !window ) return fallback;
	for ( const name of PAGE_LAYOUTS ) input.windows.layout( name );
	const relations = input.tab === RELATION_TAB || input.tab === WAR_TAB;
	const page = relations ? input.windows.window( input.tab === RELATION_TAB ? "guild_r_ko" : "guild_w_ko" ) : null;
	const community = input.tab >= FRIEND_TAB && input.tab <= NOTE_TAB ?
		input.windows.window( "cumunity_friend_ko" ) :
		null;
	const block = input.tab === BLOCK_TAB ? input.windows.window( "community_cut_ko" ) : null;
	const mail = input.tab === NOTE_TAB ? input.windows.window( "community_note_mailbox" ) : null;
	const loading = relations && !page || input.tab >= FRIEND_TAB && input.tab <= NOTE_TAB && !community ||
		input.tab === BLOCK_TAB && !block || input.tab === NOTE_TAB && !mail;
	const rect = input.windows.place( frame, "v1696-guild", window.layout );
	// The About and GP pages belong to a guild; without one they read
	// as the guild info page's no-guild stand.
	const pageInput: V1696GuildInput = (input.tab === ABOUT_TAB || input.tab === GP_TAB) && !input.social?.guild ?
		{ ...input, tab: 0 } :
		input;
	const view: GuildView = { frame, input: pageInput, window, rect };
	configureShell( view );
	if ( loading ) {
		window.hide( "47" );
		if ( input.tab >= FRIEND_TAB ) { for ( const [key] of GUILD_TABS ) window.hide( key ); }
		window.draw( frame, rect[0], rect[1] );
		return { ...fallback, drawn: true, rect };
	}
	if ( community ) {
		window.hide( "47" );
		for ( const [key] of GUILD_TABS ) window.hide( key );
		window.draw( frame, rect[0], rect[1] );
		const result = drawV1696Community( frame, community, block, mail, rect, window.layout.root.rect, input );
		return { ...fallback, ...result, drawn: true, rect };
	}
	if ( page ) {
		window.hide( "47" );
		window.draw( frame, rect[0], rect[1] );
		drawV1696GuildRelations( frame, page, rect, window.layout.root.rect, input, input.tab );
		return { ...fallback, drawn: true, rect };
	}
	const quadStart = frame.quads.length, pathStart = frame.paths.length, controlStart = frame.controls.length;
	let memberOffset = input.guildMemberOffset, gpOffset = input.gpHistoryOffset, gpRange = 0;
	if ( pageInput.tab === ABOUT_TAB ) aboutPage( view );
	else if ( pageInput.tab === GP_TAB ) {
		const gp = gpPage( view );
		gpOffset = gp.offset;
		gpRange = gp.range;
	} else {
		memberOffset = guildInfo( view );
		guildInfoControls( view );
	}
	const foregroundQuads = frame.quads.splice( quadStart );
	const foregroundPaths = frame.paths.splice( pathStart );
	const foregroundControls = frame.controls.splice( controlStart );
	window.draw( frame, rect[0], rect[1] );
	frame.quads.push( ...foregroundQuads );
	frame.paths.push( ...foregroundPaths );
	frame.controls.push( ...foregroundControls );
	return {
		...fallback,
		drawn: true,
		guildMemberOffset: memberOffset,
		gpHistoryOffset: gpOffset,
		gpHistoryRange: gpRange,
		rect
	};
}
