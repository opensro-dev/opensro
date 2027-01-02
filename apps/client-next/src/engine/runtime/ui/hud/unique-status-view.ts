/*
===========================================================================

unique-status-view.ts - the Unique Status window as draw operations

Port-only, not native (#3531). This module turns the window's state -
the worker's feed (contracts/unique-status.ts), the open tab, and the
notify draft - into a flat list of draw operations; the renderer
(ui.ts) paints them with its ordinary primitives between beginWindow
and endWindow and owns nothing else of the window. The window is the
"Unique Status" panel; every other action id is one ui.ts already
dispatches (unique-status-tab:/-mark:/-spawns/-deaths/-sound/-browser/-save/-scroll).

Row text is shaped here from the server's clock, run forward by the
caller: the Died column reads "HH:MM (x min ago)" beside the killer,
both only while the unique is dead, and the footer reminds the player the times are server time. Nothing
here knows a respawn time, and none is drawn. A unique that spawned as its
STR and INT copy takes two rows, one for each.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { type BoardOp, boardText } from "@/engine/foundation/ui/window-ops";
import type { UniqueStatusFeed } from "@/engine/contracts/unique-status";
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import {
	uniqueStatusAgo,
	uniqueStatusClock,
	uniqueStatusRows,
	uniqueStatusSpecies,
	uniqueStatusState,
	type UniqueNotifySettings,
	type UniqueStatusTab
} from "@/engine/foundation/gameplay/unique-status";
import type { BrowserNoticeState } from "./browser-notice";

type Color = readonly [number, number, number, number];

const WHITE: Color = [ 1, 1, 1, 1 ];
const HEADER: Color = [ 180 / 255, 180 / 255, 180 / 255, 1 ];
const ALIVE: Color = [ .62, 1, .62, 1 ];
const WARNING: Color = [ 1, .72, .35, 1 ];

export const UNIQUE_STATUS_WIDTH = 560;
export const UNIQUE_STATUS_PAGE_ROWS = 12;

const ROW_PITCH = 20;
const TABS_TOP = 40;
const HEAD_TOP = 78;
const LIST_TOP = 98;
const LIST_HEIGHT = UNIQUE_STATUS_PAGE_ROWS * ROW_PITCH;
const TOGGLES_TOP = LIST_TOP + LIST_HEIGHT + 12;
// Four toggle rows under the list, each a pitch apart.
const TOGGLE_ROWS = 4;
const TOGGLE_PITCH = 22;
// Room for the browser toggle's longest line.
const TOGGLE_TEXT_WIDTH = UNIQUE_STATUS_WIDTH - 54;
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

// What the browser toggle says while its notices cannot arrive.
const BROWSER_LABELS = {
	denied: "UIIT_PORT_UNIQUE_STATUS_BROWSER_BLOCKED",
	default: "UIIT_PORT_UNIQUE_STATUS_BROWSER_ASK",
	missing: "UIIT_PORT_UNIQUE_STATUS_BROWSER_MISSING"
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
	[ "alive", STATE_LABELS.alive ],
	[ "dead", STATE_LABELS.dead ],
	[ "notify", "UIIT_PORT_UNIQUE_STATUS_NOTIFY_LIST" ]
] as const;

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
	// What the browser answered about notifications.
	readonly notice: BrowserNoticeState;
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
	readonly ops: readonly BoardOp[];
	readonly list: { readonly rect: UiRect; readonly total: number; readonly page: number; };
}

/*
================
browserLabel

The browser toggle's text key: its plain name, or why no notice can
arrive while it is on. An unsaved list keeps the plain name until Save
has asked.
================
*/
function browserLabel( input: UniqueStatusViewInput ): string {
	const unasked = input.notice === "default" && input.dirty;
	if ( !input.draft.browser || input.notice === "granted" || unasked ) return "UIIT_PORT_UNIQUE_STATUS_BROWSER";
	return BROWSER_LABELS[input.notice];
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
	copy: ( key: string ) => string
): UniqueStatusView {
	const px = input.origin[0], py = input.origin[1];
	const rows = input.feed ? uniqueStatusRows( input.feed.rows, input.tab, input.draft.refs ) : [];
	const firstRow = Math.min( input.firstRow, Math.max( 0, rows.length - UNIQUE_STATUS_PAGE_ROWS ) );
	const ops: BoardOp[] = [];
	const cells = ( values: readonly string[], top: number, color: Color ) => {
		values.forEach( ( value, i ) => {
			const [left, width, hAlign] = COLUMNS[i]!;
			ops.push( boardText( value, [ px + left, top, width, ROW_PITCH ], color, hAlign ) );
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
			kind: "action",
			id: "unique-status-tab:" + tab,
			label,
			rect: [ px + 14 + i * 108, py + TABS_TOP, 100, 24 ],
			disabled: false,
			selected: input.tab === tab
		} );
	} );
	cells(
		[
			copy( "UIIT_STT_MOB_UNIQUE" ),
			copy( "UIIT_STT_LEVEL_LV" ),
			copy( "UIIT_PORT_UNIQUE_STATUS_STATUS" ),
			copy( "UIIT_PORT_UNIQUE_STATUS_DIED" ),
			copy( "UIIT_PORT_UNIQUE_HISTORY_KILLED_BY" )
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
			species = uniqueStatusSpecies( row ),
			// The unique to mark, then the row: a pair's two controls need two ids.
			markId = `unique-status-mark:${species}:${row.refObjId}`,
			marked = input.draft.refs.includes( species );
		if ( input.hover === markId ) {
			ops.push( {
				kind: "rect",
				rect: [ px + 10, top, UNIQUE_STATUS_WIDTH - 20, ROW_PITCH ],
				color: [ 1, 1, 1, .07 ]
			} );
		}
		ops.push( {
			kind: "image",
			path: tickBoxArt( "check", marked ),
			rect: [ px + 16, top + 2, 16, 16 ]
		} );
		ops.push( {
			kind: "button",
			texture: "",
			color: WHITE,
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
					`${uniqueStatusClock( row.diedAtMs )} (${
						uniqueStatusAgo( row.diedAtMs, input.serverNowMs, copy )
					})` :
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
		ops.push(
			boardText(
				copy( "UIIT_PORT_UNIQUE_STATUS_EMPTY" ),
				[ px + 14, py + LIST_TOP + 40, UNIQUE_STATUS_WIDTH - 28, 20 ],
				HEADER,
				1
			)
		);
	} else if ( rows.length === 0 ) {
		ops.push(
			boardText(
				copy( "UIIT_PORT_UNIQUE_STATUS_EMPTY_TAB" ),
				[ px + 14, py + LIST_TOP + 40, UNIQUE_STATUS_WIDTH - 28, 20 ],
				HEADER,
				1
			)
		);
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

	const browserKey = browserLabel( input );
	const toggles = [
		[ "unique-status-spawns", "UIIT_PORT_UNIQUE_STATUS_SPAWNS", input.draft.spawns ],
		[ "unique-status-deaths", "UIIT_PORT_UNIQUE_STATUS_DEATHS", input.draft.deathsToo ],
		[ "unique-status-sound", "UIIT_PORT_UNIQUE_STATUS_SOUND", input.draft.sound ],
		[ "unique-status-browser", browserKey, input.draft.browser ]
	] as const;
	toggles.forEach( ( [id, key, on], i ) => {
		const label = copy( key );
		const top = py + TOGGLES_TOP + i * TOGGLE_PITCH;
		ops.push( { kind: "image", path: tickBoxArt( "check", on ), rect: [ px + 16, top + 2, 16, 16 ] } );
		const color = key.startsWith( "UIIT_PORT_UNIQUE_STATUS_BROWSER_" ) ? WARNING : WHITE;
		ops.push( boardText( label, [ px + 40, top, TOGGLE_TEXT_WIDTH, ROW_PITCH ], color, 0 ) );
		ops.push( {
			kind: "button",
			id,
			label,
			rect: [ px + 10, top, 280, TOGGLE_PITCH ],
			texture: "",
			color: WHITE,
			selected: on
		} );
	} );
	ops.push(
		boardText(
			copy( "UIIT_PORT_UNIQUE_HISTORY_FOOTER" ),
			[ px + 14, py + FOOTER_TOP, 240, FOOTER_HEIGHT ],
			HEADER,
			0
		)
	);
	ops.push( {
		kind: "action",
		id: "unique-status-save",
		label: copy( "UIIT_PORT_UNIQUE_STATUS_SAVE" ),
		rect: [ px + UNIQUE_STATUS_WIDTH - 134, py + SAVE_TOP, 120, SAVE_HEIGHT ],
		disabled: !input.dirty && browserKey !== BROWSER_LABELS.default,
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
