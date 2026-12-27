/*
===========================================================================

specialty-deal-window.ts - draws the trade goods window

CIFSpecialtyDeal (ginterface GDR_SPECIALTY_DEAL, resinfo
ifspecialtydeal.txt): the goods, the quantity, the three sums and the trade
scale. specialty-deal-hud.ts owns the deal and its request loop; the text
box, the clicks and the open list's flag stay with ui.ts.

===========================================================================
*/
import type { UiQuad, UiRect, UiView } from "@/engine/contracts/ui";
import { tradeProgressLine } from "@/engine/foundation/gameplay/cos-trade-info";
import { dealSums, tradeScale, tradeScaleRow, tradeTierScale } from "@/engine/foundation/gameplay/specialty-deal";
import { type AuthoredControl, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { merchantQuote, merchantRows, type MerchantSelection } from "@/engine/foundation/ui/merchant";
import type { AuthoredFormPaint, UiAuthoredFrame } from "../frame/frame-contract";

type Color = UiQuad["color"];

/*
================
SpecialtyDealGoods

What the window shows of specialty-deal-hud.ts's deal.
================
*/
interface SpecialtyDealGoods {
	readonly mode: "buy" | "sell";
	readonly selection: MerchantSelection;
	readonly name: string;
	readonly unitBuy: number;
	readonly maxStack: number;
	readonly dealing: { readonly target: number; } | null;
}

/*
================
SpecialtyDealView

One frame of the window. game holds the shop, whose quote is a sale's sum;
taxCard draws the tax beside the window; scale is the trade scale's inputs.
edit draws the quantity box at the authored control: ui.ts owns the focus,
selection and caret.
================
*/
interface SpecialtyDealView {
	readonly panel: string;
	readonly deal: SpecialtyDealGoods;
	readonly count: number;
	readonly game: UiView["gameplay"];
	readonly taxCard: ( window: UiRect ) => unknown;
	readonly scale: {
		readonly basis: number;
		readonly speed2: number;
		readonly rows: number;
		readonly tiers: boolean;
	};
	readonly listOpen: boolean;
	readonly pending: boolean;
	readonly edit: ( node: AuthoredControl, px: number, py: number, value: string ) => void;
}

// ifspecialtydeal.txt control ids.
const NAME = 18, SELL_LABEL = 22, PROFIT_LABEL = 23, SCALE_LABEL = 24, COUNT = 30;
const BUY_SUM = 31, PROFIT_SUM = 32, SELL_SUM = 33, SCALE = 34, CONFIRM = 40;
const LABELS = [ SELL_LABEL, PROFIT_LABEL, SCALE_LABEL ] as const;
// Drawn below with live values, left out of the page's chrome.
const LIVE_CONTROLS = [ NAME, ...LABELS, COUNT, BUY_SUM, PROFIT_SUM, SELL_SUM, SCALE, CONFIRM ] as const;
const GREY: Color = [ 0x99 / 255, 0x99 / 255, 0x99 / 255, 1 ];
const BLACK: Color = [ 0, 0, 0, 1 ];
// The caravan's progress line, under the trade scale row.
const PROGRESS_DROP = 21, PROGRESS_WIDTH = 196, PROGRESS_HEIGHT = 15;
const LIST_ROW_HEIGHT = 18, LIST_TEXT_INSET = 4;
const SCALE_KEY = "UIIT_STT_TRADE_TRADESCALE";

/*
================
grouped
================
*/
function grouped( value: bigint | undefined ): string {
	return value === undefined ? "" : value.toLocaleString( "en-US" );
}

/*
================
quantityText

The deal's target while it runs, else the typed count.
================
*/
function quantityText( { deal, count }: SpecialtyDealView ): string {
	if ( deal.dealing ) return String( deal.dealing.target );
	return count ? String( count ) : "";
}

/*
================
scaleList

The open list is a popup: it draws after the window's last control
(CIFComboBox's list is topmost; drawn before it, the Confirm button covered
rows 2 and 3). Port-only, not native (owner 2026-11-21: the default, no
row): a list that would leave the window opens upward from the box.
================
*/
function scaleList( frame: UiAuthoredFrame, draw: AuthoredFormPaint, box: UiRect, bounds: UiRect, rows: number ) {
	const [left, top, width, boxHeight] = box, height = rows * LIST_ROW_HEIGHT;
	const up = top + boxHeight + height > bounds[1] + bounds[3] && top - height >= bounds[1];
	const list: UiRect = [ left, up ? top - height : top + boxHeight, width, height ];
	draw.rect( frame, { r: list, color: BLACK } );
	frame.blocks.push( list );
	for ( let row = 0; row < rows; row++ ) {
		const entry: UiRect = [ left, list[1] + row * LIST_ROW_HEIGHT, width, LIST_ROW_HEIGHT ];
		const text: UiRect = [ left + LIST_TEXT_INSET, entry[1], width - 2 * LIST_TEXT_INSET, LIST_ROW_HEIGHT ];
		const label = frame.copy( SCALE_KEY + (row + 1) );
		frame.quads.push( ...frame.text.quads( label, text, entry, frame.white ) );
		frame.controls.push( { id: "specialty-deal-row:" + row, label, rect: entry, kind: "button" } );
	}
}

/*
================
saleTotal

A sale's sum is the server's quote (the shop dialog's).
================
*/
function saleTotal( { deal, count, game }: SpecialtyDealView ): bigint | undefined {
	if ( deal.mode === "buy" ) return undefined;
	const gold = game?.progression?.gold;
	return merchantQuote( deal.selection, game?.shop, merchantRows( game ), String( count ), gold )?.total ?? undefined;
}

/*
================
drawSpecialtyDeal
================
*/
export function drawSpecialtyDeal( frame: UiAuthoredFrame, draw: AuthoredFormPaint, view: SpecialtyDealView ) {
	const layout = frame.hud?.windows.ifspecialtydeal, root = frame.hud?.root.GDR_SPECIALTY_DEAL;
	if ( !layout || !root ) return;
	const { deal, count, scale } = view, buying = deal.mode === "buy", nodes = Object.values( layout );
	const byId = ( id: number ) => nodes.find( node => node.id === id );
	const sums = dealSums( count, deal.unitBuy, saleTotal( view ) );
	const [, , width, height] = root.rect;
	const mark = draw.beginWindow( frame );
	const [px, py] = draw.windowOrigin( frame, {
		name: view.panel,
		initial: [ Math.max( 0, (frame.w - width) / 2 ), Math.max( 0, (frame.h - height) / 2 ), width, height ]
	} );
	const write = ( node: AuthoredControl | undefined, value: string ) => {
		if ( node ) draw.authoredText( frame, { node, ox: px, oy: py, value } );
	};

	draw.nativeFrame( frame, {
		node: root,
		px,
		py,
		caption: frame.copy( root.text ),
		closeId: "specialty-deal-close"
	} );
	draw.nativePage( frame, { layout, px, py, exclude: LIVE_CONTROLS } );
	// 6492C0 greys the sale and profit labels while buying; 6496E0 greys
	// the scale label while selling.
	for ( const id of LABELS ) {
		const node = byId( id ), dim = buying === (id !== SCALE_LABEL);
		if ( node ) write( dim ? { ...node, color: GREY } : node, frame.copy( node.text ) );
	}
	write( byId( NAME ), deal.name );
	const edit = byId( COUNT );
	if ( edit ) view.edit( edit, px, py, quantityText( view ) );
	write( byId( BUY_SUM ), grouped( sums.buy ) );
	write( byId( PROFIT_SUM ), grouped( sums.profit ) );
	write( byId( SELL_SUM ), grouped( sums.sell ) );
	// Port-only (#3163): the caravan's distance to the next star in stacks of
	// this window's goods, one line under the trade scale row; nothing
	// without the server's published answer (SRO_TRADE_TIERS off).
	const progress = tradeProgressLine( view.game?.tradeProgress, deal.unitBuy * deal.maxStack ),
		label = byId( SCALE_LABEL );
	if ( label && progress ) {
		const [left, top] = label.rect;
		write( { ...label, rect: [ left, top + PROGRESS_DROP, PROGRESS_WIDTH, PROGRESS_HEIGHT ] }, progress );
	}
	const combo = byId( SCALE ), box = combo && authoredRect( combo, px, py );
	if ( box ) {
		const reached = scale.tiers ? tradeTierScale( sums.buy ) : tradeScale( sums.buy, scale.basis, scale.speed2 );
		draw.comboBox( frame, {
			r: box,
			id: "specialty-deal-scale",
			label: frame.copy( SCALE_KEY ),
			value: buying ? frame.copy( SCALE_KEY + (tradeScaleRow( reached, scale.rows ) + 1) ) : "",
			disabled: !buying || !!deal.dealing
		} );
	}
	const ok = byId( CONFIRM );
	if ( ok ) {
		draw.authoredLabeledButton( frame, {
			node: ok,
			ox: px,
			oy: py,
			id: "specialty-deal-ok",
			caption: frame.copy( ok.text ),
			disabled: count === 0 || !!deal.dealing || view.pending
		} );
	}
	if ( box && view.listOpen && buying ) scaleList( frame, draw, box, [ px, py, width, height ], scale.rows );
	view.taxCard( [ px, py, width, height ] );
	draw.endWindow( frame, mark, "service:" + view.panel );
}
