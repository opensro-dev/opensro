/*
===========================================================================

guild-manager-dialog.ts - the guild manager's boxes

The release vote (CIFGuildMasterElection, 5F0940), the list of possible new
masters (5F25F0) and the level-up window (CIFGuildLevelUp, 5EF9A0) are
authored pages. Everything else the manager asks is a question in the message
frame. guild-manager-hud.ts holds what is open, chosen and scrolled; ui.ts
draws each box over the world.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import {
	GUILD_LIST_ROWS,
	GUILD_LIST_TRAVEL,
	GUILD_MAX_LEVEL,
	guildLevelUpPrice
} from "@/engine/foundation/gameplay/guild-manager";
import { type AuthoredControl, type AuthoredLayout, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { noticeText } from "@/engine/foundation/ui/notice-text";
import {
	GUILD_MESSAGE_LINE,
	GUILD_MESSAGE_SECOND_TOP,
	guildProposalLayout,
	guildQuestionLayout
} from "@/engine/foundation/ui/party-proposal";
import { shortCaption, textLines } from "@/engine/foundation/ui/text-lines";
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import type {
	AuthoredControlPaint,
	MessageBoxPaint,
	UiAuthoredFrame,
	WindowButtonPaint
} from "../frame/frame-contract";

const YES = "guild-manager-yes";
const NO = "guild-manager-no";
// Room between a grown question's last line and its buttons.
const BODY_GAP = 6;
const CENTERED = { hAlign: 1, vAlign: 0 } as const;
const MINUTE_MS = 60000;

// Both lists' pages: OK, Cancel, and their seven rows from this id up.
const LIST_OK = 11;
const LIST_CANCEL = 12;
const LIST_FIRST_ROW = 31;
// A row's page: its check box, the name and what stands behind it. The tick's
// picture is larger than the authored box.
const ROW_TICK = 10;
const ROW_FIRST_TEXT = 11;
const ROW_HEIGHT = 23;
const TICK_SIZE = 16;
const SCROLL_Y = 80;
const SCROLL_WIDTH = 16;
const TITLE_X = 10;
const TITLE_Y = 12;
const TITLE_LESS_WIDTH = 21;
const TITLE_HEIGHT = 14;

const VOTE_REMAINING = 14;
const VOTE_ROW_WIDTH = 221;
const VOTE_SCROLL_X = 239;
const VOTE_HEADS: readonly number[] = [ 22, 23, 24 ];
const TRANSFER_ROW_WIDTH = 196;
const TRANSFER_SCROLL_X = 214;

// The level-up page's controls, by id. Its texts are all filled here.
const LEVEL_FILLED: readonly number[] = [ 2, 3, 4, 5, 6, 7, 8, 9, 10, 49 ];
const LEVEL_OK = 2;
const LEVEL_CANCEL = 3;
const LEVEL_NAME = 5;
const LEVEL_NOW = 6;
const LEVEL_NEXT = 7;
const LEVEL_POINTS = 8;
const LEVEL_GOLD = 9;
const LEVEL_QUESTION = 10;
const LEVEL_MARK = nativeImage( "Media/interface/guild/gil_mark01.ddj" );
const LEVEL_MARK_Y = 43;
const LEVEL_MARK_SIZE = 16;
const LEVEL_MARK_GAP = 18;
const LEVEL_NAME_MAX = 180;
const LEVEL_NOW_GAP = 20;
const LEVEL_NOW_Y = 45;
const LEVEL_NOW_WIDTH = 63;
const LEVEL_NOW_HEIGHT = 15;
// The inner edge of the page's frame.
const LEVEL_RIGHT = 342;

// A question's second text: its margins in the box and how much is shown.
const BODY_INSET = 12;
const BODY_LINES = 2;
const LINE_HEIGHT = 12;

/*
================
GuildManagerPaint
================
*/
export type GuildManagerPaint =
	& AuthoredControlPaint
	& Pick<MessageBoxPaint, "messageChrome">
	& Pick<WindowButtonPaint, "button">;

