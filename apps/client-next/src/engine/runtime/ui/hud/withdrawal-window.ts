/*
===========================================================================

withdrawal-window.ts - the rank-removal confirmation, drawn

One authored page (ifskillremovalbox) serves the withdrawal potion and the
NPC's resuscitation, which also costs gold and so shows the gold rows.
withdrawal.ts owns the choice and its quote; this file lays them out and
owns nothing. The window is modal: the skill page stays visible behind it.

===========================================================================
*/

import type { UiQuad } from "@/engine/contracts/ui";
import {
	type AuthoredControl,
	type AuthoredLayout,
	authoredPaintOrder,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { frameRing, nativeFrameParts } from "@/engine/foundation/ui/frame-ring";
import { messageBox } from "@/engine/foundation/ui/message-box";
import { MESSAGE_FRAME } from "@/engine/foundation/ui/party-proposal";
import { shortCaption } from "@/engine/foundation/ui/text-lines";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";
import {
	type createWithdrawalDialog,
	RESUSCITATION_CONFIRM_BUTTON_Y,
	RESUSCITATION_CONFIRM_FILL_HEIGHT,
	RESUSCITATION_CONFIRM_SIZE,
	WITHDRAWAL_CONFIRM_BUTTON_Y,
	WITHDRAWAL_CONFIRM_FILL_HEIGHT,
	WITHDRAWAL_CONFIRM_SIZE
} from "./withdrawal";

const FILL_INSET = 8;
const FILL_COLOR: UiQuad["color"] = [ 0.04, 0.035, 0.025, 0.96 ];
// The page's inner panel, whose height follows the box's.
const PANEL_ID = 5;
// The gold rows, which the potion's box leaves out.
const GOLD_IDS: readonly number[] = [ 12, 13, 32, 33, 34, 35 ];
const WITHDRAWAL_BOX = {
	size: WITHDRAWAL_CONFIRM_SIZE,
	fillHeight: WITHDRAWAL_CONFIRM_FILL_HEIGHT,
	buttonY: WITHDRAWAL_CONFIRM_BUTTON_Y
};
const RESUSCITATION_BOX = {
	size: RESUSCITATION_CONFIRM_SIZE,
	fillHeight: RESUSCITATION_CONFIRM_FILL_HEIGHT,
	buttonY: RESUSCITATION_CONFIRM_BUTTON_Y
};

/*
================
WithdrawalConfirmPaint
================
*/
export interface WithdrawalConfirmPaint extends AuthoredControlPaint {
	rect( frame: UiAuthoredFrame, spec: { r: UiQuad["rect"]; color: UiQuad["color"]; } ): void;
}

/*
================
WithdrawalConfirmView

name and icon are the chosen mastery's or skill's; gold is what the
character carries.
================
*/
export interface WithdrawalConfirmView {
	readonly page: AuthoredLayout;
	readonly quote: ReturnType<ReturnType<typeof createWithdrawalDialog>["read"]>;
	readonly name: string;
	readonly icon: string | null;
	readonly potionIcon: string | null;
	readonly gold: string;
}

// The page and the corner its controls are placed from.
interface Placed {
	readonly frame: UiAuthoredFrame;
	readonly draw: WithdrawalConfirmPaint;
	readonly page: AuthoredLayout;
	readonly ox: number;
	readonly oy: number;
}

/*
================
drawPage

The message box's fill and frame, then the page's own panels and labels. The
two gold rows' labels are short ones (port-only): each took two lines, and the
four stood as one block.
================
*/
function drawPage( at: Placed, [width, height]: readonly [number, number], fillHeight: number, gold: boolean ) {
	const { frame, draw, ox, oy } = at, parts = nativeFrameParts( MESSAGE_FRAME );
	draw.rect( frame, {
		r: [ ox + FILL_INSET, oy + FILL_INSET, width - 2 * FILL_INSET, height - 2 * FILL_INSET ],
		color: FILL_COLOR
	} );
	frame.paths.push( ...parts );
	frame.quads.push(
		...frameRing( [ ox, oy, width, height ], parts, parts.map( part => frame.resources.size( part ) ), frame.full )
	);
	for ( const authored of authoredPaintOrder( at.page ) ) {
		if ( authored.type === "CIFButton" || !gold && GOLD_IDS.includes( authored.id ) ) continue;
		const [x, y, w] = authored.rect;
		const node = authored.id === PANEL_ID ? { ...authored, rect: [ x, y, w, fillHeight ] as const } : authored;
		// The words are drawn below; the chrome would draw them a first time.
		draw.authoredChrome( frame, { node: { ...node, text: "" }, ox, oy } );
		if ( !node.text ) continue;
		const words = frame.copy( node.text );
		draw.authoredText( frame, {
			node,
			ox,
			oy,
			value: GOLD_IDS.includes( node.id ) ? shortCaption( words ) : words
		} );
	}
}

/*
================
drawQuote

What the chosen ranks give back and what removing them costs.
================
*/
function drawQuote( at: Placed, view: WithdrawalConfirmView ) {
	const { frame, draw, page, ox, oy } = at, { quote } = view, row = quote.choice;
	if ( !row ) return;
	const write = ( node: AuthoredControl, value: string ) => draw.authoredText( frame, { node, ox, oy, value } );
	const caption = row.kind === "mastery-withdraw" ?
		"UIIT_STT_CIRCULATION_WITHDRAW_MASTERY_WND" :
		"UIIT_STT_CIRCULATION_WITHDRAW_SKILL_WND";
	const [width, height] = quote.resuscitation ? RESUSCITATION_CONFIRM_SIZE : WITHDRAWAL_CONFIRM_SIZE;
	frame.quads.push(
		...frame.text.quads(
			frame.copy( caption ),
			messageBox( frame.w, frame.h, width, height, [ ox, oy ] ).title,
			frame.full,
			frame.white,
			{ hAlign: 1, vAlign: 0 }
		)
	);
	write( page.GDR_SKLRB_SKILLNAME!, view.name );
	write( page.GDR_SKLRB_CURRENTLEVEL!, `Lv ${row.level}` );
	write( page.GDR_SKLRB_TARGETLEVEL!, `Lv ${row.rank}` );
	write( page.GDR_SKLRB_WITHDRAWED_LEVEL!, String( quote.amount ) );
	write( page.GDR_SKLRB_TOTALPOINT!, String( row.refund ) );
	if ( quote.resuscitation ) {
		write( page.GDR_SKLRB_CURRENTMONEY!, BigInt( view.gold ).toLocaleString( "en-US" ) );
		write( page.GDR_SKLRB_NEEDMONEY!, quote.gold.toLocaleString( "en-US" ) );
	}
	write(
		page.GDR_SKLRB_WITHDRAW_POTION!,
		`${quote.potion?.name ?? ""} ${quote.quantity} ${frame.copy( "UIIT_STT_UNIT" )}`
	);
	if ( view.icon ) {
		draw.image( frame, { r: authoredRect( page.GDR_SKLRB_SKILLICON!, ox, oy ), path: view.icon } );
	}
	if ( view.potionIcon ) {
		draw.image( frame, { r: authoredRect( page.GDR_SKLRB_WITHDRAWICON!, ox, oy ), path: view.potionIcon } );
	}
}

/*
================
drawChoices

One rank less, one rank back, and the two answers. OK stays off until the
quote is a command the server would take.
================
*/
function drawChoices( at: Placed, quote: WithdrawalConfirmView["quote"], buttonY: number ) {
	const { frame, draw, page, ox, oy } = at;
	draw.authoredButton( frame, {
		node: page.GDR_SKLRB_BTN_DOWNGRADE!,
		ox,
		oy,
		id: "withdrawal-decrease",
		label: frame.copy( "UIIT_STT_CIRCULATION_WITHDRAW_LEV" ),
		disabled: quote.amount >= quote.maximum
	} );
	draw.authoredButton( frame, {
		node: page.GDR_SKLRB_BTN_RECOVER!,
		ox,
		oy,
		id: "withdrawal-recover",
		label: frame.copy( "UIIT_STT_CIRCULATION_CANCEL_WITHDRAW" ),
		disabled: quote.amount === 0
	} );
	const answer = ( authored: AuthoredControl, id: string, disabled: boolean ) => {
		const [x, , w, h] = authored.rect;
		const node = { ...authored, rect: [ x, buttonY, w, h ] as const };
		draw.authoredLabeledButton( frame, { node, ox, oy, id, caption: frame.copy( node.text ), disabled } );
	};
	answer( page.GDR_SKLRB_BTN_OK!, "withdrawal-confirm", !quote.command );
	answer( page.GDR_SKLRB_BTN_CANCEL!, "withdrawal-cancel", false );
}

/*
================
drawWithdrawalConfirm

Returns the frame's controls: the fixed layout starts a new list, so that
nothing behind the box answers.
================
*/
export function drawWithdrawalConfirm(
	frame: UiAuthoredFrame,
	draw: WithdrawalConfirmPaint,
	view: WithdrawalConfirmView
) {
	const { quote, page } = view, box = quote.resuscitation ? RESUSCITATION_BOX : WITHDRAWAL_BOX;
	if ( !frame.gameWindows ) frame.controls = [];
	const mark = draw.beginWindow( frame );
	if ( !frame.gameWindows ) frame.blocks.push( frame.full );
	const at: Placed = {
		frame,
		draw,
		page,
		ox: Math.floor( (frame.w - box.size[0]) / 2 ),
		oy: Math.floor( (frame.h - box.size[1]) / 2 )
	};
	drawPage( at, box.size, box.fillHeight, quote.resuscitation );
	drawQuote( at, view );
	drawChoices( at, quote, box.buttonY );
	draw.endWindow( frame, mark, "withdrawal-confirm" );
	return frame.controls;
}
