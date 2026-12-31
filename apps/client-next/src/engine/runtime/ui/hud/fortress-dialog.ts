/*
===========================================================================

fortress-dialog.ts - the fortress questions with fields: production and tax

Four sections of the message box page (ifmessagebox), ten ids each, inside
the client's message frame. The smith and the trainer ask how many to make
(65C6D0 opens kind 0xC, MsgBoxMakeItem) or whether to cancel the order
(656CA0 opens kind 0xD, MsgBoxMakeItemCancel). The manager confirms a new tax
rate (665BA0 opens kind 0xA, MsgBoxTaxModify) or asks how much tax to take
(kind 0xB, MsgBoxTaxLevy). 52C870 modes 8 to 0xB fill them. The questions and
the typed text stay with ui.ts, which draws each box over the world.

===========================================================================
*/
import { type AuthoredControl, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { messageBox } from "@/engine/foundation/ui/message-box";
import { noticeText } from "@/engine/foundation/ui/notice-text";
import type { AuthoredWindowPaint, MessageBoxPaint, UiAuthoredFrame } from "../frame/frame-contract";

type Size = readonly [width: number, height: number];

export const FORTRESS_PRODUCTION_COUNT = "fortress-production-count";
export const FORTRESS_TAX_AMOUNT = "fortress-tax-amount";
// Client 52C870 mode 0xA: the count edit takes two characters.
const COUNT_LENGTH = 2;
// Client 52A7E0 caps the levy edit at 64 characters.
const AMOUNT_LENGTH = 64;
// Each question's ids start at a ten of the page.
const SECTION_IDS = 10;
const LEVY = 90;
const RATE = 100;
const MAKE = 110;
const CANCEL = 120;
// Client 665BA0 opens the tax boxes at these sizes.
const RATE_SIZE: Size = [ 292, 178 ];
const LEVY_SIZE: Size = [ 286, 151 ];
// The page's Create client (16,40,284,122) inside its frame.
const PRODUCTION_SIZE: Size = [ 316, 178 ];
const LEVY_EDIT = LEVY + 4;
const LEVY_NO = LEVY + 5;
const LEVY_YES = LEVY + 6;
const RATE_LINES = RATE + 4;
const PRODUCTION_TEXT = 4;
const PRODUCTION_EDIT = 6;
// The page gives its buttons no size of their own.
const BUTTON_WIDTH = 76;
const BUTTON_HEIGHT = 24;

/*
================
FortressDialogPaint
================
*/
export type FortressDialogPaint =
	& Pick<AuthoredWindowPaint, "nativePage" | "authoredText" | "authoredLabeledButton">
	& Pick<MessageBoxPaint, "messageChrome">;

/*
================
FortressDialogView

page is ifmessagebox. edit draws one of the page's text controls.
================
*/
interface FortressDialogView {
	readonly page: AuthoredLayout;
	readonly edit: (
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; value: string; maxLength: number; }
	) => void;
}

/*
================
ProductionQuestionView

making asks how many of item to make, with count as typed so far. Otherwise
count is what the running order makes, and the question is whether to cancel.
================
*/
export interface ProductionQuestionView extends FortressDialogView {
	readonly making: boolean;
	readonly item: string;
	readonly count: string;
}

/*
================
TaxQuestionView

A new rate for the named fortress, or the amount to take, as typed so far.
================
*/
export interface TaxQuestionView extends FortressDialogView {
	readonly fortress: string;
	readonly ask:
		| { readonly kind: "rate"; readonly from: number; readonly to: number; }
		| { readonly kind: "collect"; readonly amount: string; };
}

// An open box: its section of the page by control id, and its corner.
interface Box {
	readonly frame: UiAuthoredFrame;
	readonly draw: FortressDialogPaint;
	readonly nodes: ReadonlyMap<number, AuthoredControl>;
	readonly ox: number;
	readonly oy: number;
}

/*
================
openBox

The message frame with one section of the page. blank are the controls the
question fills in itself, its buttons among them.
================
*/
function openBox(
	frame: UiAuthoredFrame,
	draw: FortressDialogPaint,
	page: AuthoredLayout,
	{ first, size, blank }: { first: number; size: Size; blank: readonly number[]; }
): Box {
	const box = messageBox( frame.w, frame.h, ...size ), [ox, oy] = box.frame;
	const rows = Object.entries( page ).filter( ( [, row] ) => row.id >= first && row.id < first + SECTION_IDS );
	draw.messageChrome( frame, box, frame.copy( "UIIT_STT_CONFIRM_BOX" ) );
	draw.nativePage( frame, { layout: Object.fromEntries( rows ), px: ox, py: oy, exclude: blank } );
	return { frame, draw, nodes: new Map( rows.map( ( [, row] ) => [ row.id, row ] ) ), ox, oy };
}