interface Member {
	readonly id: number;
	readonly name: string;
}

/*
================
GuildElectionView

page is ifguildmasterelection, slot one candidate's row. option is the ticked
candidate's place in the list, offset the first one shown.
================
*/
export interface GuildElectionView {
	readonly root: AuthoredControl;
	readonly page: AuthoredLayout;
	readonly slot: AuthoredLayout;
	readonly remainingMs: number;
	readonly candidates: readonly { readonly id: number; readonly ballots: number; }[];
	readonly members: readonly Member[];
	readonly option: number | null;
	readonly offset: number;
}

/*
================
GuildTransferView

page is ifguildmasterleave. chosen is the chosen member's id.
================
*/
export interface GuildTransferView {
	readonly root: AuthoredControl;
	readonly page: AuthoredLayout;
	readonly slot: AuthoredLayout;
	readonly members: readonly Member[];
	readonly chosen: number | undefined;
	readonly offset: number;
}

/*
================
GuildLevelUpView
================
*/
export interface GuildLevelUpView {
	readonly root: AuthoredControl;
	readonly page: AuthoredLayout;
	readonly name: string;
	readonly level: number;
}

// An open page and its corner.
interface Page {
	readonly frame: UiAuthoredFrame;
	readonly draw: GuildManagerPaint;
	readonly page: AuthoredLayout;
	readonly ox: number;
	readonly oy: number;
	readonly width: number;
}

// One row: its control's id and its texts, the name first.
interface ListRow {
	readonly id: string;
	readonly texts: readonly string[];
	readonly selected: boolean;
}

// One of the two member lists. rowAt builds the row at a place in the whole
// list of count; only the rows on show are asked for.
interface MemberList {
	readonly id: "guild-election" | "guild-transfer";
	readonly slot: AuthoredLayout;
	readonly count: number;
	readonly rowAt: ( index: number ) => ListRow;
	readonly offset: number;
	readonly rowWidth: number;
	readonly scrollX: number;
}

/*
================
byId
================
*/
function byId( page: AuthoredLayout, id: number ): AuthoredControl {
	return Object.values( page ).find( node => node.id === id )!;
}

/*
================
openPage

A page in its frame, centred. filled are the controls drawn by themselves.
================
*/
function openPage(
	frame: UiAuthoredFrame,
	draw: GuildManagerPaint,
	{ root, page, filled }: { root: AuthoredControl; page: AuthoredLayout; filled: readonly number[]; }
): Page {
	const [, , width, height] = root.rect;
	const ox = Math.max( 0, (frame.w - width) / 2 ), oy = Math.max( 0, (frame.h - height) / 2 );
	draw.authoredChrome( frame, { node: { ...root, type: "CIFFrame", rect: [ 0, 0, width, height ] }, ox, oy } );
	draw.nativePage( frame, { layout: page, px: ox, py: oy, exclude: filled } );
	return { frame, draw, page, ox, oy, width };
}

/*
================
write
================
*/
function write( { frame, draw, ox, oy }: Page, node: AuthoredControl, value: string ) {
	draw.authoredText( frame, { node, ox, oy, value, clipToControl: true } );
}

/*
================
drawTitle
================
*/
function drawTitle( { frame, ox, oy, width }: Page, key: string ) {
	const at: UiRect = [ ox + TITLE_X, oy + TITLE_Y, width - TITLE_LESS_WIDTH, TITLE_HEIGHT ];
	frame.quads.push( ...frame.text.quads( frame.copy( key ), at, frame.full, frame.white, CENTERED ) );
}

/*
================
drawAnswer
================
*/
function drawAnswer( { frame, draw, page, ox, oy }: Page, node: number, id: string, disabled = false ) {
	const button = byId( page, node );
	draw.authoredLabeledButton( frame, { node: button, ox, oy, id, caption: frame.copy( button.text ), disabled } );
}

