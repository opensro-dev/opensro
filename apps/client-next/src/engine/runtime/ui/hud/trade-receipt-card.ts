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
	goodsSaleReceipt,
	purchaseReceipt,
	type ReceiptRow,
	type ReceiptWords,
	type TradeReceipt
} from "@/engine/foundation/ui/trade-receipt";
import type { UiAuthoredFrame } from "../frame/frame-contract";

type Color = UiQuad["color"];
type Gameplay = NonNullable<UiView["gameplay"]>;

const CARD_WIDTH = 240;
const PADDING = 14;
const RADIUS = 10;
// The corners are cut in half pixels, so they stay round on a dense display.
const CORNER_STEP = 0.5;
// Between the card and its window, and the least room left at the screen's edge.
const GAP = 6, EDGE = 4;
const TITLE_HEIGHT = 20, ROW_HEIGHT = 20, RESULT_HEIGHT = 26, NOTE_HEIGHT = 15;
// Room around the hairline, and over the small print.
const RULE_SPACE = 6, NOTE_SPACE = 4;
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
function cardHeight( { rows, result, notes }: TradeReceipt ): number {
	return 2 * PADDING + TITLE_HEIGHT + rows.length * ROW_HEIGHT +
		(result.length ? 2 * RULE_SPACE + RESULT_HEIGHT + (result.length - 1) * ROW_HEIGHT : 0) +
		(notes.length ? NOTE_SPACE + notes.length * NOTE_HEIGHT : 0);
}

/*
================
cardPlace

Under the window, else on the side with room for it, else over it at the
bottom of the screen.
================
*/
function cardPlace( [x, y, width, height]: UiRect, cardTall: number, w: number, h: number ): UiRect {
	const below = y + height + GAP, right = x + width + GAP, left = x - GAP - CARD_WIDTH;
	const inside = ( value: number, room: number ) => Math.max( EDGE, Math.min( value, room - EDGE ) );
	const middle = inside( x + Math.trunc( (width - CARD_WIDTH) / 2 ), w - CARD_WIDTH );
	if ( below + cardTall + EDGE <= h ) return [ middle, below, CARD_WIDTH, cardTall ];
	const top = inside( y, h - cardTall );
	if ( right + CARD_WIDTH + EDGE <= w ) return [ right, top, CARD_WIDTH, cardTall ];
	if ( left >= EDGE ) return [ left, top, CARD_WIDTH, cardTall ];
	return [ middle, inside( h, h - cardTall ), CARD_WIDTH, cardTall ];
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
================
*/
function drawTradeReceipt( frame: UiAuthoredFrame, receipt: TradeReceipt, beside: UiRect ) {
	const { quads, text, full, w, h } = frame;
	const card = cardPlace( beside, cardHeight( receipt ), w, h ), [x, y, width, height] = card;
	const left = x + PADDING, inner = width - 2 * PADDING;
	let top = y + PADDING;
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
	quads.push( ...text.quads( receipt.title, [ left, top, inner, TITLE_HEIGHT ], full, SECONDARY, { vAlign: 0 } ) );
	top += TITLE_HEIGHT;
	for ( const row of receipt.rows ) line( row, ROW_HEIGHT, 0 );
	if ( receipt.result.length ) {
		top += RULE_SPACE;
		quads.push( { rect: [ left, top, inner, 1 ], color: RULE, texture: "", uv: [ 0, 0, 1, 1 ], clip: full } );
		top += RULE_SPACE;
	}
	for ( const [i, row] of receipt.result.entries() ) {
		line( row, i ? ROW_HEIGHT : RESULT_HEIGHT, i ? 0 : LARGE_FACE );
	}
	top += NOTE_SPACE;
	for ( const note of receipt.notes ) {
		quads.push( ...text.quads( note, [ left, top, inner, NOTE_HEIGHT ], full, SECONDARY ) );
		top += NOTE_HEIGHT;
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
	deal: { readonly selection: MerchantSelection; readonly unitBuy: number; readonly count: number; },
	beside: UiRect
) {
	const { selection, unitBuy, count } = deal;
	if ( !game?.shop || selection.kind === "sell" && game.shop.saleQuotes === selection.previousQuotes ) return;
	const words = receiptWords( frame, game );
	const receipt = selection.kind === "sell" ?
		goodsSaleReceipt( game.shop, { slot: selection.slot, amount: count, unitCost: unitBuy }, words ) :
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
