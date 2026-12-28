/*
===========================================================================

mall-phone-dialog.ts - the phone Item Mall's questions

Port-only, not native: the points to spend, one item's purchase and the
question before the basket or the worn goods change. Each covers the mall
below its balances and keeps its answers at the bottom of the screen.

===========================================================================
*/
import type { MallOffer, MallState } from "@/engine/contracts/item-mall";
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { mallTitle } from "@/engine/foundation/ui/commerce-tooltip";
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import { mallCurrencyRows, mallPurchaseOutcomeText, mallQuestionLayout } from "@/engine/foundation/ui/item-mall-layout";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import { MESSAGE_FRAME, MESSAGE_TILE, partyProposalAssets } from "@/engine/foundation/ui/party-proposal";
import {
	GAP,
	halves,
	MARGIN,
	type PhoneMallPage,
	type PhoneMallPen,
	type PhoneMallState,
	TOUCH
} from "./mall-phone-pen";

// The box: below the balances, its first line this far in.
const BOX_TOP = 80, TITLE_Y = 88, LINE_HEIGHT = 32;
const TILE = nativeImage( MESSAGE_TILE );
const RING = frameParts().map( part => nativeImage( MESSAGE_FRAME + part + ".ddj" ) );
// The rows of each question, from its title.
const LINE_2 = 36, LINE_3 = 72;
const POINT_FIELD_Y = 76, POINT_ANSWER_Y = 124;
const PRICE_HEIGHT = 40, QUANTITY_Y = 80, USE_POINTS_Y = 124;
const QUESTION_POINTS_Y = 108;
// What a purchase leads to stands above its answers.
const OUTCOME_RISE = 40;
const POINT_DIGITS = 10, QUANTITY_DIGITS = 5;
const USE_POINTS = "UIIT_STT_SILKMALL_USE_POINT", CONFIRM = "UIIT_CTL_CONFIRM", CANCEL = "UIIT_CTL_CANCEL";

/*
================
line

A row across the window, y below the title.
================
*/
function line( { frame }: PhoneMallPen, y: number, height = LINE_HEIGHT ): UiRect {
	return [ MARGIN, TITLE_Y + y, frame.w - MARGIN * 2, height ];
}

/*
================
answersTop
================
*/
function answersTop( { frame }: PhoneMallPen ) {
	return frame.h - TOUCH - MARGIN;
}

/*
================
drawBox
================
*/
function drawBox( { frame }: PhoneMallPen ) {
	const { quads, resources, full } = frame;
	const box: UiRect = [ MARGIN, BOX_TOP, frame.w - MARGIN * 2, frame.h - BOX_TOP - MARGIN ];
	frame.paths.push( ...partyProposalAssets() );
	quads.push( ...normalTile( box, TILE, resources.size( TILE ), full ) );
	quads.push( ...frameRing( box, RING, RING.map( path => resources.size( path ) ), full ) );
}

/*
================
drawPoints

How many Mall points a purchase spends.
================
*/
function drawPoints( pen: PhoneMallPen, { game, state, busy }: PhoneMallPage ) {
	pen.text( pen.copy( USE_POINTS ), line( pen, 0 ) );
	pen.text( `Available ${game.itemMall?.points ?? 0} / Maximum ${state.pointLimit}`, line( pen, LINE_2 ) );
	pen.number( {
		id: "item-mall-point-value",
		label: "Points",
		value: state.pointDraft,
		r: line( pen, POINT_FIELD_Y, TOUCH ),
		maxLength: POINT_DIGITS,
		disabled: busy
	} );
	const [apply, close] = halves( pen.frame.w, TITLE_Y + POINT_ANSWER_Y );
	pen.button( "item-mall-points-apply", pen.copy( CONFIRM ), apply, busy );
	pen.button( "item-mall-points-close", pen.copy( CANCEL ), close );
}

/*
================
drawUsePoints
================
*/
function drawUsePoints( pen: PhoneMallPen, { state, busy }: PhoneMallPage, y: number ) {
	pen.button( "item-mall-points", `${pen.copy( USE_POINTS )}: ${state.points}`, line( pen, y, TOUCH ), busy );
}

