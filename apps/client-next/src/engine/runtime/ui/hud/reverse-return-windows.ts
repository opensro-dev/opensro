/*
===========================================================================

reverse-return-windows.ts - draws the reverse return scroll's three windows

The choice box (561D50 opens type 0x21 at 562251, and 6AD990's type 0x24
box is the same one: 52F460 runs 53259C for both), and the later client's
party window and user settings window its rows open (#3903).
reverse-return-hud.ts owns which one is up; this file owns nothing. Each is
modal: without flexible windows it replaces the frame's controls and blocks
the whole screen.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiControl, UiRect } from "@/engine/contracts/ui";
import { REVERSE_RETURN_LAST_DEATH, REVERSE_RETURN_LAST_RECALL } from "@/engine/foundation/gameplay/count-job";
import { reverseReturnButton, reverseReturnLayout } from "@/engine/foundation/ui/party-proposal";
import type { ResLayout } from "@/engine/foundation/ui/res-layout";
import type { MessageBoxPaint, UiAuthoredFrame, UiWindowMark } from "../frame/frame-contract";
import type { createReversePartyV1696Views } from "./reverse-party-v1696";
import type { createReverseReturnHud } from "./reverse-return-hud";

const CENTRED = { hAlign: 1, vAlign: 0 } as const;
// The control prefixes of the two items that raise the box.
const PREMIUM_BOX = "premium-reverse", SCROLL_BOX = "reverse-scroll";
const CLOSE_ID = "reverse-window-close";
// 5327AE captions id 201 UIO_COMMON_CTL_CANCEL; the port's text tables
// carry its English twin.
const CANCEL_TEXT = "UIIT_CTL_CANCEL";
const LAST_RETURN_TEXT = "UIIT_MSG_ITEM_USE_REVERSE_PORTAL_RETRUN_TO_LAST_RETURN";
const LAST_DEATH_TEXT = "UIIT_MSG_ITEM_USE_REVERSE_PORTAL_RETRUN_TO_LAST_DEATH";
const ENROLL_INTRO_TEXT = "UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION_INTRODUCTION";
const ENROLL_AGAIN_TEXT = "UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION_RE_CHECK";
// The user window's introduction starts this far above the question's line
// and runs down in lines this high.
const INTRO_RISE = 6, INTRO_LINE = 16;
// The user window always keeps two rows: enroll, then move or its absence.
const USER_ROWS = 2;
// A zone's text row is its region code with this suffix.
const ZONE_SUFFIX = "_01";

/*
================
ReverseReturnView

One frame of the windows. mapOffered adds the box's map row, later is the
v1.696 party window's layout once it arrived (null draws the message box),
and laterCopy reads that window's own words.
================
*/
export interface ReverseReturnView {
	readonly hud: ReturnType<typeof createReverseReturnHud>;
	readonly game: GameplayState | null | undefined;
	readonly mapOffered: boolean;
	readonly later: ResLayout | null;
	readonly laterParty: ReturnType<typeof createReversePartyV1696Views>;
	readonly laterCopy: ( key: string ) => string;
}

// A window being drawn: its box and the mark it was opened with.
interface OpenBox {
	readonly frame: UiAuthoredFrame;
	readonly draw: MessageBoxPaint;
	readonly mark: UiWindowMark;
	readonly box: ReturnType<typeof reverseReturnLayout>;
}

/*
================
beginModal
================
*/
function beginModal( frame: UiAuthoredFrame, draw: MessageBoxPaint ): UiWindowMark {
	if ( !frame.gameWindows ) frame.controls = [];
	const mark = draw.beginWindow( frame );
	if ( !frame.gameWindows ) frame.blocks.push( frame.full );
	return mark;
}

/*
================
openBox
================
*/
function openBox( frame: UiAuthoredFrame, draw: MessageBoxPaint, rows: number, title: string ): OpenBox {
	const mark = beginModal( frame, draw ), box = reverseReturnLayout( frame.w, frame.h, rows );
	draw.messageChrome( frame, box, frame.copy( title ) );
	return { frame, draw, mark, box };
}

/*
================
rowButton
================
*/
function rowButton( { frame, draw }: OpenBox, r: UiRect, id: string, caption: string ) {
	draw.authoredLabeledButton( frame, { node: reverseReturnButton( r ), ox: 0, oy: 0, id, caption } );
}

/*
================
line
================
*/
function line( { frame }: OpenBox, value: string, r: UiRect ) {
	frame.quads.push( ...frame.text.quads( value, r, frame.full, frame.white, CENTRED ) );
}

/*
================
choiceRows

The two native points, then the rows only the bag scroll's box grows: the
map when it is offered (port-only), the party while another member exists
(#4391: the later party window's show is state-gated, sub_E11F40, so an
empty member window is never offered) and the user window.
================
*/
function choiceRows( { hud, game, mapOffered }: ReverseReturnView, prefix: string ) {
	const rows = [
		{ id: prefix + ":" + REVERSE_RETURN_LAST_RECALL, text: LAST_RETURN_TEXT },
		{ id: prefix + ":" + REVERSE_RETURN_LAST_DEATH, text: LAST_DEATH_TEXT }
	];
	if ( !hud.active() ) return rows;
	if ( mapOffered ) {
		rows.push( { id: "reverse-scroll-map", text: "UIIT_CLT_REVERSE_RETRUN_SCROLL_TO_APPOINT_CHANGE" } );
	}
	if ( hud.partyOffered( game ) ) {
		rows.push( { id: "reverse-scroll-party", text: "UIIT_CLT_REVERSE_RETRUN_SCROLL_PARTY_MOVE" } );
	}
	rows.push( { id: "reverse-scroll-user", text: "UIIT_CLT_REVERSE_RETRUN_SCROLL_USER_APPOINT" } );
	return rows;
}

