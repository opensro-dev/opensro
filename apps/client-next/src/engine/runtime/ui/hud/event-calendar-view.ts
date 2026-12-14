/*
===========================================================================

event-calendar-view.ts - the Event Calendar window as draw operations

Port-only, not native (#3532). Turns the calendar's feed state
(hud/event-calendar-hud.ts) and the server clock into a flat list of
draw operations; the renderer (ui.ts) paints them with its ordinary
primitives and owns nothing else of the window. The plates are the
native option window's tile (GDR_OPTION_BGTILE, a CIFNormalTile) under
seven day columns, today first and washed gold, with the selected
event's detail under the grid. All times are the feed's server time.

===========================================================================
*/

import { emblem, SKY, JADE } from "@/engine/foundation/ui/board-art";
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { textLines } from "@/engine/foundation/ui/text-lines";
import {
	clockText,
	dateText,
	dayClockText,
	dayHeading,
	eventStatusText,
	spanText,
	type CalendarDay,
	type CalendarEvent
} from "@/engine/foundation/ui/event-calendar";

type Color = readonly [number, number, number, number];

export const EVENT_CALENDAR_WIDTH = 780;
export const EVENT_CALENDAR_HEIGHT = 538;
// One day column, and the most event rows it lists before "+N more".
const COLUMN_WIDTH = 102;
const COLUMN_GAP = 6;
const MAX_LISTED = 6;
// The grid plate's height, and the detail plate's top under it.
const GRID_HEIGHT = 336;
const DETAIL_TOP = 44 + GRID_HEIGHT + 10;
// An event row: its button, the pitch between rows, one text line, and
// the most lines a title wraps to inside the button.
const ROW_HEIGHT = 42;
const ROW_PITCH = 46;
const LINE_HEIGHT = 12;
const TITLE_LINES = 2;
const ROW_PADDING = 5;
const ELLIPSIS = "...";
const EVENT_SKIN = nativeImage( "Media/interface/option/opt_key02.ddj" );

const WHITE: Color = [ 1, 1, 1, 1 ];
const GOLD: Color = [ 1, .85, .5, 1 ];
const DIM: Color = [ .72, .72, .72, 1 ];
const GREEN: Color = [ .55, 1, .55, 1 ];
const TODAY_TINT: Color = [ 1, .85, .5, .08 ];

/*
================
EventCalendarOp

One draw operation, in screen pixels. "tile" repeats its picture over
rect; "rect" is a flat wash; "button" is a hit area whose pixels are
its own skinned rect (ui.ts admits the texture and draws it while the
resource lasts).
================
*/
export type EventCalendarOp =
	| { readonly kind: "tile"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "rect"; readonly rect: UiRect; readonly color: Color; }
	| {
		readonly kind: "text";
		readonly value: string;
		readonly rect: UiRect;
		readonly color: Color;
		readonly hAlign: number;
		readonly vAlign: number;
	}
	| {
		readonly kind: "button";
		readonly id: string;
		readonly label: string;
		readonly rect: UiRect;
		readonly texture: string;
		readonly color: Color;
		readonly selected: boolean;
	};

/*
================
EventCalendarViewState

The parts of the feed owner's state() this window draws. Declared
here, not imported from the hud: the two are siblings under ui.ts,
and the renderer hands the state across.
================
*/
export interface EventCalendarViewState {
	readonly activity?: string;
	readonly featured?: string;
	readonly status: "idle" | "loading" | "ready" | "failed";
	readonly week: readonly CalendarDay[];
	readonly selected: CalendarEvent | null;
}

/*
================
EventCalendarViewInput

Everything the window reads, in one struct: the screen origin, the
option tile's texture ("" draws no plates), the feed state, the
server clock at this frame and the renderer's text width, which wraps
an event's title inside its row.
================
*/
export interface EventCalendarViewInput {
	readonly origin: readonly [number, number];
	readonly tile: string;
	readonly state: EventCalendarViewState;
	readonly serverNowMs: number;
	readonly measure: ( value: string ) => number;
}

