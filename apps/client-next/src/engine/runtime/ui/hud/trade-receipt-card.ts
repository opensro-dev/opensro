/*
===========================================================================

trade-receipt-card.ts - draws the trade tax card beside a trade window

Port-only, custom (Experimental tradeTaxCard; owner, 2026-12-27). A quiet
dark card with round corners, the "Receipt card" language of the native UI
cookbook: the small title, one line per amount with its number on the
right, a hairline, the result in the large face and the small print. It
stands apart from the original window it explains and takes no clicks.

===========================================================================
*/
import type { UiQuad, UiRect, UiView } from "@/engine/contracts/ui";
import { cosCargoRows } from "@/engine/foundation/gameplay/cos-trade-info";
import type { MerchantSelection } from "@/engine/foundation/ui/merchant";
import {
	cargoSaleReceipt,
	compactReceipt,
	goodsSaleReceipt,
	purchaseReceipt,
	type ReceiptRow,
	type ReceiptWords,
	type TradeReceipt
} from "@/engine/foundation/ui/trade-receipt";
import type { UiAuthoredFrame } from "../frame/frame-contract";

type Color = UiQuad["color"];
type Gameplay = NonNullable<UiView["gameplay"]>;
type Measures = typeof FULL;

const CARD_WIDTH = 240;
// The narrowest card that still holds the short words and a load's gold.
const CARD_MIN_WIDTH = 132;
const RADIUS = 10;
// The corners are cut in half pixels, so they stay round on a dense display.
const CORNER_STEP = 0.5;
// Between the card and its window, and the least room left at the screen's edge.
const GAP = 6, EDGE = 4;
// The card's measures, and those of the short card for a screen with little
// room. rule is the room on each side of the hairline.
const FULL = { padding: 14, title: 20, row: 20, result: 26, note: 15, noteSpace: 4, rule: 6 };
const COMPACT: Measures = { padding: 8, title: 16, row: 17, result: 22, note: 0, noteSpace: 0, rule: 0 };
const LARGE_FACE = 2;

const FILL: Color = [ 0.11, 0.11, 0.118, 0.95 ];
const RIM: Color = [ 1, 1, 1, 0.18 ];
const RULE: Color = [ 1, 1, 1, 0.16 ];
const PRIMARY: Color = [ 1, 1, 1, 1 ];
const SECONDARY: Color = [ 0.72, 0.72, 0.76, 1 ];
const TAX: Color = [ 1, 0.7, 0.25, 1 ];
const GOOD: Color = [ 0.38, 0.87, 0.5, 1 ];
const BAD: Color = [ 1, 0.47, 0.43, 1 ];

/*
================
toneColor
================
*/
function toneColor( tone: ReceiptRow["tone"] ): Color {
	if ( tone === "tax" ) return TAX;
	if ( tone === "good" ) return GOOD;
	return tone === "bad" ? BAD : PRIMARY;
}

/*
================
cardHeight
================
*/
function cardHeight( { title, rows, result, notes }: TradeReceipt, size: Measures ): number {
	return 2 * size.padding + (title ? size.title : 0) + rows.length * size.row +
		(result.length ? 2 * size.rule + size.result + (result.length - 1) * size.row : 0) +
		(notes.length ? size.noteSpace + notes.length * size.note : 0);
}

/*
================
cardPlace

Under the window, else beside it, else over it; never on it, where it would
cover the buttons. narrowest is the least width taken beside it. Null when
no side has room.
================
*/
function cardPlace(
	[x, y, width, height]: UiRect,
	tall: number,
	narrowest: number,
	{ w, h }: UiAuthoredFrame
): UiRect | null {
	const inside = ( value: number, room: number ) => Math.max( EDGE, Math.min( value, room - EDGE ) );
	const middle = inside( x + Math.trunc( (width - CARD_WIDTH) / 2 ), w - CARD_WIDTH );
	const below = y + height + GAP, above = y - GAP - tall, right = x + width + GAP;
	const across = CARD_WIDTH + 2 * EDGE <= w;
	if ( across && below + tall + EDGE <= h ) return [ middle, below, CARD_WIDTH, tall ];
	const top = inside( y, h - tall ), short = tall + 2 * EDGE <= h;
	const rightWidth = Math.min( CARD_WIDTH, w - EDGE - right ), leftWidth = Math.min( CARD_WIDTH, x - GAP - EDGE );
	if ( short && rightWidth >= narrowest ) return [ right, top, rightWidth, tall ];
	if ( short && leftWidth >= narrowest ) return [ x - GAP - leftWidth, top, leftWidth, tall ];
	return across && above >= EDGE ? [ middle, above, CARD_WIDTH, tall ] : null;
}

/*
================
roundedRect

A filled rectangle with round corners: its middle, then one strip above and
below for each step of the corner's circle. No two strips share a pixel, so
a see-through color stays even.
================
*/
function roundedRect( quads: UiQuad[], [x, y, width, height]: UiRect, radius: number, color: Color, clip: UiRect ) {
	const strip = ( rect: UiRect ) => quads.push( { rect, color, texture: "", uv: [ 0, 0, 1, 1 ], clip } );
	strip( [ x, y + radius, width, height - 2 * radius ] );
	for ( let at = 0; at < radius; at += CORNER_STEP ) {
		const rise = radius - at - CORNER_STEP / 2;
		const inset = radius - Math.sqrt( radius * radius - rise * rise );
		strip( [ x + inset, y + at, width - 2 * inset, CORNER_STEP ] );
		strip( [ x + inset, y + height - at - CORNER_STEP, width - 2 * inset, CORNER_STEP ] );
	}
}