/*
================
drawChoice

53259C titles the box UIIT_STT_CONFIRM_BOX; 532611 puts the question in id 1.
================
*/
function drawChoice( frame: UiAuthoredFrame, draw: MessageBoxPaint, view: ReverseReturnView, prefix: string ) {
	const rows = choiceRows( view, prefix ), open = openBox( frame, draw, rows.length, "UIIT_STT_CONFIRM_BOX" );
	line( open, frame.copy( "UIIT_MSG_QUESTION_SILKMALL_ITEM_USE_REVERSE_PORTAL" ), open.box.question );
	for ( const [i, row] of rows.entries() ) rowButton( open, open.box.points[i]!, row.id, frame.copy( row.text ) );
	rowButton( open, open.box.refuse, prefix + "-cancel", frame.copy( CANCEL_TEXT ) );
	draw.endWindow( frame, open.mark, "premium-reverse-return" );
}

/*
================
drawLaterParty

Port-only, not native (v1.696 interface, #5118): the later party move
window (reverse-party-v1696.ts), centred and modal as the message box is.
================
*/
function drawLaterParty(
	frame: UiAuthoredFrame,
	view: ReverseReturnView,
	later: ResLayout,
	members: NonNullable<GameplayState["social"]>["members"]
) {
	const [, , width, height] = later.root.rect, hud = frame.hud;
	view.laterParty.view( later ).draw( frame, {
		x: Math.max( 0, Math.floor( (frame.w - width) / 2 ) ),
		y: Math.max( 0, Math.floor( (frame.h - height) / 2 ) ),
		copy: view.laterCopy,
		rows: members.map( member => ({
			gid: member.id,
			name: member.name,
			// The zone name the party matching window derives: the region
			// code's zone text by sector key.
			region: hud?.zones[(hud.regionCodes[String( member.region )] ?? "") + ZONE_SUFFIX] ?? "",
			leader: member.id === view.game?.social?.leader
		}) )
	} );
}

/*
================
drawParty

Later-native (#3903): the window the box's party row opens (v1.696
CNIFReversePortalParty, 0x2ca): one button per member but the player; the
member is the answer.
================
*/
function drawParty( frame: UiAuthoredFrame, draw: MessageBoxPaint, view: ReverseReturnView ) {
	const { game, later } = view, members = (game?.social?.members ?? []).filter( row => row.id !== game?.localGid );
	if ( later ) {
		const mark = beginModal( frame, draw );
		drawLaterParty( frame, view, later, members );
		draw.endWindow( frame, mark, "reverse-party" );
		return;
	}
	const open = openBox(
		frame,
		draw,
		Math.max( 1, members.length ),
		"UIIT_PAG_REVERSE_RETRUN_SCROLL_PARTY_MOVE"
	);
	for ( const [i, member] of members.entries() ) {
		rowButton( open, open.box.points[i]!, "reverse-party:" + member.id, member.name );
	}
	rowButton( open, open.box.refuse, CLOSE_ID, frame.copy( CANCEL_TEXT ) );
	draw.endWindow( frame, open.mark, "reverse-party" );
}

/*
================
userQuestion

The user window's words: what saving a location does, or the question
before it overwrites one.
================
*/
function userQuestion( open: OpenBox, again: boolean ) {
	const { frame, box } = open, [x, y, width] = box.question;
	if ( again ) {
		line( open, frame.copy( ENROLL_AGAIN_TEXT ), box.question );
		return;
	}
	for ( const [i, value] of frame.copy( ENROLL_INTRO_TEXT ).split( "\n" ).entries() ) {
		line( open, value, [ x, y - INTRO_RISE + i * INTRO_LINE, width, INTRO_LINE ] );
	}
}

/*
================
drawUser

Later-native (#3903): the user settings window the box's user row opens
(v1.696 CNIFReversePortalUserSave, 0x2cb). The later client splits enroll
and move into their own windows; this one panel carries both buttons, the
overwrite question and the no-location line.
================
*/
function drawUser( frame: UiAuthoredFrame, draw: MessageBoxPaint, { hud, game }: ReverseReturnView ) {
	const open = openBox( frame, draw, USER_ROWS, "UIIT_PAG_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION" );
	const enroll = open.box.points[0]!, move = open.box.points[1]!;
	userQuestion( open, hud.confirmEnroll() );
	rowButton(
		open,
		enroll,
		"reverse-user-enroll",
		frame.copy( "UIIT_CLT_REVERSE_RETRUN_SCROLL_USER_APPOINT_BUTTON" )
	);
	if ( game?.reverseUserPoint ) {
		rowButton( open, move, "reverse-user-move", frame.copy( "UIIT_CLT_REVERSE_RETRUN_SCROLL_USER_MOVE" ) );
	} else {
		line( open, frame.copy( "UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_MOVE_INTRODUCTION_1" ), move );
	}
	rowButton( open, open.box.refuse, CLOSE_ID, frame.copy( CANCEL_TEXT ) );
	draw.endWindow( frame, open.mark, "reverse-user" );
}

/*
================
drawReverseReturnWindows

Draws whichever window is up. Returns the frame's control list, which the
caller keeps as its own.
================
*/
export function drawReverseReturnWindows(
	frame: UiAuthoredFrame,
	draw: MessageBoxPaint,
	view: ReverseReturnView
): UiControl[] {
	const { hud, game } = view;
	if ( game?.reverseReturnChoice ) drawChoice( frame, draw, view, PREMIUM_BOX );
	else if ( hud.active() ) drawChoice( frame, draw, view, SCROLL_BOX );
	if ( hud.party() ) drawParty( frame, draw, view );
	if ( hud.user() ) drawUser( frame, draw, view );
	return frame.controls;
}
