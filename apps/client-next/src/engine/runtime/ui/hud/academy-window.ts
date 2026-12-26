/*
===========================================================================

academy-window.ts - draws the Academy page of the main popup

CIFApprenticeShip (resinfo ifapprenticeship.txt, its member rows
ifapprenticeshipslot.txt): the leader's line, two assistants, five
students, the notice's subject and the buttons. academy-hud.ts owns what
the buttons do; ui.ts opens the popup around the page and takes the clicks.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { type AcademyMember, academyRank, type AcademyState } from "@/engine/foundation/gameplay/academy";
import {
	type AuthoredControl,
	type AuthoredLayout,
	authoredPaintOrder,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { tooltipColor } from "@/engine/foundation/ui/tooltip-rows";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";
import { academyHonorBadge, academyIsLeader, academySlotAction } from "./academy-hud";

const ROOT = "Media/";
const NO_FACE = nativeImage( ROOT + "interface/party/pt_no_face.ddj" );
const SUBJECT_STRIP = nativeImage( ROOT + "interface/guild/gil_windo02_off.ddj" );

// AcademyMember.kind.
const LEADER = 0;
const ASSISTANT = 1;
const STUDENT = 2;
// academyRank of a full guardian.
const GUARDIAN = 7;
const RANK_KEYS = [
	"",
	"UIIT_STT_TC_FIRST_STUDENT",
	"UIIT_STT_TC_STUDENT",
	"UIIT_STT_TC_SECOND_STUDENT",
	"UIIT_STT_TC_THIRD_STUDENT",
	"UIIT_STT_TC_FIRST_GUARDIAN",
	"UIIT_STT_TC_SECOND_GUARDIAN",
	"UIIT_STT_TC_GUARDIAN"
] as const;

// Control ids of ifapprenticeship.txt.
const HONOR_BADGE = 15;
const INVITE = 20;
const MATCHING = 22;
const FIRST_ASSISTANT_SLOT = 30;
const FIRST_STUDENT_SLOT = 32;
const LEADER_NAME = 42;
const LEADER_LEVEL = 44;
const LEADER_RANK = 45;
const LEADER_STATUS = 46;
const DISMISS = 48;
const SUBJECT = 61;
// The notice's text page, opened by its own window.
const NOTICE_CONTENTS = 140;
// The leader's line, hidden without a leader.
const LEADER_NODES: readonly number[] = [
	14,
	HONOR_BADGE,
	41,
	LEADER_NAME,
	43,
	LEADER_LEVEL,
	LEADER_RANK,
	LEADER_STATUS
];
// Control ids of ifapprenticeshipslot.txt.
const SLOT_RANK_MARK = 10;
const SLOT_NAME = 11;
const SLOT_LEVEL = 13;
const SLOT_RANK_NAME = 14;
const SLOT_STATUS = 20;

const LEADER_NAME_COLOR = tooltipColor( 0xffffe194 );
const DISABLED_CAPTION_COLOR = tooltipColor( 0xff999999 );
// The subject's text starts right of its "Notice" label.
const SUBJECT_INSET = [ 70, 7, 0, 0 ] as const;

interface AcademyView {
	readonly page: AuthoredLayout;
	readonly slot: AuthoredLayout;
	readonly pane: UiRect;
	readonly camp: AcademyState | undefined;
}

/*
================
MemberRow

One member at its row's origin; button is its slot button's control id and
caption, null where the row has none.
================
*/
interface MemberRow {
	readonly member: AcademyMember;
	readonly rank: number;
	readonly button: { readonly id: string; readonly caption: string; } | null;
	readonly ox: number;
	readonly oy: number;
}

/*
================
drawLevel

Port-only, not native: the "80(80)" level runs past its 19-pixel field into
the free room, as a label does, instead of reading "8...".
================
*/
function drawLevel(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ node, ox, oy, member }: { node: AuthoredControl; ox: number; oy: number; member: AcademyMember; }
) {
	const value = member.entryLevel + "(" + member.level + ")";
	draw.authoredText( frame, { node, ox, oy, value, label: true } );
}

/*
================
drawMemberNode
================
*/
function drawMemberNode( frame: UiAuthoredFrame, draw: AuthoredControlPaint, node: AuthoredControl, row: MemberRow ) {
	const { member, rank, button, ox, oy } = row;
	if ( node.type === "CIFButton" ) {
		if ( button ) draw.authoredLabeledButton( frame, { node, ox, oy, ...button } );
		return;
	}
	draw.authoredChrome( frame, { node, ox, oy } );
	if ( node.id === SLOT_NAME ) draw.authoredText( frame, { node, ox, oy, value: member.name } );
	if ( node.id === SLOT_LEVEL ) drawLevel( frame, draw, { node, ox, oy, member } );
	if ( node.id === SLOT_STATUS && member.offline ) draw.authoredImage( frame, { node, ox, oy, path: NO_FACE } );
	if ( !rank ) return;
	if ( node.id === SLOT_RANK_NAME ) {
		draw.authoredText( frame, { node, ox, oy, value: frame.copy( RANK_KEYS[rank]! ) } );
	}
	if ( node.id === SLOT_RANK_MARK ) {
		const path = nativeImage( ROOT + "interface/ifcommon/com_icon_level_" + rank + ".ddj" );
		draw.authoredImage( frame, { node, ox, oy, path } );
	}
}

