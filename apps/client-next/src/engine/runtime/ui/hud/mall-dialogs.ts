/*
===========================================================================

mall-dialogs.ts - the Item Mall's questions on the desktop

One item's purchase, the question before the basket or the worn goods change
and the Mall points a purchase spends. Each stands in the middle of the
screen over either mall window; the points may stand over the other two.

===========================================================================
*/
import type { MallOffer, MallState } from "@/engine/contracts/item-mall";
import type { UiRect } from "@/engine/contracts/ui";
import {
	type AuthoredControl,
	authoredEditAlign,
	type AuthoredLayout,
	authoredPaintOrder,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { mallTitle } from "@/engine/foundation/ui/commerce-tooltip";
import {
	mallControl,
	mallCurrencyRows,
	mallPurchaseOutcomeText,
	mallQuestionLayout
} from "@/engine/foundation/ui/item-mall-layout";
import { partyProposalAssets } from "@/engine/foundation/ui/party-proposal";
import { tooltipColor } from "@/engine/foundation/ui/tooltip-rows";
import type { AuthoredFormPaint, UiAuthoredFrame } from "../frame/frame-contract";
import { drawMessageRing, drawMessageTile, type MallShown, type MallView, MESSAGE_RING } from "./mall-view";

// The purchase box, ifitemmallconfirmbuy: its controls, those the page's own
// pass leaves out, and where the port puts the outcome and the two answers.
const BUY_WIDTH = 327;
const BUY_GROUND_ID = 4, BUY_CAPTION_ID = 5, BUY_ICON_ID = 11, BUY_NAME_ID = 40, BUY_QUANTITY_ID = 42;
const BUY_CONFIRM_ID = 61, BUY_CANCEL_ID = 62;
const BUY_STEPS = [ [ 50, "item-mall-quantity-up", 1 ], [ 51, "item-mall-quantity-down", -1 ] ] as const;
const BUY_DRAWN_HERE = [
	BUY_GROUND_ID,
	BUY_ICON_ID,
	BUY_NAME_ID,
	BUY_QUANTITY_ID,
	50,
	51,
	BUY_CONFIRM_ID,
	BUY_CANCEL_ID
];
const BUY_ANSWER_RISE = 40, BUY_CONFIRM_X = 82, BUY_CANCEL_X = 170;
const BUY_NOTICE_X = 20, NOTICE_HEIGHT = 14;
const QUANTITY_DIGITS = 5;

// A price row, ifitemmallconfirmslot: the amount, its unit and the button
// that asks for points; its own box is not drawn.
const PRICE_AMOUNT_ID = 3, PRICE_UNIT_ID = 4, PRICE_POINTS_ID = 10;
const PRICE_DRAWN_HERE = [ PRICE_AMOUNT_ID, PRICE_UNIT_ID, 5, PRICE_POINTS_ID ];

// The question box, ifmessagebox's store section (1): the goods' frame, name
// and icon, the total with its caption and unit, the points and the answers.
const STORE_SECTION = 1;
const GOODS_NAME_ID = 1, TOTAL_ID = 2, TOTAL_UNIT_ID = 7, TOTAL_CAPTION_ID = 8, GOODS_FRAME_ID = 10;
const GOODS_ICON_ID = 12, POINT_CAPTION_ID = 50, POINT_VALUE_ID = 51, POINT_BUTTON_ID = 52;
const YES_ID = 215, NO_ID = 216;
const TILE_INSET: UiRect = [ 16, 40, 32, 56 ];
const CAPTION_X = 16, CAPTION_Y = 12, CAPTION_HEIGHT = 14;
const ANSWER_WIDTH = 76, ANSWER_HEIGHT = 22, ANSWER_STEP = 80;
const RIGHT = 2;
// A worn piece's row: its name and its price.
const WORN_NAME_X = 70, WORN_NAME_WIDTH = 100, WORN_PRICE_X = 165, WORN_PRICE_WIDTH = 40, WORN_HEIGHT = 16;
// The total's row, which starts further left in the basket's box: x and
// width of its caption, its amount and its unit.
const TOTAL_ROW = {
	basket: { caption: [ 91, 50 ], amount: [ 143, 40 ], unit: [ 183, 26 ] },
	worn: { caption: [ 121, 50 ], amount: [ 166, 28 ], unit: [ 188, 26 ] }
} as const;
const TOTAL_HEIGHT = 14;
const TOTAL_COLOR = 0xffffcc26;

// The points box, ifitemmallusepoint: what the player has, what they spend.
const POINT_WIDTH = 233, POINT_HEIGHT = 177;
const POINT_BALANCE_ID = 40, POINT_DRAFT_ID = 41, POINT_CONFIRM_ID = 50;
const POINT_DIGITS = 10;

const USE_POINTS = "UIIT_STT_SILKMALL_USE_POINT", CANCEL = "UIIT_CTL_CANCEL";

/*
================
MallDialogView

later names a layout of the later client's, null where its import was never
published (v1.696 interface, #5118).
================
*/
export interface MallDialogView extends MallView {
	readonly state: MallShown;
	later( name: "ifitemmallconfirmslot" | "ifitemmallusepoint" ): AuthoredLayout | null | undefined;
}

/*
================
Pen

One box and what draws in it: every control goes to the box's corner.
================
*/
interface Pen {
	readonly frame: UiAuthoredFrame;
	readonly x: number;
	readonly y: number;
	readonly busy: boolean;
	copy( key: string ): string;
	text( node: AuthoredControl, value: string, dy?: number ): void;
	image( node: AuthoredControl, texture?: string ): void;
	chrome( node: AuthoredControl ): void;
	page( layout: AuthoredLayout, exclude: readonly number[], dy?: number ): void;
	button( node: AuthoredControl, id: string, caption: string, disabled?: boolean, dy?: number ): void;
	step( node: AuthoredControl, id: string, disabled: boolean ): void;
}

/*
================
openBox

A box of this size in the middle of the screen. Over a mall that holds the
screen alone it takes every control; else it is a child of the mall's window.
================
*/
function openBox(
	frame: UiAuthoredFrame,
	draw: AuthoredFormPaint,
	{ modal, game }: MallDialogView,
	key: string,
	[width, height]: readonly [number, number]
): Pen {
	const x = Math.floor( (frame.w - width) / 2 ), y = Math.floor( (frame.h - height) / 2 );
	if ( modal ) frame.controls = [];
	else frame.gameWindows?.child( frame, key );
	frame.blocks.push( [ x, y, width, height ] );
	return {
		frame,
		x,
		y,
		busy: !!game.inventoryPending,
		copy: key => frame.copy( key ),
		text: ( node, value, dy = 0 ) => draw.authoredText( frame, { node, ox: x, oy: y + dy, value } ),
		image: ( node, texture = node.texture ) =>
			draw.authoredImage( frame, { node: { ...node, texture }, ox: x, oy: y } ),
		chrome: node => draw.authoredChrome( frame, { node, ox: x, oy: y } ),
		page: ( layout, exclude, dy = 0 ) => draw.nativePage( frame, { layout, px: x, py: y + dy, exclude } ),
		button: ( node, id, caption, disabled = false, dy = 0 ) =>
			draw.authoredLabeledButton( frame, { node, ox: x, oy: y + dy, id, caption, disabled } ),
		step: ( node, id, disabled ) => draw.authoredButton( frame, { node, ox: x, oy: y, id, label: "", disabled } )
	};
}

/*
================
drawNumber

A number to type, drawn by its control's authored alignment.
================
*/
function drawNumber(
	pen: Pen,
	node: AuthoredControl,
	{ id, label, value, maxLength }: { id: string; label: string; value: number; maxLength: number; }
) {
	pen.frame.controls.push( {
		id,
		label: pen.copy( label ),
		rect: authoredRect( node, pen.x, pen.y ),
		kind: "text",
		value: String( value ),
		maxLength,
		disabled: pen.busy,
		textAlign: authoredEditAlign( node.hAlign )
	} );
}

/*
================
drawBuyPage

The purchase box's own art. The fill belongs behind the authored controls.
================
*/
function drawBuyPage( pen: Pen, page: AuthoredLayout, growth: number ) {
	const ground = mallControl( page, BUY_GROUND_ID ), [x, y, width, height] = ground.rect;
	pen.chrome( { ...ground, rect: [ x, y, width, height + growth ] } );
	for ( const node of authoredPaintOrder( page ) ) {
		if ( BUY_DRAWN_HERE.includes( node.id ) ) continue;
		pen.chrome( node );
		if ( node.text ) pen.text( node, pen.copy( node.text ) );
	}
}

/*
================
drawPrices

A row for each currency the item takes; the points' row asks how many.
================
*/
function drawPrices( pen: Pen, row: AuthoredLayout, prices: ReturnType<typeof mallCurrencyRows>["rows"] ) {
	for ( const { y, amount, label } of prices ) {
		pen.page( row, PRICE_DRAWN_HERE, y );
		pen.text( mallControl( row, PRICE_AMOUNT_ID ), String( amount ), y );
		pen.text( mallControl( row, PRICE_UNIT_ID ), pen.copy( label ), y );
	}
}

/*
================
drawPurchase

One item: its prices, how many, and what buying it leads to. No native
string names the outcome (port-only, #4133); it stands on the row the layout
grew for it (#4424), under the currency rows.
================
*/
function drawPurchase(
	frame: UiAuthoredFrame,
	draw: AuthoredFormPaint,
	view: MallDialogView,
	offer: MallOffer,
	sale: MallState
) {
	const { state, data, mall, itemSlots } = view, page = data.windows.ifitemmallconfirmbuy!;
	const row = view.later( "ifitemmallconfirmslot" ) ?? data.windows.ifitemmallconfirmslot!;
	const { rows, height, growth, noticeY } = mallCurrencyRows( offer, state.quantity, state.points );
	const pen = openBox( frame, draw, view, "mall-buy", [ BUY_WIDTH, height ] ), { busy, copy } = pen;
	frame.paths.push( ...MESSAGE_RING );
	drawMessageRing( frame, [ pen.x, pen.y, BUY_WIDTH, height ] );
	drawBuyPage( pen, page, growth );
	const name = mallControl( page, BUY_NAME_ID ), quantity = mallControl( page, BUY_QUANTITY_ID );
	pen.text( name, mallTitle( copy( offer.name ), offer ) );
	pen.text( quantity, String( state.quantity ) );
	const icon = itemSlots.iconPath( offer.icon );
	if ( icon ) pen.image( mallControl( page, BUY_ICON_ID ), icon );
	drawPrices( pen, row, rows );
	const notice: UiRect = [ BUY_NOTICE_X, noticeY, BUY_WIDTH - BUY_NOTICE_X * 2, NOTICE_HEIGHT ];
	pen.text( { ...name, rect: notice }, mall.outcome( sale ) );
	drawNumber( pen, quantity, {
		id: "item-mall-quantity",
		label: "UIIT_STT_AMOUNT",
		value: state.quantity,
		maxLength: QUANTITY_DIGITS
	} );
	if ( offer.allowsPoints ) {
		const { y } = rows.find( row => row.points )!;
		pen.button( mallControl( row, PRICE_POINTS_ID ), "item-mall-points", copy( USE_POINTS ), busy, y );
	}
	for ( const [id, name, delta] of BUY_STEPS ) {
		const next = state.quantity + delta;
		pen.step( mallControl( page, id ), name, busy || next < 1 || next > offer.purchaseLimit );
	}
	const y = height - BUY_ANSWER_RISE, buy = mallControl( page, BUY_CONFIRM_ID );
	const cancel = mallControl( page, BUY_CANCEL_ID );
	pen.button(
		{ ...buy, rect: [ BUY_CONFIRM_X, y, 0, 0 ] },
		"item-mall-purchase",
		copy( "UIIT_STT_BUY" ),
		busy || sale.pending
	);
	pen.button( { ...cancel, rect: [ BUY_CANCEL_X, y, 0, 0 ] }, "item-mall-cancel", copy( CANCEL ), busy );
}

/*
================
drawGoods

The one item to put into the basket or take out of it.
================
*/
function drawGoods( pen: Pen, store: AuthoredLayout, offer: MallOffer, icon: string | null ) {
	const name = mallControl( store, GOODS_NAME_ID );
	pen.image( mallControl( store, GOODS_FRAME_ID ) );
	pen.image( name );
	pen.text( name, mallTitle( pen.copy( offer.name ), offer ) );
	if ( icon ) pen.image( mallControl( store, GOODS_ICON_ID ), icon );
}

/*
================
drawWorn

A row for each worn piece.
================
*/
function drawWorn(
	pen: Pen,
	template: AuthoredControl,
	offers: readonly MallOffer[],
	{ rowStart, rowPitch }: ReturnType<typeof mallQuestionLayout>
) {
	for ( const [index, offer] of offers.entries() ) {
		const y = rowStart + rowPitch * index;
		const name: UiRect = [ WORN_NAME_X, y, WORN_NAME_WIDTH, WORN_HEIGHT ];
		const price: UiRect = [ WORN_PRICE_X, y, WORN_PRICE_WIDTH, WORN_HEIGHT ];
		pen.text( { ...template, rect: name, hAlign: RIGHT }, mallTitle( pen.copy( offer.name ), offer ) );
		pen.text(
			{ ...template, rect: price, hAlign: RIGHT },
			`${offer.silk} ${pen.copy( "UIIT_STT_ROLL_OF_CLOTH" )}`
		);
	}
}

/*
================
drawPointRow

The points the purchase spends, with the button that asks how many.
================
*/
function drawPointRow( pen: Pen, store: AuthoredLayout, points: number, y: number ) {
	const at = ( id: number ) => {
		const node = mallControl( store, id ), [x, , width, height] = node.rect;
		return { ...node, rect: [ x, y, width, height ] as UiRect };
	};
	const caption = at( POINT_CAPTION_ID ), button = at( POINT_BUTTON_ID );
	pen.text( caption, pen.copy( caption.text ) );
	pen.text( at( POINT_VALUE_ID ), String( points ) );
	pen.button( button, "item-mall-points", pen.copy( button.text ), pen.busy );
}

/*
================
drawTotal

What the basket or the worn goods cost together.
================
*/
function drawTotal(
	pen: Pen,
	store: AuthoredLayout,
	kind: "worn" | "basket",
	total: number,
	{ totalY, totalCaption }: ReturnType<typeof mallQuestionLayout>
) {
	const { caption, amount, unit } = TOTAL_ROW[kind];
	const at = ( [x, width]: readonly [number, number] ): UiRect => [ x, totalY, width, TOTAL_HEIGHT ];
	pen.text(
		{ ...mallControl( store, TOTAL_CAPTION_ID ), rect: at( caption ), hAlign: RIGHT },
		pen.copy( totalCaption! )
	);
	pen.text(
		{ ...mallControl( store, TOTAL_ID ), color: tooltipColor( TOTAL_COLOR ), rect: at( amount ), hAlign: RIGHT },
		String( total )
	);
	pen.text( { ...mallControl( store, TOTAL_UNIT_ID ), rect: at( unit ) }, pen.copy( "UIIT_STT_SILKMALL_SILK" ) );
}

/*
================
drawQuestion

Before one item goes into the basket or out of it, and before the basket or
the worn goods are bought together. A purchase names its outcome on the row
the layout grew for it (port-only, #4133, #4424).
================
*/
function drawQuestion(
	frame: UiAuthoredFrame,
	draw: AuthoredFormPaint,
	view: MallDialogView,
	{ kind, offers }: NonNullable<MallShown["question"]>,
	sale: MallState
) {
	const { state, data, itemSlots } = view, layout = mallQuestionLayout( kind, offers.length );
	const { width, height, buttonX, buttonY } = layout;
	const store = Object.fromEntries(
		Object.entries( data.windows.ifmessagebox! ).filter( ( [, node] ) => node.creationSection === STORE_SECTION )
	);
	const template = mallControl( data.windows.ifitemmallconfirmbuy!, BUY_CAPTION_ID );
	const pen = openBox( frame, draw, view, "mall-question", [ width, height ] ), { copy, x, y } = pen;
	const [left, top, sides, ends] = TILE_INSET;
	frame.paths.push( ...partyProposalAssets() );
	drawMessageTile( frame, [ x + left, y + top, width - sides, height - ends ] );
	drawMessageRing( frame, [ x, y, width, height ] );
	const line = ( top: number ): UiRect => [ CAPTION_X, top, width - CAPTION_X * 2, CAPTION_HEIGHT ];
	pen.text( { ...template, rect: line( CAPTION_Y ) }, copy( layout.caption ) );
	pen.chrome( { ...template, type: "CIFPML", rect: [ ...layout.messageRect ], text: layout.message } );
	if ( kind === "reserve" || kind === "remove" ) {
		drawGoods( pen, store, offers[0]!, itemSlots.iconPath( offers[0]!.icon ) );
	} else {
		if ( kind === "worn" ) drawWorn( pen, template, offers, layout );
		const total = offers.reduce( ( sum, offer ) => sum + offer.silk, 0 ) - state.points;
		drawTotal( pen, store, kind, total, layout );
		if ( state.pointLimit > 0 ) drawPointRow( pen, store, state.points, layout.pointY );
		const outcome = mallPurchaseOutcomeText( sale, offers, 1, state.points, true );
		pen.text( { ...template, rect: line( layout.noticeY ) }, outcome );
	}
	const yes = { ...mallControl( store, YES_ID ), rect: [ buttonX, buttonY, ANSWER_WIDTH, ANSWER_HEIGHT ] as UiRect };
	const no = {
		...mallControl( store, NO_ID ),
		rect: [ buttonX + ANSWER_STEP, buttonY, ANSWER_WIDTH, ANSWER_HEIGHT ] as UiRect
	};
	const waiting = pen.busy || sale.pending || state.batchPending;
	pen.button( yes, "item-mall-question-confirm", copy( layout.confirm ), waiting );
	pen.button( no, "item-mall-question-cancel", copy( CANCEL ) );
}

/*
================
drawPoints

How many Mall points the purchase behind it spends.
================
*/
function drawPoints( frame: UiAuthoredFrame, draw: AuthoredFormPaint, view: MallDialogView, sale: MallState ) {
	const { state, data } = view, page = view.later( "ifitemmallusepoint" ) ?? data.windows.ifitemmallusepoint!;
	const pen = openBox( frame, draw, view, "mall-points", [ POINT_WIDTH, POINT_HEIGHT ] );
	const draft = mallControl( page, POINT_DRAFT_ID ), confirm = mallControl( page, POINT_CONFIRM_ID );
	drawMessageRing( frame, [ pen.x, pen.y, POINT_WIDTH, POINT_HEIGHT ] );
	pen.page( page, [ POINT_BALANCE_ID, POINT_DRAFT_ID ] );
	pen.text( mallControl( page, POINT_BALANCE_ID ), String( sale.points ) );
	pen.text( draft, String( state.pointDraft ) );
	drawNumber( pen, draft, {
		id: "item-mall-point-value",
		label: "UIIT_STT_SILKMALL_P_POINT",
		value: state.pointDraft,
		maxLength: POINT_DIGITS
	} );
	pen.button( confirm, "item-mall-points-apply", pen.copy( confirm.text ), pen.busy );
}

/*
================
drawMallDialogs
================
*/
export function drawMallDialogs( frame: UiAuthoredFrame, draw: AuthoredFormPaint, view: MallDialogView ) {
	const { selected, question, pointDialog } = view.state, sale = view.game.itemMall;
	if ( !sale ) return;
	if ( selected ) drawPurchase( frame, draw, view, selected, sale );
	if ( question ) drawQuestion( frame, draw, view, question, sale );
	if ( pointDialog ) drawPoints( frame, draw, view, sale );
}
