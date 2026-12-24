/*
===========================================================================

unique-status-view.ts - the Unique Status window as draw operations

Port-only, not native (#3531). This module turns the window's state -
the worker's feed (contracts/unique-status.ts), the open tab, and the
notify draft - into a flat list of draw operations; the renderer
(ui.ts) paints them with its ordinary primitives between beginWindow
and endWindow and owns nothing else of the window. The window is the
"Unique Status" panel; every other action id is one ui.ts already
dispatches (unique-status-tab:/-mark:/-spawns/-deaths/-browser/-save/-scroll).

Row text is shaped here from the server's clock, run forward by the
caller: the Died column reads "HH:MM (x min ago)" beside the killer,
both only while the unique is dead, and the footer reminds the player the times are server time. Nothing
here knows a respawn time, and none is drawn.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { UniqueStatusFeed } from "@/engine/contracts/unique-status";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { uniqueStatusCopy } from "@/engine/foundation/ui/unique-status-copy";
import {
	uniqueStatusAgo,
	uniqueStatusClock,
	uniqueStatusRows,
	uniqueStatusState,
	type UniqueNotifySettings,
	type UniqueStatusTab
} from "@/engine/foundation/gameplay/unique-status";

type Color = readonly [number, number, number, number];

const WHITE: Color = [ 1, 1, 1, 1 ];
const HEADER: Color = [ 180 / 255, 180 / 255, 180 / 255, 1 ];
const ALIVE: Color = [ .62, 1, .62, 1 ];
const CHECK_ON = nativeImage( "Media/interface/ifcommon/com_checkbutton_on.ddj" );
const CHECK_OFF = nativeImage( "Media/interface/ifcommon/com_checkbutton_off.ddj" );

export const UNIQUE_STATUS_WIDTH = 560;
export const UNIQUE_STATUS_PAGE_ROWS = 12;

const ROW_PITCH = 20;
const TABS_TOP = 40;
const HEAD_TOP = 78;
const LIST_TOP = 98;
const LIST_HEIGHT = UNIQUE_STATUS_PAGE_ROWS * ROW_PITCH;
const TOGGLES_TOP = LIST_TOP + LIST_HEIGHT + 12;
// Three toggle rows under the list, each a pitch apart.
const TOGGLE_ROWS = 3;
const TOGGLE_PITCH = 22;
// The footer line and the Save button sit below the last toggle row, so
// the footer never runs into "Browser notifications" (#5856).
const FOOTER_TOP = TOGGLES_TOP + TOGGLE_ROWS * TOGGLE_PITCH + 6;
const FOOTER_HEIGHT = 16;
const SAVE_TOP = FOOTER_TOP - 4;
const SAVE_HEIGHT = 24;
export const UNIQUE_STATUS_HEIGHT = SAVE_TOP + SAVE_HEIGHT + 14;
// The status column's words (uniqueStatusState), as keys.
const STATE_LABELS = {
	alive: "UIIT_PORT_UNIQUE_STATUS_ALIVE",
	dead: "UIIT_PORT_UNIQUE_STATUS_DEAD",
	waiting: "UIIT_PORT_UNIQUE_STATUS_WAITING"
} as const;

// [left, width, hAlign] of the name, level, status, died and killer columns.
const COLUMNS = [
	[ 42, 176, 0 ],
	[ 222, 44, 2 ],
	[ 272, 62, 0 ],
	[ 340, 112, 0 ],
	[ 458, 92, 0 ]
] as const;

const TABS = [
	[ "all", "UIIT_PORT_UNIQUE_STATUS_ALL" ],
	[ "alive", "UIIT_PORT_UNIQUE_STATUS_ALIVE" ],
	[ "dead", "UIIT_PORT_UNIQUE_STATUS_DEAD" ],
	[ "notify", "UIIT_PORT_UNIQUE_STATUS_NOTIFY_LIST" ]
] as const;

/*
================
UniqueStatusOp

One draw operation, in screen pixels. "box" is the window frame with
its title and close button; "button", "hit" and "scrollbar" are hit
areas as well as pixels (a "hit" paints nothing itself: its checkbox
or label is a separate op).
================
*/
export type UniqueStatusOp =
	| { readonly kind: "box"; readonly title: string; readonly rect: UiRect; }
	| {
		readonly kind: "button";
		readonly id: string;
		readonly label: string;
		readonly rect: UiRect;
		readonly disabled: boolean;
		readonly selected: boolean;
	}
	| { readonly kind: "image"; readonly path: string; readonly rect: UiRect; }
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
		readonly kind: "hit";
		readonly id: string;
		readonly label: string;
		readonly rect: UiRect;
		readonly selected: boolean;
	}
	| {
		readonly kind: "scrollbar";
		readonly id: string;
		readonly rect: UiRect;
		readonly total: number;
		readonly page: number;
		readonly value: number;
	};

