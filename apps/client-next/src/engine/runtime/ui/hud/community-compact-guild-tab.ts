/*
===========================================================================

community-compact-guild-tab.ts - the compact community page's guild tab

The guild tab of the compact (three- or six-column) community page: the
guild's name, level, leader, member count and gp, its notice, the grant
powers panel, the sortable member list with its pager and the seven guild
commands. The page's own helpers (put, field, command, memberRow, button,
image, authoredImage, at) are lent by ui.ts, which also keeps the state;
the clamped page number comes back.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { guildMemberCountText } from "@/engine/foundation/ui/alliance-guild";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import { guildMemberTextColor, guildRankSymbol } from "@/engine/foundation/gameplay/social-roster";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudDrawPrimitives } from "./hud-draw";

type Color = UiQuad["color"];

const NOTICE_ART = nativeImage( "Media/interface/guild/gil_windo02_off.ddj" );
const LINE_GAP = 4;
const BUTTON_HEIGHT = 24;
const NOTICE_INSET = 15;
const NOTICE_LEAST_HEIGHT = 130;
// ifguild.txt: the guild's lines, the list's four headers and the name switch.
const LEVEL_ID = 33;
const LEADER_ID = 34;
const COUNT_ID = 35;
const GP_ID = 36;
const HEADER_IDS = [ 121, 122, 123, 124 ] as const;
const NAME_SWITCH_ID = 126;
const SORT_LEVEL = 122;
const SORT_GRADE = 123;
const SORT_DONATED = 124;
const NAME_MODE_CAPTIONS = [ "UIIT_STT_GUILDSMAN", "UIIT_STT_TITLE", "UIIT_STT_GUILD_POSITION" ] as const;
// ifguildgrantpower.txt and its slot: OK, Cancel, a right's title and box.
const GRANT_OK_ID = 4;
const GRANT_CANCEL_ID = 5;
const GRANT_TITLE_ID = 12;
const GRANT_BOX_ID = 11;
const GRANT_NAME_SHARE = .35;
const TICK_SIZE = 16;
const PAGER_WIDTH = 40;
// ifguildmemberslot.txt: the presence and the race icon.
const PRESENCE_ID = 9;
const RACE_ID = 10;
const ICON_SIZE = 14;
const EUROPE = 1;
const LIST_ROWS = 6;
const LIST_HEAD = 26;
const LIST_FOOT = 24;
const LIST_BUTTON = 28;
const COMMAND_PITCH = 26;
const MASTER = 0;
const TITLE_LEVEL = 4;
const RIGHT_INVITE = 1;
const RIGHT_KICK = 2;
const RIGHT_NOTICE = 16;
// The fortress position a member's role bit carries.
const POSITIONS: Readonly<Record<number, string>> = {
	1: "COMMANDER",
	2: "SUBCOMMANDER",
	4: "BATTLEMANAGER",
	8: "PRODUCTMANAGER",
	16: "TRAINERMANAGER",
	32: "ENGINEER"
};
const INVITE_ID = 101;
const AUTHORITY_ID = 102;
const KICK_ID = 103;
const TITLE_ID = 105;
const ROLE_ID = 106;
const DONATE_ID = 45;
const NOTICE_ID = 62;
const COMMANDS = [
	[ INVITE_ID, "guild-invite" ],
	[ AUTHORITY_ID, "guild-dialog:authority" ],
	[ KICK_ID, "guild-kick" ],
	[ TITLE_ID, "guild-dialog:title" ],
	[ ROLE_ID, "guild-dialog:role" ],
	[ DONATE_ID, "guild-dialog:donate" ],
	[ NOTICE_ID, "guild-dialog:notice" ]
] as const;

/*
================
CompactGuildPaint

The compact page's helpers, lent by ui.ts.
================
*/
export interface CompactGuildPaint {
	put( value: string, r: UiRect, color?: Color ): void;
	field( layout: AuthoredLayout, id: number, value: string, r: UiRect ): void;
	command( node: AuthoredControl, r: UiRect, action: string, disabled?: boolean ): void;
	memberRow( id: string, label: string, r: UiRect, selected: boolean ): void;
	at( layout: AuthoredLayout, id: number ): AuthoredControl;
	readonly frame: UiAuthoredFrame;
	readonly draw: Pick<HudDrawPrimitives, "button" | "image" | "authoredImage"> & {
		noticePanel( x: number, y: number, width: number, height: number ): void;
	};
}

