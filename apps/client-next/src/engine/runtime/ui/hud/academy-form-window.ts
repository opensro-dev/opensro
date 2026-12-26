/*
===========================================================================

academy-form-window.ts - draws the form that lists an Academy for matching

52A9F0 builds this CIFMessageBox branch from ifmessagebox's
MentorMatchRegister section: an invitation-kind radio pair (507/508), the
title edit (513, capped at 50 chars) and Confirm/Cancel (502/501) under the
MACHING_ENTER title. academy-form-hud.ts owns the choices.

===========================================================================
*/
import { ACADEMY_KIND_GUARDIAN, ACADEMY_KIND_STUDENT } from "@/engine/foundation/gameplay/academy";
import { type AuthoredControl, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { messageBox } from "@/engine/foundation/ui/message-box";
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { createAcademyFormHud } from "./academy-form-hud";

const WIDTH = 340;
const HEIGHT = 224;
const BUTTON_WIDTH = 76;
const BUTTON_HEIGHT = 24;

// The section's control ids in ifmessagebox.txt; its other nodes are chrome.
const FIRST = 501;
const CANCEL = 501;
const CONFIRM = 502;
const STUDENT = 507;
const GUARDIAN = 508;
const CAPTIONS: readonly number[] = [ 509, 510, 511, 512 ];
const TITLE_EDIT = 513;
const LAST = 513;
const DRAWN_HERE: readonly number[] = [ CANCEL, CONFIRM, STUDENT, GUARDIAN, ...CAPTIONS, TITLE_EDIT ];

/*
================
AcademyFormView

chrome draws the message box's frame, tile and caption.
================
*/
export interface AcademyFormView {
	readonly hud: ReturnType<typeof createAcademyFormHud>;
	readonly chrome: ( box: ReturnType<typeof messageBox>, caption: string ) => void;
	readonly edit: ( spec: { node: AuthoredControl; ox: number; oy: number; id: string; value: string; } ) => void;
}

/*
================
drawKind

One invitation kind's radio button. Its caption is a control of its own.
================
*/
function drawKind(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ node, ox, oy, recruit, chosen }: {
		node: AuthoredControl;
		ox: number;
		oy: number;
		recruit: number;
		chosen: number;
	}
) {
	const rect = authoredRect( node, ox, oy ), selected = recruit === chosen;
	const caption = recruit === ACADEMY_KIND_STUDENT ? "STUDENT" : "SECOND_GUARDIAN";
	draw.image( frame, { r: rect, path: tickBoxArt( "radio", selected ) } );
	frame.controls.push( {
		id: "academy-form-kind:" + recruit,
		label: frame.copy( `UIIT_STT_TC_${caption}_INVITATION` ),
		kind: "button",
		rect,
		selected
	} );
}

/*
================
drawAcademyForm
================
*/
export function drawAcademyForm(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ hud, chrome, edit }: AcademyFormView
) {
	const box = messageBox( frame.w, frame.h, WIDTH, HEIGHT ), [px, py] = box.frame, form = hud.form();
	const section = Object.fromEntries(
		Object.entries( frame.hud!.windows.ifmessagebox! ).filter( ( [, row] ) => row.id >= FIRST && row.id <= LAST )
	);
	const nodes = new Map( Object.values( section ).map( node => [ node.id, node ] ) );
	chrome( box, frame.copy( "UIIT_CTL_TC_MACHING_ENTER" ) );
	draw.nativePage( frame, { layout: section, px, py, exclude: DRAWN_HERE } );
	for ( const id of CAPTIONS ) {
		const node = nodes.get( id );
		if ( node ) draw.authoredText( frame, { node, ox: px, oy: py, value: frame.copy( node.text ) } );
	}
	const student = nodes.get( STUDENT ), guardian = nodes.get( GUARDIAN ), title = nodes.get( TITLE_EDIT );
	const kind = { ox: px, oy: py, chosen: form.recruit };
	if ( student ) drawKind( frame, draw, { ...kind, node: student, recruit: ACADEMY_KIND_STUDENT } );
	if ( guardian ) drawKind( frame, draw, { ...kind, node: guardian, recruit: ACADEMY_KIND_GUARDIAN } );
	if ( title ) edit( { node: title, ox: px, oy: py, id: "academy-form-detail", value: form.detail } );
	drawButton( frame, draw, {
		node: nodes.get( CONFIRM ),
		ox: px,
		oy: py,
		id: "confirm",
		disabled: !form.detail.length
	} );
	drawButton( frame, draw, { node: nodes.get( CANCEL ), ox: px, oy: py, id: "cancel", disabled: false } );
}

/*
================
drawButton
================
*/
function drawButton(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ node, ox, oy, id, disabled }: {
		node: AuthoredControl | undefined;
		ox: number;
		oy: number;
		id: "confirm" | "cancel";
		disabled: boolean;
	}
) {
	if ( !node ) return;
	draw.authoredLabeledButton( frame, {
		node: { ...node, rect: [ node.rect[0], node.rect[1], BUTTON_WIDTH, BUTTON_HEIGHT ] },
		ox,
		oy,
		id: "academy-form-" + id,
		caption: frame.copy( node.text ),
		disabled
	} );
}