/*
================
UniqueStatusViewInput

What the window draws this frame: where it sits, the feed (null while
the shard has sent none), the tab and first row, the notify draft, and
the server's clock run forward to now.
================
*/
export interface UniqueStatusViewInput {
	readonly origin: UiRect;
	readonly feed: UniqueStatusFeed | null;
	readonly tab: UniqueStatusTab;
	readonly firstRow: number;
	// The notify draft being edited (the saved list's shape).
	readonly draft: UniqueNotifySettings;
	readonly dirty: boolean;
	readonly hover: string | null;
	readonly serverNowMs: number;
}

/*
================
UniqueStatusView

The operations, and the list's geometry the renderer's wheel and
thumb routing scrolls by.
================
*/
export interface UniqueStatusView {
	readonly ops: readonly UniqueStatusOp[];
	readonly list: { readonly rect: UiRect; readonly total: number; readonly page: number; };
}

/*
================
uniqueStatusView

The whole window as operations, tabs first and the Save last. The
first row is clamped here so the list never scrolls past its end.
================
*/
export function uniqueStatusView(
	input: UniqueStatusViewInput,
	copy: ( key: string ) => string = uniqueStatusCopy
): UniqueStatusView {
	const px = input.origin[0], py = input.origin[1];
	const rows = input.feed ? uniqueStatusRows( input.feed.rows, input.tab, input.draft.refs ) : [];
	const firstRow = Math.min( input.firstRow, Math.max( 0, rows.length - UNIQUE_STATUS_PAGE_ROWS ) );
	const ops: UniqueStatusOp[] = [];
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
		title: copy( "UIIT_PORT_UNIQUE_STATUS_TITLE" ),
		rect: [ px, py, UNIQUE_STATUS_WIDTH, UNIQUE_STATUS_HEIGHT ]
	} );
	TABS.forEach( ( [tab, key], i ) => {
		const label = copy( key );
		ops.push( {
			kind: "button",
			id: "unique-status-tab:" + tab,
			label,
			rect: [ px + 14 + i * 108, py + TABS_TOP, 100, 24 ],
			disabled: false,
			selected: input.tab === tab
		} );
	} );
	cells(
		[
			copy( "UIIT_PORT_UNIQUE_STATUS_UNIQUE" ),
			copy( "UIIT_PORT_UNIQUE_STATUS_LEVEL" ),
			copy( "UIIT_PORT_UNIQUE_STATUS_STATUS" ),
			copy( "UIIT_PORT_UNIQUE_STATUS_DIED" ),
			copy( "UIIT_PORT_UNIQUE_STATUS_KILLED_BY" )
		],
		py + HEAD_TOP,
		HEADER
	);
	ops.push( {
		kind: "rect",
		rect: [ px + 10, py + LIST_TOP - 3, UNIQUE_STATUS_WIDTH - 20, 1 ],
		color: HEADER
	} );

	rows.slice( firstRow, firstRow + UNIQUE_STATUS_PAGE_ROWS ).forEach( ( row, i ) => {
		const top = py + LIST_TOP + i * ROW_PITCH,
			markId = "unique-status-mark:" + row.refObjId,
			marked = input.draft.refs.includes( row.refObjId );
		if ( input.hover === markId ) {
			ops.push( {
				kind: "rect",
				rect: [ px + 10, top, UNIQUE_STATUS_WIDTH - 20, ROW_PITCH ],
				color: [ 1, 1, 1, .07 ]
			} );
		}
		ops.push( {
			kind: "image",
			path: marked ? CHECK_ON : CHECK_OFF,
			rect: [ px + 16, top + 2, 16, 16 ]
		} );
		ops.push( {
			kind: "hit",
			id: markId,
			label: row.name,
			rect: [ px + 10, top, 218, ROW_PITCH ],
			selected: marked
		} );
		cells(
			[
				row.name,
				String( row.level ),
				copy( STATE_LABELS[uniqueStatusState( row )] ),
				!row.alive && row.diedAtMs > 0 ?
					`${uniqueStatusClock( row.diedAtMs )} (${uniqueStatusAgo( row.diedAtMs, input.serverNowMs )})` :
					"-",
				// The killer belongs to the death the Died column shows: a
				// respawned unique keeps its last kill on record, but its
				// row reads Alive and names nobody.
				!row.alive && row.killer ? row.killer : "-"
			],
			top,
			row.alive ? ALIVE : WHITE
		);
	} );
	if ( !input.feed ) {
		ops.push( {
			kind: "text",
			value: copy( "UIIT_PORT_UNIQUE_STATUS_EMPTY" ),
			rect: [ px + 14, py + LIST_TOP + 40, UNIQUE_STATUS_WIDTH - 28, 20 ],
			color: HEADER,
			hAlign: 1,
			vAlign: 1
		} );
	} else if ( rows.length === 0 ) {
		ops.push( {
			kind: "text",
			value: copy( "UIIT_PORT_UNIQUE_STATUS_EMPTY_TAB" ),
			rect: [ px + 14, py + LIST_TOP + 40, UNIQUE_STATUS_WIDTH - 28, 20 ],
			color: HEADER,
			hAlign: 1,
			vAlign: 1
		} );
	}

	if ( rows.length > UNIQUE_STATUS_PAGE_ROWS ) {
		ops.push( {
			kind: "scrollbar",
			id: "unique-status-scroll",
			rect: [ px + UNIQUE_STATUS_WIDTH - 30, py + LIST_TOP + 16, 16, LIST_HEIGHT - 32 ],
			total: rows.length,
			page: UNIQUE_STATUS_PAGE_ROWS,
			// The bar counts down from the top row the list shows last:
			// chatScrollbar's value names rows below the thumb.
			value: rows.length - UNIQUE_STATUS_PAGE_ROWS - firstRow
		} );
	}

	const toggles = [
		[ "unique-status-spawns", "UIIT_PORT_UNIQUE_STATUS_SPAWNS", input.draft.spawns ],
		[ "unique-status-deaths", "UIIT_PORT_UNIQUE_STATUS_DEATHS", input.draft.deathsToo ],
		[ "unique-status-browser", "UIIT_PORT_UNIQUE_STATUS_BROWSER", input.draft.browser ]
	] as const;
	toggles.forEach( ( [id, key, on], i ) => {
		const label = copy( key );
		const top = py + TOGGLES_TOP + i * TOGGLE_PITCH;
		ops.push( { kind: "image", path: on ? CHECK_ON : CHECK_OFF, rect: [ px + 16, top + 2, 16, 16 ] } );
		ops.push( {
			kind: "text",
			value: label,
			rect: [ px + 40, top, 240, ROW_PITCH ],
			color: WHITE,
			hAlign: 0,
			vAlign: 1
		} );
		ops.push( { kind: "hit", id, label, rect: [ px + 10, top, 280, TOGGLE_PITCH ], selected: on } );
	} );
	ops.push( {
		kind: "text",
		value: copy( "UIIT_PORT_UNIQUE_STATUS_FOOTER" ),
		rect: [ px + 14, py + FOOTER_TOP, 240, FOOTER_HEIGHT ],
		color: HEADER,
		hAlign: 0,
		vAlign: 1
	} );
	ops.push( {
		kind: "button",
		id: "unique-status-save",
		label: copy( "UIIT_PORT_UNIQUE_STATUS_SAVE" ),
		rect: [ px + UNIQUE_STATUS_WIDTH - 134, py + SAVE_TOP, 120, SAVE_HEIGHT ],
		disabled: !input.dirty,
		selected: false
	} );

	return {
		ops,
		list: {
			rect: [ px + 10, py + LIST_TOP, UNIQUE_STATUS_WIDTH - 20, LIST_HEIGHT ],
			total: rows.length,
			page: UNIQUE_STATUS_PAGE_ROWS
		}
	};
}