/*
================
CompactGuildMember

One guild member as the list shows it.
================
*/
export interface CompactGuildMember {
	readonly id: number;
	readonly name: string;
	readonly grant: string;
	readonly level: number;
	readonly grade: number;
	readonly donated: number;
	readonly role: number;
	readonly offline: number;
	readonly model: number;
}

/*
================
CompactGuildGrantRow

One member's row in the grant powers panel.
================
*/
export interface CompactGuildGrantRow {
	readonly row: { readonly id: number; readonly name: string; };
	readonly mask: number;
}

/*
================
CompactGuildGuild

The guild as the compact tab draws it.
================
*/
export interface CompactGuildGuild {
	readonly name: string;
	readonly level: number;
	readonly gp: number;
	readonly subject: string;
	readonly contents: string;
	readonly members: readonly CompactGuildMember[];
}

/*
================
CompactGuildView

Where the compact page's columns stand, the guild and the player's own
membership, the sort and page state, the grant and notice owners and the
text lookup.
================
*/
export interface CompactGuildView {
	readonly columns: number;
	readonly left: number;
	readonly top: number;
	readonly inner: number;
	readonly bottom: number;
	readonly lineHeight: number;
	readonly rowHeight: number;
	readonly page: AuthoredLayout;
	readonly grantPage: AuthoredLayout | undefined;
	readonly grantSlot: AuthoredLayout | undefined;
	readonly memberSlot: AuthoredLayout | undefined;
	readonly countries: Readonly<Record<number, number>>;
	readonly guild: CompactGuildGuild | null | undefined;
	readonly self: { readonly grade: number; readonly permissions: number; } | undefined;
	readonly socialMember: number;
	readonly sort: number;
	readonly descending: boolean;
	readonly nameMode: number;
	readonly socialPage: number;
	readonly noticeOpen: boolean;
	readonly grantOpen: boolean;
	readonly grantRights: readonly number[];
	readonly grantRows: ( capacity: number ) => readonly CompactGuildGrantRow[];
	// Asked after grantRows, which sets how many rows a page holds.
	readonly grantCanScroll: ( delta: number ) => boolean;
	readonly authorityButton: number;
	readonly authorityLabel: ( master: boolean ) => string;
	readonly copy: ( key: string ) => string;
}

// The tab being drawn; listTop is the first line under the notice.
interface GuildTab {
	readonly paint: CompactGuildPaint;
	readonly view: CompactGuildView;
	readonly guild: CompactGuildGuild;
	readonly listTop: number;
}

// The authority panel's layouts, its cells and where its rows must end.
interface GrantPanel {
	readonly tab: GuildTab;
	readonly page: AuthoredLayout;
	readonly slot: AuthoredLayout;
	readonly nameWidth: number;
	readonly cell: number;
	readonly pagerY: number;
}

// The member list's columns, the rows it holds and where the commands start.
interface MemberList {
	readonly widths: readonly number[];
	readonly lefts: readonly number[];
	readonly rows: number;
	readonly actionColumns: number;
	readonly actionTop: number;
}

/*
================
drawSummary

Level, leader, member count and guild points.
================
*/
function drawSummary( { paint, view, guild }: GuildTab ) {
	const { page, left, top, inner, lineHeight } = view, half = Math.floor( inner / 2 );
	const leader = guild.members.find( member => member.grade === MASTER )?.name ?? "";
	const count = guildMemberCountText( guild.members.length, guild.level ), third = top + lineHeight * 2;
	paint.field( page, LEVEL_ID, String( guild.level ), [ left + half, top, half, lineHeight ] );
	paint.field( page, LEADER_ID, leader, [ left, top + lineHeight, inner, lineHeight ] );
	paint.field( page, COUNT_ID, count, [ left, third, half, lineHeight ] );
	paint.field( page, GP_ID, String( guild.gp ), [ left + half, third, half, lineHeight ] );
}

/*
================
drawNoticeLine
================
*/
function drawNoticeLine( { paint, view, guild, listTop }: GuildTab ) {
	const { left, inner } = view,
		y = listTop - LINE_GAP - BUTTON_HEIGHT,
		rect: UiRect = [ left, y, inner, BUTTON_HEIGHT ];
	const subject = guild.subject || view.copy( "UIIT_MSG_GUILD_COMMON_NOTEXIST" );
	paint.draw.image( paint.frame, { r: rect, path: NOTICE_ART } );
	paint.put( subject, [ left + LINE_GAP, y, inner - 2 * LINE_GAP, BUTTON_HEIGHT ] );
	paint.frame.controls.push( {
		id: "guild-notice-read",
		label: guild.subject,
		rect,
		kind: "button",
		disabled: !guild.contents
	} );
}

