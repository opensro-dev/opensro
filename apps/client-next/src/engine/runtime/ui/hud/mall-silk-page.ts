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
import {
	authoredPaintOrder,
	authoredRect,
	type AuthoredControl,
	type AuthoredLayout
} from "@/engine/foundation/ui/authored-layout";
import {
	mallControl,
	mallSilkHistoryDate,
	mallSilkPageNode,
	mallSilkPeriodTexts
} from "@/engine/foundation/ui/item-mall-layout";
import type { CloseControlId, UiAuthoredFrame } from "../frame/frame-contract";

type Color = UiQuad["color"];

const TITLE_ID = 40;
const CLOSE_INSET_X = 12;
const CLOSE_INSET_Y = 4;
const SILK_NUMBER_ID = 30;
const SILK_CHARGE_ID = 31;
const SILK_DATE_ID = 32;
const SILK_STATUS_ID = 36;
const SILK_TOTAL_ID = 26;
const SILK_INQUIRE_ID = 28;
const SILK_PERIOD_ID = 70;
const ROWS_Y = 189;
const ROW_STEP = 23;
const ROW_BARS = 14;
const PERIOD_STEP = 18;
const EMPTY_COLOR: Color = [ 0, 0, 0, 1 ];
const SELECTED_COLOR: Color = [ .2, .25, .3, 1 ];

/*
================
MallSilkPagePaint

The coordinator drawing steps this page borrows: authored text, chrome and
buttons, the close control, the combo box and a fill.
================
*/
export interface MallSilkPagePaint {
	authoredChrome( node: AuthoredControl, ox: number, oy: number ): void;
	authoredText(
		node: AuthoredControl,
		ox: number,
		oy: number,
		value: string,
		clipToControl?: boolean | "clip",
		fontStyle?: number
	): void;
	authoredLabeledButton(
		node: AuthoredControl,
		ox: number,
		oy: number,
		id: string,
		caption: string,
		disabled?: boolean
	): void;
	comboBox( r: UiRect, id: string, label: string, value: string, disabled?: boolean ): void;
	closeButton( x: number, y: number, id: CloseControlId ): void;
	rect( r: UiRect, color: Color ): void;
}

/*
================
MallSilkPageView

One frame of the page: the shop layout and its origin, the silk list state,
the history the worker published and the text lookup.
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
	readonly copy: ( key: string ) => string;
}

/*
================
drawMallSilkPageShell

The list's statics, the recorded rows, the inquiry button and the open
period combo. (sx, sy) is the shop layout's origin.
================
*/
function drawMallSilkPageShell( frame: UiAuthoredFrame, paint: MallSilkPagePaint, view: MallSilkPageView ) {
	const { shop, sx, sy, copy } = view;
	for ( const node of authoredPaintOrder( shop ) ) {
		if ( mallSilkPageNode( node ) ) paint.authoredChrome( node, sx, sy );
	}
	const title = authoredRect( mallControl( shop, TITLE_ID ), sx, sy );
	const shown = view.history?.period === view.period && view.history?.list === view.list ?
		view.history :
		undefined;
	paint.authoredChrome(
		{
			...mallControl( shop, TITLE_ID ),
			text: view.list === "receive" ?
				"UIIT_STT_SILKMALL_RECEIVE_LIST" :
				"UIIT_STT_SILK_INQUIRY_MONTH_SILK"
		},
		sx,
		sy
	);
	paint.closeButton( title[0] + title[2] - CLOSE_INSET_X, title[1] + CLOSE_INSET_Y, "item-mall-silk-close" );
	paint.authoredText( mallControl( shop, SILK_NUMBER_ID ), sx, sy, copy( "UIIT_STT_SILK_INQUIRY_NUMBER" ) );
	paint.authoredText( mallControl( shop, SILK_CHARGE_ID ), sx, sy, copy( "UIIT_STT_SILK_INQUIRY_CHARGE_SILK" ) );
	paint.authoredText( mallControl( shop, SILK_DATE_ID ), sx, sy, copy( "UIIT_STT_SILK_INQUIRY_DATE" ) );
	paint.authoredText(
		mallControl( shop, SILK_STATUS_ID ),
		sx,
		sy,
		shown?.pending ?
			copy( "UIIT_MSG_SILK_INQUIRY_WAIT" ) :
			shown && shown.rows.length === 0 ?
			copy( "UIIT_MSG_SILK_INQUIRY_NOT_INQUIRY" ) :
			""
	);
	paint.authoredText(
		mallControl( shop, SILK_TOTAL_ID ),
		sx,
		sy,
		shown ? `${shown.total}${copy( "UIIT_STT_ROLL_OF_CLOTH" )}` : ""
	);
	if ( shown ) {
		// The layout authors fourteen row bars (80..93 at y=189, step 23); the newest recorded uses fill them in order.
		for ( let index = 0; index < Math.min( shown.rows.length, ROW_BARS ); index++ ) {
			const row = shown.rows[index]!, y = sy + ROWS_Y + index * ROW_STEP;
			frame.quads.push(
				...frame.text.quads( String( index + 1 ), [ sx + 24, y, 50, 24 ], frame.full, frame.white, {
					hAlign: 1,
					vAlign: 1
				} ),
				...frame.text.quads( String( row.charged ), [ sx + 74, y, 146, 24 ], frame.full, frame.white, {
					hAlign: 1,
					vAlign: 1
				} ),
				...frame.text.quads( mallSilkHistoryDate( row.at ), [ sx + 220, y, 154, 24 ], frame.full, frame.white, {
					hAlign: 1,
					vAlign: 1
				} )
			);
		}
	}
	paint.authoredLabeledButton(
		mallControl( shop, SILK_INQUIRE_ID ),
		sx,
		sy,
		"item-mall-silk-inquire",
		copy( "UIIT_CTL_SILK_INQUIRY" ),
		!!shown?.pending || view.inventoryPending
	);
	const combo = authoredRect( mallControl( shop, SILK_PERIOD_ID ), sx, sy );
	paint.comboBox(
		combo,
		"item-mall-silk-combo",
		copy( "UIIT_STT_SILK_INQUIRY_PERIOD" ),
		copy( mallSilkPeriodTexts[view.period]! )
	);
	if ( !view.comboOpen ) return;
	const list: UiRect = [ combo[0], combo[1] + combo[3], combo[2], mallSilkPeriodTexts.length * PERIOD_STEP ];
	paint.rect( list, EMPTY_COLOR );
	frame.blocks.push( list );
	for ( let index = 0; index < mallSilkPeriodTexts.length; index++ ) {
		const cell: UiRect = [ list[0], list[1] + index * PERIOD_STEP, list[2], PERIOD_STEP ];
		if ( index === view.period ) paint.rect( cell, SELECTED_COLOR );
		frame.quads.push(
			...frame.text.quads(
				copy( mallSilkPeriodTexts[index]! ),
				[ cell[0] + 4, cell[1], cell[2] - 8, cell[3] ],
				cell,
				frame.white
			)
		);
		frame.controls.push( {
			id: "item-mall-silk-period:" + index,
			label: copy( mallSilkPeriodTexts[index]! ),
			rect: cell,
			kind: "button",
			selected: index === view.period
		} );
	}
}

/*
================
drawMallSilkPage

Both mall windows' silk list page, drawn at (sx, sy).
================
*/
export function drawMallSilkPage( frame: UiAuthoredFrame, paint: MallSilkPagePaint, view: MallSilkPageView ) {
	drawMallSilkPageShell( frame, paint, view );
}