/*
================
drawList

The rows from offset on and the scroll bar, which rests while all fit.
================
*/
function drawList( { frame, draw, page, ox, oy }: Page, list: MemberList ) {
	const { count, slot, offset, rowWidth } = list, box = byId( slot, ROW_TICK );
	for ( let line = 0; line < Math.min( GUILD_LIST_ROWS, count - offset ); line++ ) {
		const row = list.rowAt( offset + line );
		const [left, top] = byId( page, LIST_FIRST_ROW + line ).rect, x = ox + left, y = oy + top;
		draw.nativePage( frame, { layout: slot, px: x, py: y } );
		draw.authoredImage( frame, { node: box, ox: x, oy: y } );
		if ( row.selected ) {
			draw.image( frame, {
				r: [ x + box.rect[0], y + box.rect[1], TICK_SIZE, TICK_SIZE ],
				path: tickBoxArt( "check", true )
			} );
		}
		for ( const [column, value] of row.texts.entries() ) {
			const node = byId( slot, ROW_FIRST_TEXT + column );
			draw.authoredText( frame, { node, ox: x, oy: y, value, clipToControl: true } );
		}
		frame.controls.push( {
			id: row.id,
			label: row.texts[0]!,
			rect: [ x, y, rowWidth, ROW_HEIGHT ],
			kind: "button",
			selected: row.selected
		} );
	}
	const below = Math.max( 0, count - GUILD_LIST_ROWS - offset ), disabled = count <= GUILD_LIST_ROWS;
	const scroll = chatScrollbar(
		list.id,
		[ ox + list.scrollX, oy + SCROLL_Y, SCROLL_WIDTH, GUILD_LIST_TRAVEL ],
		count,
		GUILD_LIST_ROWS,
		below,
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...scroll.paths );
	frame.quads.push( ...scroll.quads );
	frame.controls.push( ...scroll.controls.map( control => ({ ...control, disabled }) ) );
}

/*
================
drawGuildElection

5F0940 creates seven rows; 5F0F30 fills one per candidate 0xB332 brought, with
its name and ballots. OK waits for a ticked candidate (5EFF00).
================
*/
export function drawGuildElection( frame: UiAuthoredFrame, draw: GuildManagerPaint, view: GuildElectionView ) {
	const { root, page, slot, candidates, members, option, offset } = view;
	const at = openPage( frame, draw, {
		root,
		page,
		filled: [ LIST_OK, LIST_CANCEL, VOTE_REMAINING, ...VOTE_HEADS ]
	} );
	for ( const id of VOTE_HEADS ) {
		const node = byId( page, id );
		draw.authoredImage( frame, { node, ox: at.ox, oy: at.oy } );
		// Port-only: "Recommend" was cut to "Reco..." on its 44 pixels.
		write( at, node, shortCaption( frame.copy( node.text ) ) );
	}
	drawTitle( at, "UIIT_CTL_MRELEASE_PROGRESSWINDOW" );
	// 5F0130 formats integer milliseconds / 60000 with "%d%s".
	const minutes = Math.floor( Math.max( 0, view.remainingMs ) / MINUTE_MS );
	const remaining = minutes + frame.copy( "PARAM_MINUTE" ), clock = byId( page, VOTE_REMAINING );
	write( at, clock, remaining );
	frame.controls.push( {
		id: "guild-election-remaining",
		label: remaining,
		rect: authoredRect( clock, at.ox, at.oy ),
		kind: "region"
	} );
	drawList( at, {
		id: "guild-election",
		slot,
		count: candidates.length,
		rowAt: index => {
			const { id, ballots } = candidates[index]!;
			return {
				id: "guild-election-pick:" + index,
				texts: [ members.find( m => m.id === id )?.name ?? "", String( ballots ) ],
				selected: index === option
			};
		},
		offset,
		rowWidth: VOTE_ROW_WIDTH,
		scrollX: VOTE_SCROLL_X
	} );
	drawAnswer( at, LIST_OK, YES, option === null );
	drawAnswer( at, LIST_CANCEL, NO );
}