/*
================
drawGrantCell

One right of one member. The selected mark is an ifcheckbox child, not a
sibling of com_checkbutton02_off. Keep both authored texture dimensions.
================
*/
function drawGrantCell( panel: GrantPanel, { row, mask }: CompactGuildGrantRow, column: number, y: number ) {
	const { tab: { paint, view }, page, slot, nameWidth, cell } = panel, right = view.grantRights[column]!;
	const x = view.left + nameWidth + column * cell, boxX = Math.floor( x + (cell - TICK_SIZE) / 2 ), boxY = y + 3;
	const selected = !!(mask & right),
		box = { ...paint.at( slot, GRANT_BOX_ID + column ), rect: [ boxX, boxY, 0, 0 ] as const };
	paint.draw.authoredImage( paint.frame, { node: box, ox: 0, oy: 0 } );
	if ( selected ) {
		paint.draw.image( paint.frame, { r: [ boxX, boxY, TICK_SIZE, TICK_SIZE ], path: tickBoxArt( "check", true ) } );
	}
	paint.frame.controls.push( {
		id: "guild-grant:" + row.id + ":" + right,
		label: view.copy( paint.at( page, GRANT_TITLE_ID + column ).text ),
		rect: [ x, y, cell - 2, view.rowHeight ],
		kind: "button",
		selected,
		disabled: view.self?.grade !== MASTER
	} );
}

/*
================
drawGrantRows

The rights' titles and a page of members. grantRows sets how many rows a
page holds, so the pager is asked after it.
================
*/
function drawGrantRows( panel: GrantPanel ) {
	const { tab: { paint, view, listTop }, page, nameWidth, cell, pagerY } = panel;
	const { left, rowHeight, grantRights } = view, rowsY = listTop + BUTTON_HEIGHT;
	const capacity = Math.max( 1, Math.floor( (pagerY - rowsY - LINE_GAP) / rowHeight ) );
	for ( const column of grantRights.keys() ) {
		const title = view.copy( paint.at( page, GRANT_TITLE_ID + column ).text );
		paint.put( title, [ left + nameWidth + column * cell, listTop, cell - 2, BUTTON_HEIGHT ] );
	}
	for ( const [index, entry] of view.grantRows( capacity ).entries() ) {
		const y = rowsY + index * rowHeight;
		paint.put( entry.row.name, [ left, y, nameWidth - 4, rowHeight ] );
		for ( const column of grantRights.keys() ) drawGrantCell( panel, entry, column, y );
	}
}

/*
================
drawGrantPanel
================
*/
function drawGrantPanel( tab: GuildTab, page: AuthoredLayout, slot: AuthoredLayout ) {
	const { paint, view } = tab, { left, inner } = view, half = Math.floor( inner / 2 );
	const nameWidth = Math.floor( inner * GRANT_NAME_SHARE ), cell = (inner - nameWidth) / view.grantRights.length;
	const footerY = view.bottom - BUTTON_HEIGHT, pagerY = footerY - LIST_BUTTON;
	const notMaster = view.self?.grade !== MASTER;
	drawGrantRows( { tab, page, slot, nameWidth, cell, pagerY } );
	paint.draw.button( paint.frame, {
		id: "guild-grant-prev",
		value: "<",
		x: left,
		y: pagerY,
		width: PAGER_WIDTH,
		disabled: !view.grantCanScroll( -1 )
	} );
	paint.draw.button( paint.frame, {
		id: "guild-grant-next",
		value: ">",
		x: left + inner - PAGER_WIDTH,
		y: pagerY,
		width: PAGER_WIDTH,
		disabled: !view.grantCanScroll( 1 )
	} );
	paint.command(
		paint.at( page, GRANT_OK_ID ),
		[ left, footerY, half - 2, BUTTON_HEIGHT ],
		"guild-grant-ok",
		notMaster
	);
	paint.command(
		paint.at( page, GRANT_CANCEL_ID ),
		[ left + half, footerY, half - 2, BUTTON_HEIGHT ],
		"guild-grant-cancel"
	);
}

/*
================
memberOrder
================
*/
function memberOrder( sort: number, a: CompactGuildMember, b: CompactGuildMember ) {
	if ( sort === SORT_LEVEL ) return a.level - b.level;
	if ( sort === SORT_GRADE ) return a.grade - b.grade;
	if ( sort === SORT_DONATED ) return a.donated - b.donated;
	return a.name.localeCompare( b.name );
}