/*
================
rowTitleLines

An event's title as the lines its row holds: wrapped to the row's
width, at most TITLE_LINES, the last one cut to fit with an ellipsis
when more would follow. One line ran past the row's edge into the next
column ("Styria Clash (open queue)").
================
*/
export function rowTitleLines( title: string, width: number, measure: ( value: string ) => number ): string[] {
	const lines = textLines( title, width, measure );
	if ( lines.length <= TITLE_LINES ) return lines;
	let last = lines[TITLE_LINES - 1]!;
	while ( last && measure( last + ELLIPSIS ) > width ) last = last.slice( 0, -1 );
	return [ ...lines.slice( 0, TITLE_LINES - 1 ), last.trimEnd() + ELLIPSIS ];
}

/*
================
eventCalendarView

The whole window's content, back to front: the grid plate, the seven
columns (or the loading/failed line), the detail plate and its texts,
then the footer.
================
*/
export function eventCalendarView( input: EventCalendarViewInput ): EventCalendarOp[] {
	const ops: EventCalendarOp[] = [];
	const [ox, oy] = input.origin;
	const state = input.state;

	/*
	================
	text

	One line of the window's text, aligned as asked.
	================
	*/
	function text( value: string, rect: UiRect, color: Color, hAlign = 0, vAlign = 0 ) {
		ops.push( { kind: "text", value, rect, color, hAlign, vAlign } );
	}

	if ( input.tile ) {
		ops.push( {
			kind: "tile",
			path: input.tile,
			rect: [ ox + 16, oy + 44, EVENT_CALENDAR_WIDTH - 32, GRID_HEIGHT ]
		} );
	}
	if ( state.status === "ready" ) {
		state.week.forEach( ( day, dayIndex ) =>
			dayColumnOps( ops, {
				day,
				dayIndex,
				x: ox + 22 + dayIndex * (COLUMN_WIDTH + COLUMN_GAP),
				top: oy + 52,
				selected: state.selected,
				measure: input.measure
			} )
		);
	} else {
		text(
			state.status === "failed" ? "The schedule could not be loaded." : "Loading the schedule...",
			[ ox + 22, oy + 60, EVENT_CALENDAR_WIDTH - 44, 16 ],
			WHITE,
			1
		);
	}
	if ( input.tile ) {
		ops.push( {
			kind: "tile",
			path: input.tile,
			rect: [ ox + 16, oy + DETAIL_TOP, EVENT_CALENDAR_WIDTH - 32, 96 ]
		} );
	}
	const chosen = state.selected, detailTop = oy + DETAIL_TOP + 10;
	if ( chosen ) {
		text( chosen.title, [ ox + 28, detailTop, EVENT_CALENDAR_WIDTH - 56, 16 ], GOLD );
		text( dateText( chosen.startsAtMs ) + "  " + spanText( chosen ), [
			ox + 28,
			detailTop + 22,
			EVENT_CALENDAR_WIDTH - 56,
			14
		], WHITE );
		text(
			eventStatusText( chosen, input.serverNowMs ),
			[ ox + 28, detailTop + 42, EVENT_CALENDAR_WIDTH - 56, 14 ],
			chosen.running ? GREEN : WHITE
		);
	} else if ( state.status === "ready" ) {
		text( "No events this week.", [ ox + 28, detailTop, EVENT_CALENDAR_WIDTH - 56, 16 ], DIM );
	}
	if ( state.activity ) {
		text( state.activity, [ ox + 28, detailTop + 63, 396, 16 ], SKY );
		if ( state.featured ) {
			text( state.featured, [ ox + 425, detailTop + 63, EVENT_CALENDAR_WIDTH - 453, 16 ], GOLD, 2 );
		}
	}
	if ( state.week.length ) {
		text(
			dateText( state.week[0]!.startMs ) + " - " + dateText( state.week[6]!.startMs ),
			[ ox + 28, oy + EVENT_CALENDAR_HEIGHT - 40, 300, 14 ],
			DIM
		);
	}
	// The server's clock, ticking with the frame: every time in the window
	// is server time, so the player needs the server's "now" beside them.
	text(
		state.status === "ready" ?
			"Server time: " + dateText( input.serverNowMs ) + "  " + clockText( input.serverNowMs ) :
			"All times are server time.",
		[ ox + EVENT_CALENDAR_WIDTH - 328, oy + EVENT_CALENDAR_HEIGHT - 40, 300, 14 ],
		state.status === "ready" ? WHITE : DIM,
		2
	);
	return ops;
}

