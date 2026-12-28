/*
===========================================================================

mall-silk-page.ts - the Item Mall's silk list page

The silk list page (the wire is port-only, #2269): CIFSilkBuyList's OnCreate
(0x6CED10) builds these sections of the classic shop layout but never fills
a row; the rows are the worker's recorded-history publication for the
selected list and period - recorded uses on the Buying list, recorded credits
on the Obtained list (#3916), whose title the later client's own key names.
Both mall windows draw it - the classic at its shop origin, the renewal
centred on its own window - because the page state is the mall owner's, not
either window's.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { MallSilkHistoryState, MallSilkList } from "@/engine/contracts/item-mall";
import { type AuthoredLayout, authoredPaintOrder, authoredRect } from "@/engine/foundation/ui/authored-layout";
import {
	mallControl,
	mallSilkHistoryDate,
	mallSilkPageNode,
	mallSilkPeriodTexts
} from "@/engine/foundation/ui/item-mall-layout";
import type { AuthoredFormPaint, UiAuthoredFrame } from "../frame/frame-contract";

type Color = UiQuad["color"];

// The page's controls in the classic shop layout.
const TITLE_ID = 40, NUMBER_ID = 30, CHARGE_ID = 31, DATE_ID = 32;
const STATUS_ID = 36, TOTAL_ID = 26, INQUIRE_ID = 28, PERIOD_ID = 70;
// The close button's place, from the title's top right corner.
const CLOSE_INSET_X = 12, CLOSE_INSET_Y = 4;
// The layout authors fourteen row bars (80..93 at y=189, step 23) under the
// number, silk and date columns.
const ROWS_Y = 189, ROW_STEP = 23, ROW_BARS = 14, ROW_HEIGHT = 24;
const NUMBER_COLUMN = [ 24, 50 ] as const, CHARGE_COLUMN = [ 74, 146 ] as const, DATE_COLUMN = [ 220, 154 ] as const;
const CENTRED = { hAlign: 1, vAlign: 1 } as const;
// The open period list: its row height and the room beside its text.
const PERIOD_STEP = 18, PERIOD_INSET = 4;
const LIST_FILL: Color = [ 0, 0, 0, 1 ], SELECTED_FILL: Color = [ .2, .25, .3, 1 ];

/*
================
MallSilkPageView

One frame of the page: the shop layout and its origin (sx, sy), the silk list
state, the history the worker published and whether a bag change is pending.
================
*/
export interface MallSilkPageView {
	readonly shop: AuthoredLayout;
	readonly sx: number;
	readonly sy: number;
	readonly period: number;
	readonly list: MallSilkList;
	readonly comboOpen: boolean;
	readonly history: MallSilkHistoryState | undefined;
	readonly inventoryPending: boolean;
}

/*
================
statusKey

What the page says in place of rows: waiting, none recorded, or nothing.
================
*/
function statusKey( shown: MallSilkHistoryState | undefined ) {
	if ( shown?.pending ) return "UIIT_MSG_SILK_INQUIRY_WAIT";
	return shown?.rows.length === 0 ? "UIIT_MSG_SILK_INQUIRY_NOT_INQUIRY" : null;
}

/*
================
drawStatics

The page's own chrome with the list's title, the column captions, the status
and the total.
================
*/
function drawStatics(
	frame: UiAuthoredFrame,
	draw: AuthoredFormPaint,
	{ shop, sx: ox, sy: oy, list }: MallSilkPageView,
	shown: MallSilkHistoryState | undefined
) {
	const { copy } = frame, title = mallControl( shop, TITLE_ID ), status = statusKey( shown );
	for ( const node of authoredPaintOrder( shop ) ) {
		if ( mallSilkPageNode( node ) ) draw.authoredChrome( frame, { node, ox, oy } );
	}
	const text = list === "receive" ? "UIIT_STT_SILKMALL_RECEIVE_LIST" : "UIIT_STT_SILK_INQUIRY_MONTH_SILK";
	draw.authoredChrome( frame, { node: { ...title, text }, ox, oy } );
	const [x, y, width] = authoredRect( title, ox, oy );
	draw.closeButton( frame, x + width - CLOSE_INSET_X, y + CLOSE_INSET_Y, "item-mall-silk-close" );
	const lines = [
		[ NUMBER_ID, copy( "UIIT_STT_SILK_INQUIRY_NUMBER" ) ],
		[ CHARGE_ID, copy( "UIIT_STT_SILK_INQUIRY_CHARGE_SILK" ) ],
		[ DATE_ID, copy( "UIIT_STT_SILK_INQUIRY_DATE" ) ],
		[ STATUS_ID, status ? copy( status ) : "" ],
		[ TOTAL_ID, shown ? shown.total + copy( "UIIT_STT_ROLL_OF_CLOTH" ) : "" ]
	] as const;
	for ( const [id, value] of lines ) draw.authoredText( frame, { node: mallControl( shop, id ), ox, oy, value } );
}

