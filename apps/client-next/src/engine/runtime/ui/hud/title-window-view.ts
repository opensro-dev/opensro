/*
===========================================================================

title-window-view.ts - the Title window as draw operations

The later client's title window (#3502), shipped on. This module
turns the window's state - the worker's feed
(contracts/title-window.ts), the picked row and the first visible
row - into a flat list of draw operations; the renderer (ui.ts)
paints them with its ordinary primitives between beginWindow and
endWindow and owns nothing else of the window. The window is the
"Title" panel.

The later client's window files its titles under five categories
(UIIT_STT_TITLE_CATEGORY_0..4); the port lists the owned set in
grant order instead - the snapshot's order verbatim - and spends
no invented tab labels on it. Each row shows the worn mark, the
title's label and when it was granted (the record's use time,
UIIT_STT_TITLE_USE_TIME); the later window's feat column has no
grant source in the snapshot and is not drawn. An owned id the
server's table no longer carries has no label and lists by id.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { TitleWindowFeed } from "@/engine/contracts/title-window";
import { titleGrantedText, titleLabel } from "@/engine/foundation/gameplay/title-format";

type Color = readonly [number, number, number, number];

/*
================
TitleWindowOp

One draw operation, in screen pixels. "box" is the window frame
with its title and close button; "row" is one owned title's hit
area (selected while it is the pick); "scrollbar" is a hit area
as well as pixels. ui.ts paints them with its ordinary window
primitives.
================
*/
export type TitleWindowOp =
	| { readonly kind: "box"; readonly title: string; readonly rect: UiRect; }
	| {
		readonly kind: "button";
		readonly id: string;
		readonly label: string;
		readonly rect: UiRect;
		readonly selected: boolean;
	}
	| {
		readonly kind: "text";
		readonly value: string;
		readonly rect: UiRect;
		readonly color: Color;
		readonly hAlign: number;
		readonly vAlign: number;
	}
	| { readonly kind: "rect"; readonly rect: UiRect; readonly color: Color; }
	| { readonly kind: "row"; readonly id: string; readonly rect: UiRect; readonly selected: boolean; }
	| {
		readonly kind: "scrollbar";
		readonly id: string;
		readonly rect: UiRect;
		readonly total: number;
		readonly page: number;
		readonly value: number;
	};

const WHITE: Color = [ 1, 1, 1, 1 ];
const HEADER: Color = [ 180 / 255, 180 / 255, 180 / 255, 1 ];
const WORN: Color = [ 1, 200 / 255, 60 / 255, 1 ];
const PICKED: Color = [ 1, 1, 1, 0.15 ];

export const TITLE_WINDOW_WIDTH = 480;
export const TITLE_WINDOW_PAGE_ROWS = 10;

const ROW_PITCH = 20;
const HEAD_TOP = 40;
const LIST_TOP = 60;
const LIST_HEIGHT = TITLE_WINDOW_PAGE_ROWS * ROW_PITCH;
const BUTTON_TOP = LIST_TOP + LIST_HEIGHT + 10;
const BUTTON_WIDTH = 110;
const BUTTON_HEIGHT = 24;

export const TITLE_WINDOW_HEIGHT = BUTTON_TOP + BUTTON_HEIGHT + 14;

// [left, width, hAlign] of the worn, title and acquired columns.
const COLUMNS = [
	[ 14, 52, 0 ],
	[ 74, 226, 0 ],
	[ 308, 158, 0 ]
] as const;

/*
================
TitleWindowViewInput

What the window draws this frame: where it sits, the feed (null
while the shard has sent no answer), the picked title's id and
the first visible row.
================
*/
export interface TitleWindowViewInput {
	readonly origin: UiRect;
	readonly feed: TitleWindowFeed | null;
	readonly selectedId: number;
	readonly firstRow: number;
}

/*
================
TitleWindowView

The operations, the list's geometry the renderer's wheel and
thumb routing scrolls by, and the ids its visible rows carried
(the row picks read them).
================
*/
export interface TitleWindowView {
	readonly ops: readonly TitleWindowOp[];
	readonly list: { readonly rect: UiRect; readonly total: number; readonly page: number; };
	readonly ids: readonly number[];
}

/*
================
titleRowLabel

One row's title cell: the format's bracketed label, or the id
itself where the server's table carries no label for it.
================
*/
function titleRowLabel( format: string, id: number ): string {
	return titleLabel( format ) || `Title ${id}`;
}