/*
================
drawGuildTransfer

5F2390 leaves the current master out, so members are the others.
================
*/
export function drawGuildTransfer( frame: UiAuthoredFrame, draw: GuildManagerPaint, view: GuildTransferView ) {
	const { root, page, slot, members, chosen, offset } = view;
	const at = openPage( frame, draw, { root, page, filled: [ LIST_OK, LIST_CANCEL ] } );
	drawTitle( at, "UIIT_STT_MLEAVE_WINDOWS" );
	drawList( at, {
		id: "guild-transfer",
		slot,
		count: members.length,
		rowAt: index => {
			const { id, name } = members[index]!;
			return { id: "guild-transfer-member:" + id, texts: [ name ], selected: id === chosen };
		},
		offset,
		rowWidth: TRANSFER_ROW_WIDTH,
		scrollX: TRANSFER_SCROLL_X
	} );
	drawAnswer( at, LIST_OK, YES, !members.some( member => member.id === chosen ) );
	drawAnswer( at, LIST_CANCEL, NO );
}

/*
================
drawGuildLevelUp

The guild's name stands centred between its mark and its level. The longer
lines may run to the frame's inner edge, for translations longer than the
original's (inference).
================
*/
export function drawGuildLevelUp( frame: UiAuthoredFrame, draw: GuildManagerPaint, view: GuildLevelUpView ) {
	const { root, page, name, level } = view, { copy, text } = frame;
	const at = openPage( frame, draw, { root, page, filled: LEVEL_FILLED } ), { ox, oy } = at;
	const say = ( key: string, ...args: string[] ) => noticeText( copy, { key, value: 0, arguments: args } );
	const half = Math.min( LEVEL_NAME_MAX, text.run( name ).width ) / 2, center = at.width / 2;
	const next = String( Math.min( GUILD_MAX_LEVEL, level + 1 ) ), price = guildLevelUpPrice( level );
	draw.image( frame, {
		r: [ ox + center - half - LEVEL_MARK_GAP, oy + LEVEL_MARK_Y, LEVEL_MARK_SIZE, LEVEL_MARK_SIZE ],
		path: LEVEL_MARK
	} );
	write( at, byId( page, LEVEL_NAME ), name );
	write( at, {
		...byId( page, LEVEL_NOW ),
		rect: [ center + half + LEVEL_NOW_GAP, LEVEL_NOW_Y, LEVEL_NOW_WIDTH, LEVEL_NOW_HEIGHT ]
	}, say( "UIIT_STT_LV_LEVEL", String( level ) ) );
	write( at, byId( page, LEVEL_NEXT ), say( "UIIT_MSG_GUILD_LEVEL_UP_CONDITION", next ) );
	const wide = ( id: number, value: string ) => {
		const node = byId( page, id ), [x, y, , height] = node.rect;
		write( at, { ...node, rect: [ x, y, LEVEL_RIGHT - x, height ] }, value );
	};
	wide(
		LEVEL_POINTS,
		price ? copy( "UIIT_STT_NEED_GP" ) + " :  " + price.gp + " GP" : copy( "UIIT_MSG_ERROR_GUILD_LEVEL_UP_FULL" )
	);
	wide(
		LEVEL_GOLD,
		price ? copy( "UIIT_STT_CIRCULATION_NEEDMONEY" ) + " :  " + price.gold + " " + copy( "UIIT_STT_GOLD" ) : ""
	);
	wide( LEVEL_QUESTION, say( "UIIT_MSG_QUESTION_GUILD_LEVEL_UP", name, next ) );
	drawAnswer( at, LEVEL_OK, YES );
	drawAnswer( at, LEVEL_CANCEL, NO );
}