/*
================
drawTradeReceipt

The whole card where it fits, else the short one, else none: the trade's own
window always stays free.
================
*/
function drawTradeReceipt( frame: UiAuthoredFrame, receipt: TradeReceipt, beside: UiRect ) {
	const whole = cardPlace( beside, cardHeight( receipt, FULL ), CARD_WIDTH, frame );
	if ( whole ) return drawCard( frame, receipt, whole, FULL );
	const short = compactReceipt( receipt );
	const place = cardPlace( beside, cardHeight( short, COMPACT ), CARD_MIN_WIDTH, frame );
	if ( place ) drawCard( frame, short, place, COMPACT );
}

/*
================
drawCard
================
*/
function drawCard( frame: UiAuthoredFrame, receipt: TradeReceipt, card: UiRect, size: Measures ) {
	const { quads, text, full } = frame, [x, y, width, height] = card;
	const left = x + size.padding, inner = width - 2 * size.padding;
	let top = y + size.padding;
	const line = ( row: ReceiptRow, tall: number, fontIndex: number ) => {
		const value = text.quads( row.value, [ left, top, inner, tall ], full, toneColor( row.tone ), {
			fontIndex,
			hAlign: 2
		} );
		const room = Math.max( 0, (value[0]?.rect[0] ?? left + inner) - GAP - left );
		quads.push( ...text.quads( row.label, [ left, top, room, tall ], full, PRIMARY, { overflow: "ellipsis" } ) );
		quads.push( ...value );
		top += tall;
	};

	roundedRect( quads, [ x - 1, y - 1, width + 2, height + 2 ], RADIUS + 1, RIM, full );
	roundedRect( quads, card, RADIUS, FILL, full );
	if ( receipt.title ) {
		const title = text.quads( receipt.title, [ left, top, inner, size.title ], full, SECONDARY, { vAlign: 0 } );
		quads.push( ...title );
		top += size.title;
	}
	for ( const row of receipt.rows ) line( row, size.row, 0 );
	if ( receipt.result.length && size.rule ) {
		const rule: UiRect = [ left, top + size.rule, inner, 1 ];
		quads.push( { rect: rule, color: RULE, texture: "", uv: [ 0, 0, 1, 1 ], clip: full } );
		top += 2 * size.rule;
	}
	for ( const [i, row] of receipt.result.entries() ) {
		line( row, i ? size.row : size.result, i ? 0 : LARGE_FACE );
	}
	top += size.noteSpace;
	for ( const note of receipt.notes ) {
		quads.push( ...text.quads( note, [ left, top, inner, size.note ], full, SECONDARY ) );
		top += size.note;
	}
	frame.blocks.push( card );
}

/*
================
receiptWords
================
*/
function receiptWords( frame: UiAuthoredFrame, game: Gameplay ): ReceiptWords {
	return {
		copy: frame.copy,
		town: fortress => frame.copy( game.fortress?.fortresses.find( row => row.id === fortress )?.nameStrId ?? "" ),
		here: game.targetTaxFortress ?? 0
	};
}

/*
================
drawGoodsReceipt

The card of the trade goods window, beside its rectangle. Call it before the
window ends, so both appear and leave together. A sale waits for the quote its
window waits for (merchantQuote), never showing the one from before.
================
*/
export function drawGoodsReceipt(
	frame: UiAuthoredFrame,
	game: Gameplay | null | undefined,
	deal: {
		readonly selection: MerchantSelection;
		readonly refObjId: number;
		readonly stack: number;
		readonly unitBuy: number;
		readonly count: number;
	},
	beside: UiRect
) {
	const { selection } = deal;
	if ( !game?.shop || selection.kind === "sell" && game.shop.saleQuotes === selection.previousQuotes ) return;
	const words = receiptWords( frame, game );
	const stack = ( slot: number ) => ({ slot, refObjId: deal.refObjId, quantity: deal.stack, price: deal.unitBuy });
	const receipt = selection.kind === "sell" ?
		goodsSaleReceipt( game.shop, stack( selection.slot ), deal.count, words ) :
		purchaseReceipt( game.shop, words );
	if ( receipt ) drawTradeReceipt( frame, receipt, beside );
}

/*
================
drawCargoReceipt

The card of the Sell All question, for everything the transport carries.
================
*/
export function drawCargoReceipt(
	frame: UiAuthoredFrame,
	game: Gameplay | null | undefined,
	transport: number,
	beside: UiRect
) {
	const cargo = game?.cosRecords?.find( record => record.gid === transport )?.inventory;
	if ( !game?.shop || !cargo ) return;
	const receipt = cargoSaleReceipt( game.shop, cosCargoRows( cargo ), receiptWords( frame, game ) );
	if ( receipt ) drawTradeReceipt( frame, receipt, beside );
}