/*
================
drawPurchase

One item: its price, how many, and what buying it leads to (#4133).
================
*/
function drawPurchase( pen: PhoneMallPen, page: PhoneMallPage, offer: MallOffer, sale: MallState ) {
	const { copy } = pen, { state, busy, mall } = page;
	pen.text( mallTitle( copy( offer.name ), offer ), line( pen, 0 ) );
	const price = mallCurrencyRows( offer, state.quantity, state.points ).rows.map( row =>
		`${copy( row.label )}: ${row.amount}`
	).join( "   " );
	pen.text( price, line( pen, LINE_2, PRICE_HEIGHT ) );
	const [x, y, width] = line( pen, QUANTITY_Y );
	pen.button( "item-mall-quantity-down", "−", [ x, y, TOUCH, TOUCH ], busy || state.quantity <= 1 );
	pen.number( {
		id: "item-mall-quantity",
		label: "Quantity",
		value: state.quantity,
		r: [ x + TOUCH + GAP, y, width - 2 * (TOUCH + GAP), TOUCH ],
		maxLength: QUANTITY_DIGITS,
		disabled: busy
	} );
	pen.button(
		"item-mall-quantity-up",
		"+",
		[ x + width - TOUCH, y, TOUCH, TOUCH ],
		busy || state.quantity >= offer.purchaseLimit
	);
	if ( offer.allowsPoints ) drawUsePoints( pen, page, USE_POINTS_Y );
	const top = answersTop( pen ), [buy, cancel] = halves( pen.frame.w, top );
	pen.text( mall.outcome( sale ), [ x, top - OUTCOME_RISE, width, LINE_HEIGHT ] );
	pen.button( "item-mall-purchase", copy( "UIIT_STT_BUY" ), buy, busy || sale.pending );
	pen.button( "item-mall-cancel", copy( CANCEL ), cancel, busy );
}

/*
================
drawTotals

What the basket or the worn goods cost together, and what buying them leads
to (#4133).
================
*/
function drawTotals( pen: PhoneMallPen, page: PhoneMallPage, offers: readonly MallOffer[] ) {
	const { state, game } = page;
	const silk = offers.reduce( ( sum, offer ) => sum + offer.silk, 0 ) - state.points;
	const gift = offers.reduce( ( sum, offer ) => sum + offer.giftSilk, 0 );
	pen.text( `Silk ${silk}   Gift ${gift}`, line( pen, LINE_3 ) );
	if ( state.pointLimit > 0 ) drawUsePoints( pen, page, QUESTION_POINTS_Y );
	if ( !game.itemMall ) return;
	const [x, , width] = line( pen, 0 );
	pen.text(
		mallPurchaseOutcomeText( game.itemMall, offers, 1, state.points, true ),
		[ x, answersTop( pen ) - OUTCOME_RISE, width, LINE_HEIGHT ]
	);
}

/*
================
drawQuestion
================
*/
function drawQuestion(
	pen: PhoneMallPen,
	page: PhoneMallPage,
	{ kind, offers }: NonNullable<PhoneMallState["question"]>
) {
	const { copy } = pen, { state, busy, game } = page, quote = mallQuestionLayout( kind, offers.length );
	const only = offers.length === 1 ? offers[0]! : null;
	pen.text( copy( quote.caption ), line( pen, 0 ) );
	pen.text( only ? mallTitle( copy( only.name ), only ) : `${offers.length} items`, line( pen, LINE_2 ) );
	if ( kind === "basket" || kind === "worn" ) drawTotals( pen, page, offers );
	const [confirm, cancel] = halves( pen.frame.w, answersTop( pen ) );
	const waiting = busy || !!game.itemMall?.pending || state.batchPending;
	pen.button( "item-mall-question-confirm", copy( quote.confirm ), confirm, waiting );
	pen.button( "item-mall-question-cancel", copy( CANCEL ), cancel );
}

/*
================
drawPhoneMallDialog

The open question, the points before the purchase they belong to. False
when none is open, with nothing drawn.
================
*/
export function drawPhoneMallDialog( pen: PhoneMallPen, page: PhoneMallPage ): boolean {
	const { pointDialog, selected, question } = page.state;
	if ( !pointDialog && !selected && !question ) return false;
	drawBox( pen );
	if ( pointDialog ) drawPoints( pen, page );
	else if ( selected && page.game.itemMall ) drawPurchase( pen, page, selected, page.game.itemMall );
	else if ( question ) drawQuestion( pen, page, question );
	return true;
}