/*
================
memberList
================
*/
function memberList( { view, listTop }: GuildTab ): MemberList {
	const { inner, bottom, rowHeight } = view, actionColumns = view.columns === 3 ? 3 : 4;
	const actionTop = bottom - Math.ceil( COMMANDS.length / actionColumns ) * COMMAND_PITCH;
	const room = Math.floor( (actionTop - listTop - LIST_HEAD - LIST_FOOT) / rowHeight );
	const widths = [ inner * .39, inner * .13, inner * .22, inner * .26 ];
	return {
		widths,
		lefts: [ 0, widths[0]!, widths[0]! + widths[1]!, inner - widths[3]! ],
		rows: Math.max( 1, Math.min( LIST_ROWS, room ) ),
		actionColumns,
		actionTop
	};
}

/*
================
memberName

The list's first column: the name, the granted title or the fortress
position, by the name switch.
================
*/
function memberName( view: CompactGuildView, row: CompactGuildMember ) {
	if ( view.nameMode === 0 ) return row.name;
	if ( view.nameMode === 1 ) return row.grant;
	const position = POSITIONS[row.role];
	return position ? view.copy( "UIIT_STT_FORT_GUILD_" + position ) : "";
}

/*
================
drawMemberIcons
================
*/
function drawMemberIcons( { paint, view }: GuildTab, row: CompactGuildMember, y: number ) {
	const presence = paint.at( view.memberSlot!, PRESENCE_ID ), race = paint.at( view.memberSlot!, RACE_ID );
	const presenceArt = presence.texture.replace( "_off", row.offline ? "_off" : "_on" );
	const raceArt = race.texture.replace( "china", view.countries[row.model] === EUROPE ? "europe" : "china" );
	const place = ( index: number ): UiRect => [ view.left + 2 + index * ICON_SIZE, y + 4, ICON_SIZE, ICON_SIZE ];
	paint.draw.authoredImage( paint.frame, {
		node: { ...presence, rect: place( 0 ) },
		ox: 0,
		oy: 0,
		path: presenceArt
	} );
	paint.draw.authoredImage( paint.frame, { node: { ...race, rect: place( 1 ) }, ox: 0, oy: 0, path: raceArt } );
}

/*
================
drawMember

Column 3 is the grade column: the rank of the grade byte, never the grant
name (0x5F2ED0), in the row's native colour. The first column leaves room
for the icons.
================
*/
function drawMember( tab: GuildTab, { widths, lefts }: MemberList, row: CompactGuildMember, y: number ) {
	const { paint, view } = tab, { left, inner, rowHeight } = view;
	const rank = guildRankSymbol( row.grade ), color = guildMemberTextColor( row.grade, row.offline );
	const cells = [
		memberName( view, row ),
		String( row.level ),
		rank ? view.copy( rank ) : "",
		String( row.donated )
	];
	paint.memberRow( "social-member:" + row.id, row.name, [ left, y, inner, rowHeight ], row.id === view.socialMember );
	for ( const [column, value] of cells.entries() ) {
		const inset = column === 0 ? 31 : 3;
		paint.put( value, [ left + lefts[column]! + inset, y, widths[column]! - inset - 3, rowHeight ], color );
	}
	drawMemberIcons( tab, row, y );
}

/*
================
drawMembers

The headers and a page of the sorted list; returns the clamped page number.
The list blocks the world behind its empty area; member buttons must follow
it in hit order so a touch selects the painted row.
================
*/
function drawMembers( tab: GuildTab, list: MemberList ) {
	const { paint, view, guild, listTop } = tab, { left, inner, rowHeight } = view, rowsY = listTop + LIST_HEAD;
	const direction = view.descending ? -1 : 1, last = Math.max( 0, Math.ceil( guild.members.length / list.rows ) - 1 );
	const sorted = [ ...guild.members ].sort( ( a, b ) => memberOrder( view.sort, a, b ) * direction );
	const socialPage = Math.min( view.socialPage, last ), first = socialPage * list.rows;
	for ( const [i, id] of HEADER_IDS.entries() ) {
		const r: UiRect = [ left + list.lefts[i]!, listTop, list.widths[i]! - 2, BUTTON_HEIGHT ];
		paint.command( paint.at( view.page, id ), r, "guild-sort:" + id );
	}
	paint.frame.controls.push( {
		id: "guild-list",
		label: view.copy( "UIIT_STT_GUILD_INFO" ),
		rect: [ left, rowsY, inner, list.rows * rowHeight ],
		kind: "region"
	} );
	for ( const [i, row] of sorted.slice( first, first + list.rows ).entries() ) {
		drawMember( tab, list, row, rowsY + i * rowHeight );
	}
	return socialPage;
}

