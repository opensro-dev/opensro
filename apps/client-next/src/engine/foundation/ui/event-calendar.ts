/*
===========================================================================

event-calendar.ts - the week's scheduled events as a seven-day grid

Port-only, not native (#3532): neither native client has this window. The
model under it: the public schedule feed (GET /public/v1/schedule, the
#3520 feed the website's schedule panel reads) parsed strictly, its events
bucketed over the seven server days starting today, and the text the
window draws (clocks, spans, countdowns). The fetch and selection state
live in runtime/ui/hud/event-calendar-hud.ts; the window in ui.ts.

Every time is server time. The feed's serverTime anchors today and every
timestamp it carries is UTC, so days and clocks are read in UTC throughout.

===========================================================================
*/

const DAY_MS = 86_400_000;
// The grid's columns: today and the six server days after it.
const WEEK_DAYS = 7;
const WEEKDAYS = [ "Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat" ] as const;
const MONTHS = [ "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" ] as const;

/*
================
CalendarEvent

One event of the feed in epoch milliseconds. endsAtMs is null for an
open-ended event (a maintenance with no announced end).
================
*/
export interface CalendarEvent {
	readonly kind: string;
	readonly title: string;
	readonly startsAtMs: number;
	readonly endsAtMs: number | null;
	readonly running: boolean;
	readonly hourly?: boolean;
}

/*
================
ScheduleFeed

The parsed feed: the server's clock when it answered, and its events.
================
*/
export interface ScheduleFeed {
	readonly serverTimeMs: number;
	readonly activity?: string;
	readonly featured?: string;
	readonly events: readonly CalendarEvent[];
}

/*
================
CalendarDay

One column of the grid: the server day's UTC start and its events in
start order.
================
*/
export interface CalendarDay {
	readonly startMs: number;
	readonly events: readonly CalendarEvent[];
}

/*
================
scheduleFeed

The strict reader for the feed body. The server generates the body from
one typed shape, so a malformed row refuses the whole answer rather than
drawing a week with a silent hole in it.
================
*/
export function scheduleFeed( value: unknown ): ScheduleFeed {
	if ( !value || typeof value !== "object" || Array.isArray( value ) ) throw Error( "Invalid schedule feed" );
	const raw = value as Record<string, unknown>;
	const serverTimeMs = typeof raw.serverTime === "string" ? Date.parse( raw.serverTime ) : NaN;
	if ( !Number.isFinite( serverTimeMs ) || !Array.isArray( raw.events ) ) throw Error( "Invalid schedule feed" );
	const events = raw.events.map( ( row ): CalendarEvent => {
		if ( !row || typeof row !== "object" || Array.isArray( row ) ) throw Error( "Invalid schedule feed event" );
		const event = row as Record<string, unknown>;
		const startsAtMs = typeof event.startsAt === "string" ? Date.parse( event.startsAt ) : NaN;
		const endsAtMs = event.endsAt === null ?
			null :
			typeof event.endsAt === "string" ?
			Date.parse( event.endsAt ) :
			NaN;
		if (
			typeof event.kind !== "string" || !event.kind || typeof event.title !== "string" || !event.title ||
			!Number.isFinite( startsAtMs ) || endsAtMs === undefined ||
			(typeof endsAtMs === "number" && !Number.isFinite( endsAtMs )) ||
			typeof event.running !== "boolean"
		) throw Error( "Invalid schedule feed event" );
		return {
			kind: event.kind,
			title: event.title,
			startsAtMs,
			endsAtMs: endsAtMs as number | null,
			...(event.hourly === true ? { hourly: true } : {}),
			running: event.running
		};
	} );
	return { serverTimeMs, events, ...queueSummary( raw.activity, events ) };
}

/*
================
calendarWeek

The seven server days starting with the day the feed's serverTime falls
in, today first. An event lists on the day it starts and on every later
day it still runs into: a Christmas event running for weeks, a
registration open over three days or an open-ended queue shows on each
of those columns, not only today's (it showed only today, so tomorrow
read "No events" while it ran on). Events outside the week are left out.
================
*/
export function calendarWeek( feed: ScheduleFeed ): readonly CalendarDay[] {
	const todayStart = Math.floor( feed.serverTimeMs / DAY_MS ) * DAY_MS;
	const days: CalendarDay[] = [];
	for ( let i = 0; i < WEEK_DAYS; i++ ) {
		const startMs = todayStart + i * DAY_MS, endMs = startMs + DAY_MS;
		const events = feed.events.filter( event =>
			event.startsAtMs < endMs &&
			(event.startsAtMs >= startMs || event.endsAtMs === null || event.endsAtMs > startMs)
		).sort( ( a, b ) => a.startsAtMs - b.startsAtMs );
		days.push( { startMs, events } );
	}
	return days;
}

/*
================
dayClockText

An event's time line in one day's column: its start on the day it
starts, "until 15:59" on a later day it ends in, "All day" on a day it
runs through. The start of a three-day registration under Tuesday's
column would read as a Tuesday start.
================
*/
export function dayClockText( event: CalendarEvent, dayStartMs: number ): string {
	if ( event.startsAtMs >= dayStartMs ) return clockText( event.startsAtMs );
	if ( event.endsAtMs !== null && event.endsAtMs < dayStartMs + DAY_MS ) {
		return "until " + clockText( event.endsAtMs );
	}
	return "All day";
}

