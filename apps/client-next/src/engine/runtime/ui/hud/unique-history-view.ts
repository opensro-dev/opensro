/*
===========================================================================

unique-history-view.ts - the Unique History window as draw operations

Port-only, not native (#4961). This module turns the window's state -
the worker's feed (contracts/unique-history.ts) and the first visible
row - into a flat list of draw operations; the renderer (ui.ts) paints
them with its ordinary primitives between beginWindow and endWindow
and owns nothing else of the window. The window is the "Unique
History" panel; every other action id is one ui.ts already dispatches
(unique-history-scroll).

Row text is shaped here from the server's clock, run forward by the
caller: the Time column reads "HH:MM (x min ago)", and the footer
reminds the player the times are server time. Nothing here knows a
respawn time, and none is drawn.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { UniqueHistoryFeed } from "@/engine/contracts/unique-history";
import { uniqueHistoryWhen } from "@/engine/foundation/gameplay/unique-history";
import { uniqueHistoryCopy } from "@/engine/foundation/ui/unique-history-copy";

type Color = readonly [number, number, number, number];

/*
================
UniqueHistoryOp

One draw operation, in screen pixels. "box" is the window frame with
its title and close button; "scrollbar" is a hit area as well as
pixels. ui.ts paints them with its ordinary window primitives.
================
*/
export type UniqueHistoryOp =
	| { readonly kind: "box"; readonly title: string; readonly rect: UiRect; }
	| {
		readonly kind: "text";
		readonly value: string;
		readonly rect: UiRect;
		readonly color: Color;
		readonly hAlign: number;
		readonly vAlign: number;
	}
	| { readonly kind: "rect"; readonly rect: UiRect; readonly color: Color; }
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

export const UNIQUE_HISTORY_WIDTH = 560;
export const UNIQUE_HISTORY_PAGE_ROWS = 12;

const ROW_PITCH = 20;
const HEAD_TOP = 40;
const LIST_TOP = 60;
const LIST_HEIGHT = UNIQUE_HISTORY_PAGE_ROWS * ROW_PITCH;

export const UNIQUE_HISTORY_HEIGHT = LIST_TOP + LIST_HEIGHT + 44;

// [left, width, hAlign] of the name, killer and time columns.
const COLUMNS = [
	[ 14, 246, 0 ],
	[ 268, 140, 0 ],
	[ 416, 130, 0 ]
] as const;

/*
================
UniqueHistoryViewInput

What the window draws this frame: where it sits, the feed (null while
the shard has sent no answer), the first visible row, and the server's
clock run forward to now.
================
*/
export interface UniqueHistoryViewInput {
	readonly origin: UiRect;
	readonly feed: UniqueHistoryFeed | null;
	readonly firstRow: number;
	readonly serverNowMs: number;
}

/*
================
UniqueHistoryView

The operations, and the list's geometry the renderer's wheel and
thumb routing scrolls by.
================
*/
export interface UniqueHistoryView {
	readonly ops: readonly UniqueHistoryOp[];
	readonly list: { readonly rect: UiRect; readonly total: number; readonly page: number; };
}

/*
================
uniqueHistoryView

The whole window as operations. The first row is clamped here so the
list never scrolls past its end.
================
*/
export function uniqueHistoryView(
	input: UniqueHistoryViewInput,
	copy: ( key: string ) => string = uniqueHistoryCopy
): UniqueHistoryView {
	const px = input.origin[0], py = input.origin[1];
	const kills = input.feed ? input.feed.kills : [];
	const firstRow = Math.min( input.firstRow, Math.max( 0, kills.length - UNIQUE_HISTORY_PAGE_ROWS ) );
	const ops: UniqueHistoryOp[] = [];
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
		title: copy( "UIIT_PORT_UNIQUE_HISTORY_TITLE" ),
		rect: [ px, py, UNIQUE_HISTORY_WIDTH, UNIQUE_HISTORY_HEIGHT ]
	} );
	cells(
		[
			copy( "UIIT_PORT_UNIQUE_HISTORY_UNIQUE" ),
			copy( "UIIT_PORT_UNIQUE_HISTORY_KILLED_BY" ),
			copy( "UIIT_PORT_UNIQUE_HISTORY_TIME" )
		],
		py + HEAD_TOP,
		HEADER
	);
	ops.push( {
		kind: "rect",
		rect: [ px + 10, py + LIST_TOP - 3, UNIQUE_HISTORY_WIDTH - 20, 1 ],
		color: HEADER
	} );

	kills.slice( firstRow, firstRow + UNIQUE_HISTORY_PAGE_ROWS ).forEach( ( kill, i ) => {
		const top = py + LIST_TOP + i * ROW_PITCH;
		cells(
			[
				kill.name,
				kill.killer || "-",
				uniqueHistoryWhen( kill.atMs, input.serverNowMs )
			],
			top,
			WHITE
		);
	} );
	if ( !input.feed ) {
		ops.push( {
			kind: "text",
			value: copy( "UIIT_PORT_UNIQUE_HISTORY_WAITING" ),
			rect: [ px + 14, py + LIST_TOP + 40, UNIQUE_HISTORY_WIDTH - 28, 20 ],
			color: HEADER,
			hAlign: 1,
			vAlign: 1
		} );
	} else if ( kills.length === 0 ) {
		ops.push( {
			kind: "text",
			value: copy( "UIIT_PORT_UNIQUE_HISTORY_EMPTY" ),
			rect: [ px + 14, py + LIST_TOP + 40, UNIQUE_HISTORY_WIDTH - 28, 20 ],
			color: HEADER,
			hAlign: 1,
			vAlign: 1
		} );
	}

	if ( kills.length > UNIQUE_HISTORY_PAGE_ROWS ) {
		ops.push( {
			kind: "scrollbar",
			id: "unique-history-scroll",
			rect: [ px + UNIQUE_HISTORY_WIDTH - 30, py + LIST_TOP + 16, 16, LIST_HEIGHT - 32 ],
			total: kills.length,
			page: UNIQUE_HISTORY_PAGE_ROWS,
			// The bar counts down from the top row the list shows last:
			// chatScrollbar's value names rows below the thumb.
			value: kills.length - UNIQUE_HISTORY_PAGE_ROWS - firstRow
		} );
	}

	ops.push( {
		kind: "text",
		value: copy( "UIIT_PORT_UNIQUE_HISTORY_FOOTER" ),
		rect: [ px + 14, py + UNIQUE_HISTORY_HEIGHT - 36, 240, 16 ],
		color: HEADER,
		hAlign: 0,
		vAlign: 1
	} );

	return {
		ops,
		list: {
			rect: [ px + 10, py + LIST_TOP, UNIQUE_HISTORY_WIDTH - 20, LIST_HEIGHT ],
			total: kills.length,
			page: UNIQUE_HISTORY_PAGE_ROWS
		}
	};
}