/*
================
drawMemberSlot

A row's plate, and its member when there is one.
================
*/
function drawMemberSlot(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ node, view, member }: { node: AuthoredControl; view: AcademyView; member: AcademyMember | undefined; }
) {
	const [ox, oy] = view.pane;
	draw.authoredImage( frame, { node, ox, oy } );
	if ( !member ) return;
	const action = academySlotAction( view.camp, member );
	const row: MemberRow = {
		member,
		rank: academyRank( member ),
		button: action && { id: "academy-slot-action:" + member.id, caption: frame.copy( action.labelKey ) },
		ox: ox + node.rect[0],
		oy: oy + node.rect[1]
	};
	for ( const child of authoredPaintOrder( view.slot ) ) drawMemberNode( frame, draw, child, row );
}

/*
================
drawSubject
================
*/
function drawSubject( frame: UiAuthoredFrame, draw: AuthoredControlPaint, node: AuthoredControl, view: AcademyView ) {
	const [ox, oy] = view.pane, camp = view.camp;
	draw.image( frame, { r: authoredRect( node, ox, oy ), path: SUBJECT_STRIP } );
	if ( !camp?.member ) return;
	const value = camp.subject || frame.copy( "UIIT_MSG_GUILD_COMMON_NOTEXIST" );
	draw.authoredText( frame, { node: { ...node, client: SUBJECT_INSET }, ox, oy, value } );
}

/*
================
pageButtonId
================
*/
function pageButtonId( id: number ): string {
	if ( id === MATCHING ) return "open-window:Academy Matching";
	if ( id === INVITE ) return "academy-invite";
	return id === DISMISS ? "academy-dismiss" : "academy-notice";
}

/*
================
drawPageButton

5C5EF0 enables Invite (20), Dismiss (48) and the notice button for the
academy's leader only.
================
*/
function drawPageButton(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	node: AuthoredControl,
	view: AcademyView
) {
	const [ox, oy] = view.pane, disabled = node.id !== MATCHING && !academyIsLeader( view.camp );
	draw.authoredLabeledButton( frame, {
		node: disabled ? { ...node, color: DISABLED_CAPTION_COLOR } : node,
		ox,
		oy,
		id: pageButtonId( node.id ),
		caption: frame.copy( node.id === DISMISS ? "UIIT_STT_PARTY_DISSOLVE" : node.text ),
		disabled
	} );
}

/*
================
drawLeaderNode
================
*/
function drawLeaderNode(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ node, view, leader }: { node: AuthoredControl; view: AcademyView; leader: AcademyMember; }
) {
	const [ox, oy] = view.pane;
	if ( node.id === LEADER_NAME ) {
		draw.authoredText( frame, { node: { ...node, color: LEADER_NAME_COLOR }, ox, oy, value: leader.name } );
	}
	if ( node.id === LEADER_LEVEL ) drawLevel( frame, draw, { node, ox, oy, member: leader } );
	if ( node.id === LEADER_RANK && academyRank( leader ) === GUARDIAN ) {
		draw.authoredText( frame, { node, ox, oy, value: frame.copy( RANK_KEYS[GUARDIAN] ) } );
	}
	if ( node.id === LEADER_STATUS && leader.offline ) draw.authoredImage( frame, { node, ox, oy, path: NO_FACE } );
}

/*
================
drawAcademyPage

Every control in native paint order, each with its live value.
================
*/
export function drawAcademyPage( frame: UiAuthoredFrame, draw: AuthoredControlPaint, view: AcademyView ) {
	const [ox, oy] = view.pane, camp = view.camp, members = camp?.members ?? [];
	const leader = camp?.member ? members.find( member => member.kind === LEADER ) : undefined;
	const assistants = members.filter( member => member.kind === ASSISTANT );
	const students = members.filter( member => member.kind === STUDENT );
	const badge = leader ? academyHonorBadge( camp?.evaluation ) : "";

	for ( const node of authoredPaintOrder( view.page ) ) {
		if ( node.id === NOTICE_CONTENTS || !leader && LEADER_NODES.includes( node.id ) ) continue;
		if ( node.id === HONOR_BADGE ) {
			if ( badge ) draw.authoredImage( frame, { node, ox, oy, path: nativeImage( ROOT + badge ) } );
		} else if ( node.type === "CIFApprenticeShipSlot" ) {
			const member = node.id < FIRST_STUDENT_SLOT ?
				assistants[node.id - FIRST_ASSISTANT_SLOT] :
				students[node.id - FIRST_STUDENT_SLOT];
			drawMemberSlot( frame, draw, { node, view, member } );
		} else if ( node.id === SUBJECT ) drawSubject( frame, draw, node, view );
		else if ( node.type === "CIFButton" ) drawPageButton( frame, draw, node, view );
		else {
			draw.authoredChrome( frame, { node, ox, oy } );
			if ( leader ) drawLeaderNode( frame, draw, { node, view, leader } );
		}
	}
}