/*
================
drawRows

The newest recorded uses fill the row bars in order.
================
*/
function drawRows( frame: UiAuthoredFrame, { sx, sy }: MallSilkPageView, rows: MallSilkHistoryState["rows"] ) {
	const { text, quads, full, white } = frame;
	for ( const [index, row] of rows.slice( 0, ROW_BARS ).entries() ) {
		const cells = [
			[ String( index + 1 ), NUMBER_COLUMN ],
			[ String( row.charged ), CHARGE_COLUMN ],
			[ mallSilkHistoryDate( row.at ), DATE_COLUMN ]
		] as const;
		for ( const [value, [left, width]] of cells ) {
			const r: UiRect = [ sx + left, sy + ROWS_Y + index * ROW_STEP, width, ROW_HEIGHT ];
			quads.push( ...text.quads( value, r, full, white, CENTRED ) );
		}
	}
}

/*
================
drawPeriodList

The open period combo's list, below its box.
================
*/
function drawPeriodList( frame: UiAuthoredFrame, draw: AuthoredFormPaint, box: UiRect, period: number ) {
	const [x, top, width] = [ box[0], box[1] + box[3], box[2] ];
	const list: UiRect = [ x, top, width, mallSilkPeriodTexts.length * PERIOD_STEP ];
	draw.rect( frame, { r: list, color: LIST_FILL } );
	frame.blocks.push( list );
	for ( const [index, key] of mallSilkPeriodTexts.entries() ) {
		const rect: UiRect = [ x, top + index * PERIOD_STEP, width, PERIOD_STEP ], label = frame.copy( key );
		const line: UiRect = [ x + PERIOD_INSET, rect[1], width - PERIOD_INSET * 2, PERIOD_STEP ];
		const selected = index === period;
		if ( selected ) draw.rect( frame, { r: rect, color: SELECTED_FILL } );
		frame.quads.push( ...frame.text.quads( label, line, rect, frame.white ) );
		frame.controls.push( { id: "item-mall-silk-period:" + index, label, rect, kind: "button", selected } );
	}
}

/*
================
drawMallSilkPage

A history of another list or period than the selected one is not shown.
================
*/
export function drawMallSilkPage( frame: UiAuthoredFrame, draw: AuthoredFormPaint, view: MallSilkPageView ) {
	const { shop, sx: ox, sy: oy, history, period } = view, { copy } = frame;
	const shown = history?.period === period && history.list === view.list ? history : undefined;
	drawStatics( frame, draw, view, shown );
	if ( shown ) drawRows( frame, view, shown.rows );
	draw.authoredLabeledButton( frame, {
		node: mallControl( shop, INQUIRE_ID ),
		ox,
		oy,
		id: "item-mall-silk-inquire",
		caption: copy( "UIIT_CTL_SILK_INQUIRY" ),
		disabled: !!shown?.pending || view.inventoryPending
	} );
	const r = authoredRect( mallControl( shop, PERIOD_ID ), ox, oy );
	draw.comboBox( frame, {
		r,
		id: "item-mall-silk-combo",
		label: copy( "UIIT_STT_SILK_INQUIRY_PERIOD" ),
		value: copy( mallSilkPeriodTexts[period]! )
	} );
	if ( view.comboOpen ) drawPeriodList( frame, draw, r, period );
}
