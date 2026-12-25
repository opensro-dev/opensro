/*
===========================================================================

dynamic-ranking-view.ts - the Dynamic Ranking window as draw operations

Port-only, not native (#4960). This module turns the window's state -
the worker's feed (contracts/dynamic-ranking.ts), the board on show
and the first visible row - into a flat list of draw operations; the
renderer (ui.ts) paints them with its ordinary primitives between
beginWindow and endWindow and owns nothing else of the window. The
window is the "Dynamic Ranking" panel; every other action id is one
ui.ts already dispatches (dynamic-ranking-*).

Rows are the server's order verbatim - rank is position - and the
footer states the refresh rule the window runs, so a player knows the
board is live rather than a snapshot.

===========================================================================
*/
import { emblem, JADE, AMBER, SKY, INK, STRIPE } from "@/engine/foundation/ui/board-art";
import type { UiRect } from "@/engine/contracts/ui";
import type { DynamicRankingBoard, DynamicRankingFeed } from "@/engine/contracts/dynamic-ranking";
import { DYNAMIC_RANKING_BOARDS } from "@/engine/foundation/gameplay/dynamic-ranking";

type Color = readonly [number, number, number, number];

/*
================
DynamicRankingOp

One draw operation, in screen pixels. "box" is the window frame with
its title and close button; "button" is a board tab; "scrollbar" is
a hit area as well as pixels. ui.ts paints them with its ordinary
window primitives.
================
*/
export type DynamicRankingOp =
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

export const DYNAMIC_RANKING_WIDTH = 560;
export const DYNAMIC_RANKING_PAGE_ROWS = 12;

const ROW_PITCH = 20;
const TAB_TOP = 36;
const TAB_HEIGHT = 24;
const HEAD_TOP = 68;
const LIST_TOP = 88;
const LIST_HEIGHT = DYNAMIC_RANKING_PAGE_ROWS * ROW_PITCH;

export const DYNAMIC_RANKING_HEIGHT = LIST_TOP + LIST_HEIGHT + 44;

// [left, width, hAlign] of the rank, name, level and kills columns.
const COLUMNS = [
	[ 14, 52, 0 ],
	[ 74, 240, 0 ],
	[ 322, 80, 0 ],
	[ 410, 136, 0 ]
] as const;

/*
================
DynamicRankingViewInput

What the window draws this frame: where it sits, the board on show,
the feed (null while the shard has sent no answer for it), and the
first visible row.
================
*/
export interface DynamicRankingViewInput {
	readonly origin: UiRect;
	readonly board: DynamicRankingBoard;
	readonly feed: DynamicRankingFeed | null;
	readonly firstRow: number;
}

/*
================
DynamicRankingView

The operations, and the list's geometry the renderer's wheel and
thumb routing scrolls by.
================
*/
export interface DynamicRankingView {
	readonly ops: readonly DynamicRankingOp[];
	readonly list: { readonly rect: UiRect; readonly total: number; readonly page: number; };
}