/*
================
DayColumn

One day column's inputs: the day, its place in the week, its left edge
and the grid's top, the selected event and the text width.
================
*/
interface DayColumn {
	readonly day: CalendarDay;
	readonly dayIndex: number;
	readonly x: number;
	readonly top: number;
	readonly selected: CalendarEvent | null;
	readonly measure: ( value: string ) => number;
}

/*
================
dayColumnOps

One day's column: its heading (today's tinted gold), up to MAX_LISTED
event rows then "+N more", or "No events". A row's time line is the
day's own (dayClockText); it shows green only in today's column, where
"running" means now.
================
*/
function dayColumnOps( ops: EventCalendarOp[], column: DayColumn ) {
	const { day, dayIndex, x, top } = column, today = dayIndex === 0;
	const heading = dayHeading( day.startMs, today );
	const push = ( value: string, rect: UiRect, color: Color, hAlign = 0 ) =>
		ops.push( { kind: "text", value, rect, color, hAlign, vAlign: 0 } );
	if ( today ) {
		ops.push( { kind: "rect", rect: [ x - 3, top - 4, COLUMN_WIDTH + 6, GRID_HEIGHT - 8 ], color: TODAY_TINT } );
	}
	push( heading.title, [ x, top, COLUMN_WIDTH, 14 ], today ? GOLD : WHITE, 1 );
	push( heading.date, [ x, top + 14, COLUMN_WIDTH, 14 ], DIM, 1 );
	const inner = COLUMN_WIDTH - 2 * ROW_PADDING;
	const picked = column.selected ? day.events.indexOf( column.selected ) : -1;
	const start = picked < 0 ? 0 : Math.floor( picked / MAX_LISTED ) * MAX_LISTED;
	day.events.slice( start, start + MAX_LISTED ).forEach( ( event, index ) => {
		const r: UiRect = [ x, top + 36 + index * ROW_PITCH, COLUMN_WIDTH, ROW_HEIGHT ],
			chosen = column.selected === event;
		ops.push( {
			kind: "button",
			id: "event-calendar-event:" + dayIndex + ":" + (start + index),
			label: event.title,
			rect: r,
			texture: EVENT_SKIN,
			color: chosen ? GOLD : WHITE,
			selected: chosen
		} );
		const accent = chosen ? GOLD : today && event.running ? JADE : SKY;
		ops.push( { kind: "rect", rect: [ x, r[1] + 1, 2, ROW_HEIGHT - 2 ], color: accent } );
		ops.push( ...emblem( "clock", x + COLUMN_WIDTH - 15, r[1] + 4, accent ) );
		push(
			dayClockText( event, day.startMs ),
			[ r[0] + ROW_PADDING, r[1] + 2, inner, LINE_HEIGHT ],
			today && event.running ? GREEN : accent
		);
		rowTitleLines( event.title, inner, column.measure ).forEach( ( line, lineIndex ) =>
			push( line, [ r[0] + ROW_PADDING, r[1] + 2 + (lineIndex + 1) * LINE_HEIGHT, inner, LINE_HEIGHT ], WHITE )
		);
	} );
	if ( day.events.length > MAX_LISTED ) {
		const next = start + MAX_LISTED < day.events.length ? start + MAX_LISTED : 0;
		const label = next ? "+" + (day.events.length - next) + " more >" : "< First events";
		const rect: UiRect = [ x, top + 36 + MAX_LISTED * ROW_PITCH, COLUMN_WIDTH, 16 ];
		ops.push( {
			kind: "button",
			label,
			rect,
			id: "event-calendar-event:" + dayIndex + ":" + next,
			texture: EVENT_SKIN,
			color: GOLD,
			selected: false
		} );
		push( label, rect, GOLD, 1 );
	}
	if ( !day.events.length ) push( "No events", [ x, top + 36, COLUMN_WIDTH, LINE_HEIGHT ], DIM, 1 );
}

/*
================
eventCalendarPictures

Every picture the window may draw this frame, for the window's
resource admission: the plates and the event rows' skin.
================
*/
export function eventCalendarPictures( ops: readonly EventCalendarOp[] ): string[] {
	const out = new Set<string>();
	for ( const op of ops ) {
		if ( op.kind === "tile" ) out.add( op.path );
		else if ( op.kind === "button" && op.texture ) out.add( op.texture );
	}
	return [ ...out ];
}
