/*
===========================================================================

guild-info-page.ts - the guild window's own tab

CIFGuildMember (resinfo\ifguild.txt): the guild's name, level, master,
size and points, its notice line, the member list with its sortable
heads, and the seven commands. The notice reader and the rights panel take
the member list's place while open (5E3090). guild-list-hud.ts owns the
order and the scroll; the offset clamped to the rows comes back.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import {
	GUILD_NAME_SWITCH,
	GUILD_SORT_DONATED,
	GUILD_SORT_GRADE,
	GUILD_SORT_LEVEL,
	GUILD_SORT_NAME,
	guildAuthorityKey,
	guildCommandAllowed,
	guildMemberCaption,
	guildNameColumnKey,
	sortedGuildMembers,
	type GuildCommand,
	type GuildListState
} from "@/engine/foundation/gameplay/guild-members";
import {
	guildMemberTextColor,
	guildRankSymbol,
	type Guild,
	type GuildMember
} from "@/engine/foundation/gameplay/social-roster";
import { guildMemberCountText } from "@/engine/foundation/ui/alliance-guild";
import {
	authoredControl,
	authoredRect,
	type AuthoredControl,
	type AuthoredLayout
} from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { columnHeadKey } from "@/engine/foundation/ui/column-heads";
import type { AuthoredControlPaint, FittedLabelPaint, UiAuthoredFrame } from "../frame/frame-contract";
import { drawGuildGrantPanel, type GuildGrantRow } from "./guild-grant-panel";

const ART = "Media/interface/guild/";
const NOTICE_ART = nativeImage( ART + "gil_windo02_off.ddj" );
const EMPTY_ROW_ART = nativeImage( ART + "gil_bar02_deselect.ddj" );
const SELECTED_ROW_ART = nativeImage( ART + "gil_bar02_select.ddj" );
const GOLD: UiQuad["color"] = [ .94, .85, .63, 1 ];

// ifguild.txt. 5EA9D0 makes its Create section before the others, so these
// three lie under everything else.
const BACKING_IDS = [ 1, 2, 3 ] as const;
const LEADER_LABEL_ID = 34;
const NAME_ID = 38;
const LEVEL_ID = 39;
const LEADER_RACE_ID = 40;
const LEADER_ID = 41;
const COUNT_ID = 42;
const POINTS_ID = 44;
const NOTICE_ID = 61;
const NOTICE_LABEL_ID = 63;
const LIST_ID = 82;
const GRANT_PANEL_ID = 104;
// The list, its heads and the commands, which an open notice hides.
const UNDER_NOTICE_IDS = [ 80, 81, LIST_ID, 101, 102, 103, 105, 106, 120, 121, 122, 123, 124, 125, 126 ] as const;
const HEAD_IDS = [ GUILD_SORT_NAME, GUILD_SORT_LEVEL, GUILD_SORT_GRADE, GUILD_SORT_DONATED, GUILD_NAME_SWITCH ];

const AUTHORITY_ID = 102;
const TITLE_ID = 105;
const DONATE_ID = 45;
const NOTICE_EDIT_ID = 62;
const COMMANDS: readonly (readonly [number, GuildCommand])[] = [
	[ 101, "guild-invite" ],
	[ AUTHORITY_ID, "guild-dialog:authority" ],
	[ 103, "guild-kick" ],
	[ TITLE_ID, "guild-dialog:title" ],
	[ 106, "guild-dialog:role" ],
	[ DONATE_ID, "guild-dialog:donate" ],
	[ NOTICE_EDIT_ID, "guild-dialog:notice" ]
];
const TITLE_PLACE: UiRect = [ 353, 223, 0, 0 ];

const LEADER_LABEL_GAP = 2;
// The notice line is a button up to the edit button on its right.
const NOTICE_EDIT_WIDTH = 28;
const NOTICE_TEXT_INSET: UiRect = [ 70, 7, 0, 0 ];

// 5E8850 makes 312x24 rows until six exist. Their pictures are the list's
// backing: a bare scroll-manager rectangle is transparent.
export const GUILD_MEMBER_VISIBLE_ROWS = 6;
export const GUILD_MEMBER_SCROLL_TRACK = 91;
const ROWS_X = 17;
const ROWS_Y = 163;
const ROW_PITCH = 23;
const ROW_WIDTH = 312;
const ROW_ART_HEIGHT = 24;
// The vertical scroll sits at the list's right edge between its arrows, as
// the friends list's (iffriend id 30).
const ARROW_SIZE = 16;

// ifguildmemberslot.txt.
const SLOT_ONLINE_ID = 9;
const SLOT_RACE_ID = 10;
const SLOT_NAME_ID = 11;
const SLOT_LEVEL_ID = 12;
const SLOT_GRADE_ID = 13;
const SLOT_DONATED_ID = 14;
const EUROPE = 1;
// Where a title or position may stand: from the race mark to the level column,
// centred on the height of the name's field, which is too narrow for some.
const TITLE_ROOM: UiRect = [ 54, 3, 104, 22 ];

// Where the panels that replace the list stand. The rights panel is a child
// the original creates by itself (control 150), absent from the page's layout.
const PANEL_Y = 138;
const NOTICE_PANEL_X = 6;
const NOTICE_PANEL_WIDTH = 440;
const NOTICE_PANEL_HEIGHT = 177;
const RIGHTS_PANEL_X = 14;

export type GuildInfoPaint =
	& FittedLabelPaint
	& Pick<
		AuthoredControlPaint,
		"authoredText" | "authoredImage" | "authoredLabeledButton" | "authoredChrome" | "nativePage" | "image"
	>;

/*
================
GuildInfoView

The page's layouts and place, the guild and the player's own row, the
list's order and scroll, and the notice and rights panels.
================
*/
export interface GuildInfoView {
	readonly windows: Readonly<Record<string, AuthoredLayout>>;
	readonly x: number;
	readonly y: number;
	readonly guild: Guild | null | undefined;
	readonly self: GuildMember | undefined;
	readonly selected: number;
	readonly countries: Readonly<Record<number, number>>;
	readonly list: GuildListState;
	readonly noticeOpen: boolean;
	readonly noticePanel: ( x: number, y: number, width: number, height: number ) => void;
	readonly grantOpen: boolean;
	readonly grantRows: () => readonly GuildGrantRow[];
	readonly grantRowCount: number;
	readonly grantRights: readonly number[];
	readonly copy: ( key: string ) => string;
}