/*
================
write
================
*/
function write( { frame, draw, nodes, ox, oy }: Box, id: number, value: string ) {
	draw.authoredText( frame, { node: nodes.get( id )!, ox, oy, value } );
}

/*
================
drawAnswer
================
*/
function drawAnswer( { frame, draw, nodes, ox, oy }: Box, node: number, id: string, disabled = false ) {
	const button = nodes.get( node )!, [x, y] = button.rect;
	draw.authoredLabeledButton( frame, {
		node: { ...button, rect: [ x, y, BUTTON_WIDTH, BUTTON_HEIGHT ] },
		ox,
		oy,
		id,
		caption: frame.copy( button.text ),
		disabled
	} );
}

/*
================
drawProductionQuestion
================
*/
export function drawProductionQuestion(
	frame: UiAuthoredFrame,
	draw: FortressDialogPaint,
	view: ProductionQuestionView
) {
	const { making, item, count } = view, first = making ? MAKE : CANCEL, no = first, yes = first + 1;
	const text = first + PRODUCTION_TEXT, edit = first + PRODUCTION_EDIT;
	const box = openBox( frame, draw, view.page, {
		first,
		size: PRODUCTION_SIZE,
		blank: [ no, yes, text, edit ]
	} );
	const question = making ? "UIIT_MSG_FORT_SMITH_PRODUCT_WINDOW" : "UIIT_MSG_FORT_SMITH_PRODUCT_CANCEL_WINDOW";
	write( box, text, frame.copy( question ).replace( "%s", () => item ) );
	// Client 52DC80 disables the cancel box's edit, so the order's count is text.
	if ( !making ) write( box, edit, count );
	else {
		view.edit( {
			node: box.nodes.get( edit )!,
			ox: box.ox,
			oy: box.oy,
			id: FORTRESS_PRODUCTION_COUNT,
			value: count,
			maxLength: COUNT_LENGTH
		} );
	}
	drawAnswer( box, yes, "fortress-production-yes", making && !Number( count ) );
	drawAnswer( box, no, "fortress-production-no" );
}

/*
================
drawRateQuestion

The fortress, its rate now and the new one, a line each.
================
*/
function drawRateQuestion( frame: UiAuthoredFrame, draw: FortressDialogPaint, view: TaxQuestionView, rates: number[] ) {
	const lines = [ view.fortress, ...rates.map( String ) ], no = RATE, yes = RATE + 1;
	// The page's own three lines are empty, so only the buttons are left out.
	const box = openBox( frame, draw, view.page, { first: RATE, size: RATE_SIZE, blank: [ no, yes ] } );
	for ( const [index, value] of lines.entries() ) {
		const key = "UIIT_MSG_FORT_MANAGER_TAXCHANGE_WINDOW" + (index + 1);
		write( box, RATE_LINES + index, noticeText( frame.copy, { key, value: 0, arguments: [ value ] } ) );
	}
	drawAnswer( box, yes, "fortress-tax-yes" );
	drawAnswer( box, no, "fortress-tax-no" );
}

/*
================
drawTaxQuestion
================
*/
export function drawTaxQuestion( frame: UiAuthoredFrame, draw: FortressDialogPaint, view: TaxQuestionView ) {
	const { ask } = view;
	if ( ask.kind === "rate" ) return drawRateQuestion( frame, draw, view, [ ask.from, ask.to ] );
	const box = openBox( frame, draw, view.page, {
		first: LEVY,
		size: LEVY_SIZE,
		blank: [ LEVY_EDIT, LEVY_NO, LEVY_YES ]
	} );
	view.edit( {
		node: box.nodes.get( LEVY_EDIT )!,
		ox: box.ox,
		oy: box.oy,
		id: FORTRESS_TAX_AMOUNT,
		value: ask.amount,
		maxLength: AMOUNT_LENGTH
	} );
	drawAnswer( box, LEVY_YES, "fortress-tax-yes", !ask.amount );
	drawAnswer( box, LEVY_NO, "fortress-tax-no" );
}