/*
================
defaultCalendarEvent

The event the detail panel opens on: the first one running, else the
soonest still to come, else the most recent one that started.
================
*/
export function defaultCalendarEvent( week: readonly CalendarDay[], nowMs: number ): CalendarEvent | null {
	const all = week.flatMap( day => day.events );
	return all.find( event => event.running ) ??
		all.filter( event => event.startsAtMs > nowMs ).sort( ( a, b ) => a.startsAtMs - b.startsAtMs )[0] ??
		all.filter( event => event.startsAtMs <= nowMs ).sort( ( a, b ) => b.startsAtMs - a.startsAtMs )[0] ??
		null;
}

/*
================
clockText

A server clock reading, "14:00".
================
*/
export function clockText( atMs: number ): string {
	const at = new Date( atMs );
	return String( at.getUTCHours() ).padStart( 2, "0" ) + ":" + String( at.getUTCMinutes() ).padStart( 2, "0" );
}

/*
================
dateText

A server date, "Tue Nov 24" (no year: the grid never leaves the week,
and the detail panel names a day inside it).
================
*/
export function dateText( atMs: number ): string {
	const at = new Date( atMs );
	return WEEKDAYS[at.getUTCDay()]! + " " + MONTHS[at.getUTCMonth()]! + " " + at.getUTCDate();
}

/*
================
dayHeading

A column's heading: "Today" over the first column, the weekday over
the rest, each with its date under it.
================
*/
export function dayHeading( dayStartMs: number, today: boolean ): { title: string; date: string; } {
	const at = new Date( dayStartMs );
	return {
		title: today ? "Today" : WEEKDAYS[at.getUTCDay()]!,
		date: MONTHS[at.getUTCMonth()]! + " " + at.getUTCDate()
	};
}

/*
================
spanText

An event's run in server time: "14:00-16:00" inside one day, the end's
date named when it runs past midnight, "from 14:00" while open-ended.
================
*/
export function spanText( event: CalendarEvent ): string {
	if ( event.endsAtMs === null ) return "from " + clockText( event.startsAtMs );
	const sameDay = Math.floor( event.endsAtMs / DAY_MS ) === Math.floor( event.startsAtMs / DAY_MS );
	return clockText( event.startsAtMs ) + "-" +
		(sameDay ? clockText( event.endsAtMs ) : dateText( event.endsAtMs ) + " " + clockText( event.endsAtMs ));
}

/*
================
eventStatusText

Where an event stands at a server instant: running, the wait until it
starts (the two largest units), or ended.
================
*/
export function eventStatusText( event: CalendarEvent, nowMs: number ): string {
	if ( event.running ) return "Running now";
	if ( event.startsAtMs > nowMs ) {
		const minutes = Math.floor( (event.startsAtMs - nowMs) / 60_000 );
		if ( minutes < 1 ) return "Starts in under a minute";
		if ( minutes < 60 ) return "Starts in " + minutes + "m";
		const hours = Math.floor( minutes / 60 ), rest = minutes % 60;
		if ( hours < 24 ) return "Starts in " + hours + "h " + String( rest ).padStart( 2, "0" ) + "m";
		return "Starts in " + Math.floor( hours / 24 ) + "d " + (hours % 24) + "h";
	}
	if ( event.endsAtMs !== null && event.endsAtMs <= nowMs ) return "Ended";
	return "Under way";
}

const QUEUES = [ [ "capture-the-flag", "CTF" ], [ "styria-clash", "Styria" ], [ "battle-arena", "Arena" ], [
	"1v1",
	"1v1"
], [ "2v2", "2v2" ] ] as const;
const FEATURED = [ [ "capture-the-flag", 12, "CTF" ], [ "job-war", 20, "Caravan" ] ] as const;

/*
================
queueSummary

A missing registration book is different from zero sign-ups. Only
promote hours the server actually offers in the returned schedule.
================
*/
function queueSummary( value: unknown, events: readonly CalendarEvent[] ) {
	if ( !value || typeof value !== "object" || Array.isArray( value ) ) return {};
	const rows = value as Record<string, unknown>;
	const counts = QUEUES.flatMap( ( [kind, label] ) => {
		const n = rows[kind];
		return typeof n === "number" && Number.isSafeInteger( n ) && n >= 0 ? [ label + " " + n ] : [];
	} );
	if ( !counts.length ) return {};
	const hours = FEATURED.filter( ( [kind, hour] ) =>
		events.some( event => {
			if ( event.kind !== kind ) return false;
			if ( event.hourly ) return true;
			const date = new Date( event.startsAtMs );
			return date.getUTCHours() === hour && date.getUTCMinutes() === 0;
		} )
	).map( ( [, hour, label] ) => label + " " + hour + ":00" );
	const activity = "Queued   " + counts.join( "   /   " );
	return hours.length ? { activity, featured: "Featured UTC   " + hours.join( "   /   " ) } : { activity };
}