// The page being drawn.
interface InfoPage {
	readonly frame: UiAuthoredFrame;
	readonly draw: GuildInfoPaint;
	readonly view: GuildInfoView;
	readonly page: AuthoredLayout;
}

// One member's row: its layout, the member and where it stands.
interface MemberRow {
	readonly slot: AuthoredLayout;
	readonly member: GuildMember;
	readonly ox: number;
	readonly oy: number;
}

/*
================
drawText
================
*/
function drawText( { frame, draw, view }: InfoPage, node: AuthoredControl, value: string, clipToControl = false ) {
	draw.authoredText( frame, { node, ox: view.x, oy: view.y, value, clipToControl } );
}

/*
================
drawBase

The page's own art and labels. Inference: the master's label must stop
before the race icon, which a translated one would cross.
================
*/
function drawBase( info: InfoPage ) {
	const { frame, draw, view, page } = info, { x: ox, y: oy, copy } = view;
	for ( const id of BACKING_IDS ) draw.authoredChrome( frame, { node: authoredControl( page, id ), ox, oy } );
	draw.nativePage( frame, {
		layout: page,
		px: ox,
		py: oy,
		exclude: [ ...BACKING_IDS, LEADER_LABEL_ID, GRANT_PANEL_ID, ...(view.noticeOpen ? UNDER_NOTICE_IDS : []) ]
	} );
	const label = authoredControl( page, LEADER_LABEL_ID ), [x, y, , height] = label.rect;
	const width = authoredControl( page, LEADER_RACE_ID ).rect[0] - x - LEADER_LABEL_GAP;
	drawText( info, { ...label, rect: [ x, y, width, height ] }, copy( label.text ), true );
	draw.authoredImage( frame, { node: authoredControl( page, NOTICE_ID ), ox, oy, path: NOTICE_ART } );
	const notice = authoredControl( page, NOTICE_LABEL_ID );
	drawText( info, notice, copy( notice.text ) );
}

/*
================
drawListBacking

The heads and the empty rows, which stand there without a guild too.
================
*/
function drawListBacking( { frame, draw, view, page }: InfoPage ) {
	const { x: ox, y: oy, copy } = view;
	for ( const id of HEAD_IDS ) {
		const node = authoredControl( page, id );
		const key = id === GUILD_SORT_NAME ? guildNameColumnKey( view.list.nameMode ) : columnHeadKey( node.text );
		draw.authoredLabeledButton( frame, { node, ox, oy, id: "guild-sort:" + id, caption: copy( key ) } );
	}
	for ( let i = 0; i < GUILD_MEMBER_VISIBLE_ROWS; i++ ) {
		const y = oy + ROWS_Y + i * ROW_PITCH;
		draw.image( frame, { r: [ ox + ROWS_X, y, ROW_WIDTH, ROW_ART_HEIGHT ], path: EMPTY_ROW_ART } );
	}
}