/*
================
titleWindowView

The whole window as operations. The feed's rows are the owned set
in grant order (the snapshot's order verbatim); the worn row
carries its mark in gold.
================
*/
export function titleWindowView( input: TitleWindowViewInput ): TitleWindowView {
	const px = input.origin[0], py = input.origin[1];
	const rows = input.feed?.rows ?? [];
	const firstRow = Math.min( input.firstRow, Math.max( 0, rows.length - TITLE_WINDOW_PAGE_ROWS ) );
	const visible = rows.slice( firstRow, firstRow + TITLE_WINDOW_PAGE_ROWS );
	const ops: TitleWindowOp[] = [];
	const cells = ( values: readonly string[], top: number, color: Color ) => {
		values.forEach( ( value, i ) => {
			const [left, width, hAlign] = COLUMNS[i]!;
			ops.push( {
				kind: "text",
				value,
				rect: [ px + left, top, width, ROW_PITCH ],
				color,
				hAlign,
				vAlign: 1
			} );
		} );
	};

	ops.push( {
		kind: "box",
		title: "Title",
		rect: [ px, py, TITLE_WINDOW_WIDTH, TITLE_WINDOW_HEIGHT ]
	} );
	cells( [ "", "Title", "Acquired" ], py + HEAD_TOP, HEADER );
	ops.push( {
		kind: "rect",
		rect: [ px + 10, py + LIST_TOP - 3, TITLE_WINDOW_WIDTH - 20, 1 ],
		color: HEADER
	} );

	visible.forEach( ( row, i ) => {
		const top = py + LIST_TOP + i * ROW_PITCH;
		const picked = row.id === input.selectedId;
		if ( picked ) {
			ops.push( { kind: "rect", rect: [ px + 10, top, TITLE_WINDOW_WIDTH - 20, ROW_PITCH ], color: PICKED } );
		}
		ops.push( {
			kind: "row",
			id: `title-window-row:${i}`,
			rect: [ px + 10, top, TITLE_WINDOW_WIDTH - 20, ROW_PITCH ],
			selected: picked
		} );
		cells(
			[
				row.id === input.feed?.wornId ? "Worn" : "",
				titleRowLabel( row.format, row.id ),
				titleGrantedText( row.grantedAtMs )
			],
			top,
			row.id === input.feed?.wornId ? WORN : WHITE
		);
	} );
	if ( !input.feed ) {
		ops.push( {
			kind: "text",
			value: "Waiting for the shard's answer.",
			rect: [ px + 14, py + LIST_TOP + 40, TITLE_WINDOW_WIDTH - 28, 20 ],
			color: HEADER,
			hAlign: 1,
			vAlign: 1
		} );
	} else if ( rows.length === 0 ) {
		ops.push( {
			kind: "text",
			value: "No titles yet.",
			rect: [ px + 14, py + LIST_TOP + 40, TITLE_WINDOW_WIDTH - 28, 20 ],
			color: HEADER,
			hAlign: 1,
			vAlign: 1
		} );
	}

	if ( rows.length > TITLE_WINDOW_PAGE_ROWS ) {
		ops.push( {
			kind: "scrollbar",
			id: "title-window-scroll",
			rect: [ px + TITLE_WINDOW_WIDTH - 30, py + LIST_TOP + 16, 16, LIST_HEIGHT - 32 ],
			total: rows.length,
			page: TITLE_WINDOW_PAGE_ROWS,
			// The bar counts down from the top row the list shows last:
			// chatScrollbar's value names rows below the thumb.
			value: rows.length - TITLE_WINDOW_PAGE_ROWS - firstRow
		} );
	}

	ops.push( {
		kind: "text",
		value: "The titles this character owns, in the order granted.",
		rect: [ px + 14, py + BUTTON_TOP + 4, 240, 16 ],
		color: HEADER,
		hAlign: 0,
		vAlign: 1
	} );
	ops.push( {
		kind: "button",
		id: "title-window-untitle",
		label: "Untitle",
		rect: [ px + TITLE_WINDOW_WIDTH - 14 - BUTTON_WIDTH * 2 - 8, py + BUTTON_TOP, BUTTON_WIDTH, BUTTON_HEIGHT ],
		selected: false
	} );
	ops.push( {
		kind: "button",
		id: "title-window-wear",
		label: "Wear",
		rect: [ px + TITLE_WINDOW_WIDTH - 14 - BUTTON_WIDTH, py + BUTTON_TOP, BUTTON_WIDTH, BUTTON_HEIGHT ],
		selected: false
	} );

	return {
		ops,
		list: {
			rect: [ px + 10, py + LIST_TOP, TITLE_WINDOW_WIDTH - 20, LIST_HEIGHT ],
			total: rows.length,
			page: TITLE_WINDOW_PAGE_ROWS
		},
		ids: visible.map( row => row.id )
	};
}