/*
================
guildManagerQuestion

A question's two texts by what is asked. The guild's name and the amount are
named in them. 52F460 cases 0x10 and 0x11 word the two about founding one.
================
*/
export function guildManagerQuestion(
	copy: ( key: string ) => string,
	{ kind, value, text }: { kind: string; value: number; text?: string; }
): readonly [string, string] {
	const say = ( key: string, argument: string ) => noticeText( copy, { key, value: 0, arguments: [ argument ] } );
	switch ( kind ) {
		case "dissolve":
			return [ copy( "UIIT_MSG_GUILD_BREAK_CONFIRM" ), copy( "UIIT_MSG_GUILD_BREAK_ANOTHER_EXPLAIN" ) ];
		case "secede":
			return [ copy( "UIIT_MSG_GUILD_SECESSION_CONFIRM" ), "" ];
		case "release":
			return [ copy( "UIIT_MSG_MRELEASE_CONFIRM" ), "" ];
		case "compensation":
			return [
				say( "UIIT_CTL_GUILDWAR_COMPENSATION_01", String( value ) ),
				copy( "UIIT_CTL_GUILDWAR_COMPENSATION_02" )
			];
		case "create-name":
			return [ say( "UIIT_MSG_GUILD_QUESTION_NAME_CONFIRM", text ?? "" ), "" ];
		default:
			return [
				say( "UIIT_MSG_GUILD_QUESTION_CREATE", text ?? "" ),
				copy( "UIIT_MSG_GUILD_QUESTION_CREATE_CONFIRM" )
			];
	}
}

/*
================
drawGuildQuestion

Both texts wrap inside the frame (inference: long translations ran out of it
and over the menu behind). When either takes more than a line the box grows
as CIFSimpleMessageBox_ResizeToText (52BCF0) grows it, and what is below moves
down.
================
*/
export function drawGuildQuestion(
	frame: UiAuthoredFrame,
	draw: GuildManagerPaint,
	[first, second]: readonly [string, string]
) {
	const { text, full, white, copy } = frame, small = guildProposalLayout( frame.w, frame.h );
	const measure = ( value: string ) => text.run( value ).width, lines = textLines( first, small.name[2], measure );
	const bodyWidth = small.frame[2] - 2 * BODY_INSET;
	const bodyLines = textLines( second, bodyWidth, measure ).slice( 0, BODY_LINES );
	const more = (lines.length - 1) * GUILD_MESSAGE_LINE, below = Math.max( 0, bodyLines.length - 1 );
	const rest = second ? GUILD_MESSAGE_SECOND_TOP + GUILD_MESSAGE_LINE + BODY_GAP : 0;
	const box = more || below ?
		guildQuestionLayout( frame.w, frame.h, more + GUILD_MESSAGE_LINE + rest, false ) :
		small;
	const [x, y, width] = box.name, [left] = box.frame;
	draw.messageChrome( frame, box, copy( "UIIT_STT_CONFIRM_BOX" ) );
	for ( const [index, line] of lines.entries() ) {
		const at: UiRect = [ x, y + index * GUILD_MESSAGE_LINE, width, LINE_HEIGHT ];
		frame.quads.push( ...text.quads( line, at, full, white, CENTERED ) );
	}
	const body: UiRect = [
		left + BODY_INSET,
		y + GUILD_MESSAGE_SECOND_TOP + more,
		bodyWidth,
		BODY_LINES * GUILD_MESSAGE_LINE
	];
	for ( const [index, line] of bodyLines.entries() ) {
		const at: UiRect = [ body[0], body[1] + index * GUILD_MESSAGE_LINE, body[2], GUILD_MESSAGE_LINE ];
		frame.quads.push( ...text.quads( line, at, body, white, CENTERED ) );
	}
	for ( const [id, key, at] of [ [ YES, "UIIT_CTL_YES", box.accept ], [ NO, "UIIT_CTL_NO", box.refuse ] ] as const ) {
		draw.button( frame, { id, value: copy( key ), x: at[0], y: at[1], width: at[2] } );
	}
}