/*
================
drawGuildLines

The guild's name, level, master, size and points, and its notice line,
which opens the reader.
================
*/
function drawGuildLines( info: InfoPage, guild: Guild ) {
	const { frame, view, page } = info, notice = authoredControl( page, NOTICE_ID );
	const [x, y, width, height] = authoredRect( notice, view.x, view.y );
	frame.controls.push( {
		id: "guild-notice-read",
		label: guild.subject,
		rect: [ x, y, width - NOTICE_EDIT_WIDTH, height ],
		kind: "button",
		disabled: !guild.contents
	} );
	const leader = guild.members.find( member => member.grade === 0 )?.name ?? "";
	drawText( info, authoredControl( page, NAME_ID ), guild.name );
	drawText( info, { ...authoredControl( page, LEVEL_ID ), color: GOLD }, String( guild.level ) );
	drawText( info, authoredControl( page, LEADER_ID ), leader );
	drawText( info, authoredControl( page, COUNT_ID ), guildMemberCountText( guild.members.length, guild.level ) );
	drawText( info, authoredControl( page, POINTS_ID ), String( guild.gp ) );
	const subject = guild.subject || view.copy( "UIIT_MSG_GUILD_COMMON_NOTEXIST" );
	drawText( info, { ...notice, client: NOTICE_TEXT_INSET }, subject );
}

/*
================
drawFirstCell

The member's name in its field, or the title or position fitted into the
column: "Deputy commander at fortress war" takes two lines there.
================
*/
function drawFirstCell( { frame, draw, view }: InfoPage, { member, ox, oy }: MemberRow, node: AuthoredControl ) {
	const value = guildMemberCaption( member, view.list.nameMode, view.copy ), [x, y, width, height] = TITLE_ROOM;
	const room: UiRect = [ ox + x, oy + y, width, height ];
	if ( value !== member.name && draw.fittedLabel( frame, { node, room, values: [ value ] } ) ) return;
	draw.authoredText( frame, { node, ox, oy, value } );
}

/*
================
drawMember

Control 13 is the grade column: the rank of the grade byte, never the
granted title (5F2ED0). All four texts take the row's colour for its grade
and state.
================
*/
function drawMember( info: InfoPage, row: MemberRow ) {
	const { frame, draw, view } = info, { slot, member, ox, oy } = row;
	const { copy } = view, selected = member.id === view.selected, rank = guildRankSymbol( member.grade );
	const color = guildMemberTextColor( member.grade, member.offline );
	const online = authoredControl( slot, SLOT_ONLINE_ID ), race = authoredControl( slot, SLOT_RACE_ID );
	const cells = [
		[ SLOT_LEVEL_ID, String( member.level ) ],
		[ SLOT_GRADE_ID, rank ? copy( rank ) : "" ],
		[ SLOT_DONATED_ID, String( member.donated ) ]
	] as const;
	if ( selected ) draw.image( frame, { r: [ ox, oy, ROW_WIDTH, ROW_ART_HEIGHT ], path: SELECTED_ROW_ART } );
	draw.nativePage( frame, { layout: slot, px: ox, py: oy, exclude: [ SLOT_ONLINE_ID, SLOT_RACE_ID ] } );
	drawFirstCell( info, row, { ...authoredControl( slot, SLOT_NAME_ID ), color } );
	for ( const [id, value] of cells ) {
		draw.authoredText( frame, { node: { ...authoredControl( slot, id ), color }, ox, oy, value } );
	}
	const onlineArt = online.texture.replace( "_off", member.offline ? "_off" : "_on" );
	const raceArt = race.texture.replace( "china", view.countries[member.model] === EUROPE ? "europe" : "china" );
	draw.authoredImage( frame, { node: online, ox, oy, path: onlineArt } );
	draw.authoredImage( frame, { node: race, ox, oy, path: raceArt } );
	frame.controls.push( {
		id: "social-member:" + member.id,
		label: member.name,
		rect: [ ox, oy, ROW_WIDTH, ROW_PITCH ],
		kind: "button",
		selected
	} );
}