/*
================
dynamicRankingView

The whole window as operations. The feed's rows are already the
board's top fifty in order; rank is position. A feed for another
board reads as no answer yet - the window asked for this one.
================
*/
export function dynamicRankingView(
	input: DynamicRankingViewInput,
	copy: ( key: string ) => string
): DynamicRankingView {
	const px = input.origin[0], py = input.origin[1];
	const rows = input.feed && input.feed.board === input.board ? input.feed.rows : [];
	const waiting = !input.feed || input.feed.board !== input.board;
	const firstRow = Math.min( input.firstRow, Math.max( 0, rows.length - DYNAMIC_RANKING_PAGE_ROWS ) );
	const ops: DynamicRankingOp[] = [];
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
		title: copy( "UIIT_PORT_DYNAMIC_RANKING_TITLE" ),
		rect: [ px, py, DYNAMIC_RANKING_WIDTH, DYNAMIC_RANKING_HEIGHT ]
	} );
	DYNAMIC_RANKING_BOARDS.forEach( ( entry, i ) => {
		ops.push( {
			kind: "button",
			id: `dynamic-ranking-board-${entry.board}`,
			label: copy( entry.label ),
			rect: [ px + 14 + i * 140, py + TAB_TOP, 132, TAB_HEIGHT ],
			selected: entry.board === input.board
		} );
	} );
	ops.push( { kind: "rect", rect: [ px + 10, py + HEAD_TOP, DYNAMIC_RANKING_WIDTH - 20, ROW_PITCH ], color: INK } );
	const peak = Math.max( 1, ...rows.map( row => row.uniqueKills ) );
	cells(
		[
			copy( "UIIT_CTL_TC_HONOR_RANK" ),
			copy( "UIIT_STT_TITLE" ),
			copy( "UIIT_STT_LEVEL" ),
			copy( "UIIT_PORT_DYNAMIC_RANKING_COL_UNIQUE_KILLS" )
		],
		py + HEAD_TOP,
		HEADER
	);
	ops.push( {
		kind: "rect",
		rect: [ px + 10, py + LIST_TOP - 3, DYNAMIC_RANKING_WIDTH - 20, 1 ],
		color: HEADER
	} );

	rows.slice( firstRow, firstRow + DYNAMIC_RANKING_PAGE_ROWS ).forEach( ( row, i ) => {
		const top = py + LIST_TOP + i * ROW_PITCH;
		const place = firstRow + i;
		const accent = place === 0 ? AMBER : place === 1 ? SKY : JADE;
		if ( i % 2 ) {
			ops.push( { kind: "rect", rect: [ px + 10, top, DYNAMIC_RANKING_WIDTH - 44, ROW_PITCH ], color: STRIPE } );
		}
		if ( place < 3 ) ops.push( ...emblem( place === 0 ? "crown" : "medal", px + 48, top + 6, accent ) );
		if ( row.uniqueKills ) {
			ops.push( {
				kind: "rect",
				rect: [ px + 464, top + 8, Math.max( 1, Math.round( 52 * row.uniqueKills / peak ) ), 3 ],
				color: accent
			} );
		}
		cells(
			[
				String( firstRow + i + 1 ),
				row.name,
				String( row.level ),
				String( row.uniqueKills )
			],
			top,
			WHITE
		);
	} );
	if ( waiting ) {
		ops.push( {
			kind: "text",
			value: copy( "UIIT_PORT_DYNAMIC_RANKING_WAITING" ),
			rect: [ px + 14, py + LIST_TOP + 40, DYNAMIC_RANKING_WIDTH - 28, 20 ],
			color: HEADER,
			hAlign: 1,
			vAlign: 1
		} );
	} else if ( rows.length === 0 ) {
		ops.push( {
			kind: "text",
			value: copy( "UIIT_PORT_DYNAMIC_RANKING_EMPTY" ),
			rect: [ px + 14, py + LIST_TOP + 40, DYNAMIC_RANKING_WIDTH - 28, 20 ],
			color: HEADER,
			hAlign: 1,
			vAlign: 1
		} );
	}

	if ( rows.length > DYNAMIC_RANKING_PAGE_ROWS ) {
		ops.push( {
			kind: "scrollbar",
			id: "dynamic-ranking-scroll",
			rect: [ px + DYNAMIC_RANKING_WIDTH - 30, py + LIST_TOP + 16, 16, LIST_HEIGHT - 32 ],
			total: rows.length,
			page: DYNAMIC_RANKING_PAGE_ROWS,
			// The bar counts down from the top row the list shows last:
			// chatScrollbar's value names rows below the thumb.
			value: rows.length - DYNAMIC_RANKING_PAGE_ROWS - firstRow
		} );
	}

	ops.push( {
		kind: "text",
		value: copy( "UIIT_PORT_DYNAMIC_RANKING_FOOTNOTE" ),
		rect: [ px + 14, py + DYNAMIC_RANKING_HEIGHT - 36, 300, 16 ],
		color: HEADER,
		hAlign: 0,
		vAlign: 1
	} );

	return {
		ops,
		list: {
			rect: [ px + 10, py + LIST_TOP, DYNAMIC_RANKING_WIDTH - 20, LIST_HEIGHT ],
			total: rows.length,
			page: DYNAMIC_RANKING_PAGE_ROWS
		}
	};
}