/*
================
drawListFoot

The pager, with the name switch and what it shows between its buttons.
================
*/
function drawListFoot( { paint, view, guild }: GuildTab, { rows, actionTop }: MemberList, socialPage: number ) {
	const { left, inner } = view, y = actionTop - LIST_FOOT, atEnd = (socialPage + 1) * rows >= guild.members.length;
	const shown = view.copy( NAME_MODE_CAPTIONS[view.nameMode]! ), side = BUTTON_HEIGHT;
	paint.draw.button( paint.frame, {
		id: "social-prev",
		value: "<",
		x: left,
		y,
		width: LIST_BUTTON,
		disabled: socialPage === 0
	} );
	paint.command(
		paint.at( view.page, NAME_SWITCH_ID ),
		[ left + 32, y, side, side ],
		"guild-sort:" + NAME_SWITCH_ID
	);
	paint.put( shown, [ left + 60, y, inner - 92, side ] );
	paint.draw.button( paint.frame, {
		id: "social-next",
		value: ">",
		x: left + inner - LIST_BUTTON,
		y,
		width: LIST_BUTTON,
		disabled: atEnd
	} );
}

/*
================
commandAllowed

Anyone may open the authority panel to read it; roles and titles are the
master's, and titles need guild level 4.
================
*/
function commandAllowed( { view: { self }, guild }: GuildTab, id: number ) {
	const permissions = self?.permissions ?? 0;
	switch ( id ) {
		case DONATE_ID:
			return !!self;
		case INVITE_ID:
			return !!(permissions & RIGHT_INVITE);
		case KICK_ID:
			return !!(permissions & RIGHT_KICK);
		case NOTICE_ID:
			return !!(permissions & RIGHT_NOTICE);
		case AUTHORITY_ID:
			return true;
	}
	return self?.grade === MASTER && (id !== TITLE_ID || guild.level >= TITLE_LEVEL);
}

/*
================
drawCommands
================
*/
function drawCommands( tab: GuildTab, { actionColumns, actionTop }: MemberList ) {
	const { paint, view } = tab, width = view.inner / actionColumns;
	const authority = view.authorityLabel( view.self?.grade === MASTER );
	for ( const [i, [id, action]] of COMMANDS.entries() ) {
		const node = paint.at( view.page, id ), y = actionTop + Math.floor( i / actionColumns ) * COMMAND_PITCH;
		const r: UiRect = [ view.left + (i % actionColumns) * width, y, width - 2, BUTTON_HEIGHT ];
		const shown = id === view.authorityButton ? { ...node, text: authority } : node;
		paint.command( shown, r, action, !commandAllowed( tab, id ) );
	}
}

/*
================
drawCompactGuildTab

The compact guild tab; returns the clamped page number. An open notice or
authority panel takes the member list's place.
================
*/
export function drawCompactGuildTab( paint: CompactGuildPaint, view: CompactGuildView ) {
	const { guild, left, top, inner, lineHeight, grantPage, grantSlot } = view, half = Math.floor( inner / 2 );
	paint.put( guild?.name ?? view.copy( "UIIT_STT_NO_GUILD" ), [ left, top, half, lineHeight ] );
	if ( !guild ) return view.socialPage;
	const listTop = top + lineHeight * 3 + BUTTON_HEIGHT + LINE_GAP, tab = { paint, view, guild, listTop };
	drawSummary( tab );
	drawNoticeLine( tab );
	if ( view.noticeOpen ) {
		const height = Math.max( NOTICE_LEAST_HEIGHT, view.bottom - listTop );
		paint.draw.noticePanel( left - NOTICE_INSET, listTop, inner + 2 * NOTICE_INSET, height );
		return view.socialPage;
	}
	if ( view.grantOpen && grantPage && grantSlot ) {
		drawGrantPanel( tab, grantPage, grantSlot );
		return view.socialPage;
	}
	const list = memberList( tab ), socialPage = drawMembers( tab, list );
	drawListFoot( tab, list, socialPage );
	drawCommands( tab, list );
	return socialPage;
}