/*
================
drawMembers

The scroll bar and the rows the list shows from offset on.
================
*/
function drawMembers( info: InfoPage, members: readonly GuildMember[], offset: number ) {
	const { frame, view } = info, slot = view.windows.ifguildmemberslot!;
	const [x, y, width] = authoredRect( authoredControl( info.page, LIST_ID ), view.x, view.y );
	const total = Math.max( GUILD_MEMBER_VISIBLE_ROWS, members.length ), first = Math.round( offset );
	const scroll = chatScrollbar(
		"guild-member",
		[ x + width - ARROW_SIZE, y + ARROW_SIZE, ARROW_SIZE, GUILD_MEMBER_SCROLL_TRACK ],
		total,
		GUILD_MEMBER_VISIBLE_ROWS,
		total - GUILD_MEMBER_VISIBLE_ROWS - offset,
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...scroll.paths );
	frame.quads.push( ...scroll.quads );
	frame.controls.push( ...scroll.controls );
	for ( const [i, member] of members.slice( first, first + GUILD_MEMBER_VISIBLE_ROWS ).entries() ) {
		drawMember( info, { slot, member, ox: x, oy: y + i * ROW_PITCH } );
	}
}

/*
================
drawListPlace

The notice reader, the rights panel or the members. The list's region is
registered first, so the controls on it win the click.
================
*/
function drawListPlace( info: InfoPage, members: readonly GuildMember[], offset: number ) {
	const { frame, draw, view, page } = info, { x, y, windows } = view;
	frame.controls.push( {
		id: "guild-list",
		label: view.copy( "UIIT_STT_GUILD_INFO" ),
		rect: authoredRect( authoredControl( page, LIST_ID ), x, y ),
		kind: "region"
	} );
	if ( view.noticeOpen ) {
		view.noticePanel( x + NOTICE_PANEL_X, y + PANEL_Y, NOTICE_PANEL_WIDTH, NOTICE_PANEL_HEIGHT );
		return;
	}
	if ( !view.grantOpen ) {
		drawMembers( info, members, offset );
		return;
	}
	drawGuildGrantPanel( frame, draw, {
		page: windows.ifguildgrantpower!,
		slot: windows.ifguildgrantpowerslot!,
		x: x + RIGHTS_PANEL_X,
		y: y + PANEL_Y,
		editable: view.self?.grade === 0,
		rows: view.grantRows(),
		rowCount: view.grantRowCount,
		rights: view.grantRights,
		copy: view.copy
	} );
}

/*
================
commandNode
================
*/
function commandNode( { view, page }: InfoPage, id: number ): AuthoredControl {
	const node = authoredControl( page, id );
	if ( id === TITLE_ID ) return { ...node, rect: TITLE_PLACE };
	return id === AUTHORITY_ID ? { ...node, text: guildAuthorityKey( view.self ) } : node;
}

/*
================
drawCommands

5E3090 mode 3 hides the commands beneath the rights panel; the notice
reader leaves those that stand outside the list.
================
*/
function drawCommands( info: InfoPage, guild: Guild ) {
	const { frame, draw, view } = info;
	const shown = view.noticeOpen ? COMMANDS.filter( ( [id] ) => id === DONATE_ID || id === NOTICE_EDIT_ID ) : COMMANDS;
	for ( const [id, command] of view.grantOpen ? [] : shown ) {
		const node = commandNode( info, id );
		draw.authoredLabeledButton( frame, {
			node,
			ox: view.x,
			oy: view.y,
			id: command,
			caption: view.copy( node.text ),
			disabled: !guildCommandAllowed( command, view.self, guild.level )
		} );
	}
}

/*
================
drawGuildInfoPage
================
*/
export function drawGuildInfoPage( frame: UiAuthoredFrame, draw: GuildInfoPaint, view: GuildInfoView ): number {
	const page = view.windows.ifguild!, info = { frame, draw, view, page }, { guild, list } = view;
	drawBase( info );
	if ( !view.grantOpen && !view.noticeOpen ) drawListBacking( info );
	if ( !guild ) {
		drawText( info, authoredControl( page, NAME_ID ), view.copy( "UIIT_STT_NO_GUILD" ) );
		return list.offset;
	}
	const members = sortedGuildMembers( guild.members, list.sort, list.descending );
	const offset = Math.max( 0, Math.min( members.length - GUILD_MEMBER_VISIBLE_ROWS, list.offset ) );
	drawGuildLines( info, guild );
	drawListPlace( info, members, offset );
	drawCommands( info, guild );
	return offset;
}
