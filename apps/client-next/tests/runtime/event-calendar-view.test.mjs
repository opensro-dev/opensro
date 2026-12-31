/*
===========================================================================

event-calendar-view.test.mjs - the Event Calendar window as draw operations

Port-only, not native (#3532). The view (runtime/ui/hud/event-calendar-
view.ts) turns the feed state into plain ops, so its layout is pinned
here without the renderer: today first and tinted, six events then
"+N more", an empty day, the detail panel, the loading/failed lines,
titles wrapped inside their rows, events spanning days and the server
clock. Times are the fixture's server times, read in UTC; the text width
is a fixed six pixels a character.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

async function load( path ) {
	return import( sourceFileUrl( "src/engine/" + path ).href );
}
const { windowOpPictures } = await load( "foundation/ui/window-ops.ts" );
const { scheduleFeed, calendarWeek } = await load( "foundation/ui/event-calendar.ts" );
const {
	rowTitleLines,
	eventCalendarView,
	EVENT_CALENDAR_WIDTH,
	EVENT_CALENDAR_HEIGHT
} = await load( "runtime/ui/hud/event-calendar-view.ts" );

// Monday 2026-11-23 12:00 UTC on the server.
const FEED = {
	serverTime: "2026-11-23T12:00:00Z",
	events: [
		{
			kind: "maintenance",
			title: "Maintenance",
			startsAt: "2026-11-22T22:00:00Z",
			endsAt: "2026-11-23T13:00:00Z",
			running: true
		},
		{
			kind: "capture-the-flag",
			title: "Capture the Flag",
			startsAt: "2026-11-23T14:00:00Z",
			endsAt: "2026-11-23T14:30:00Z",
			running: false
		},
		{
			kind: "fortress",
			title: "Fortress War",
			startsAt: "2026-11-25T18:00:00Z",
			endsAt: "2026-11-25T20:00:00Z",
			running: false
		}
	]
};
const BURST = {
	serverTime: "2026-11-23T12:00:00Z",
	events: Array.from( { length: 8 }, ( _, index ) => ({
		kind: "event",
		title: "Event " + (index + 1),
		startsAt: "2026-11-23T" + String( index ).padStart( 2, "0" ) + ":00:00Z",
		endsAt: "2026-11-23T" + String( index ).padStart( 2, "0" ) + ":30:00Z",
		running: false
	}) )
};
const ORIGIN = [ 100, 50 ];
const TILE = "tile.texture";
// A fixed-width face: six pixels a character.
const measure = value => value.length * 6;

function ready( feed, selected = null ) {
	const parsed = scheduleFeed( feed );
	return {
		state: { status: "ready", week: calendarWeek( parsed ), selected },
		serverNowMs: parsed.serverTimeMs
	};
}

function texts( ops ) {
	return ops.filter( op => op.kind === "text" );
}

test("today's column stands first and tinted, with the week around it", () => {
	const { state, serverNowMs } = ready( FEED );
	const ops = eventCalendarView( { origin: ORIGIN, tile: TILE, state, serverNowMs, measure } );
	const lines = texts( ops );
	assert.equal( lines[0].value, "Today" );
	assert.equal( lines[1].value, "Nov 23" );
	assert.ok( lines.some( line => line.value === "Tue" && line.rect[0] > lines[0].rect[0] ) );
	const tint = ops.find( op => op.kind === "rect" );
	assert.deepEqual( tint.color, [ 1, .85, .5, .08 ] );
	assert.deepEqual( tint.rect, [ 119, 98, 108, 328 ] );
	assert.ok( lines.some( line => line.value === "Mon Nov 23 - Sun Nov 29" ) );
	assert.ok( lines.some( line => line.value === "Server time: Mon Nov 23  12:00" ) );
	const tiles = ops.filter( op => op.kind === "tile" );
	assert.deepEqual( tiles.map( op => op.rect ), [
		[ 116, 94, EVENT_CALENDAR_WIDTH - 32, 336 ],
		[ 116, 440, EVENT_CALENDAR_WIDTH - 32, 96 ]
	] );
	const pictures = windowOpPictures( ops );
	assert.ok( pictures.includes( TILE ) );
	assert.ok( pictures.some( path => path.endsWith( "interface/option/opt_key02.texture" ) ) );
});

test("a day pages through every event and back", () => {
	const { state, serverNowMs } = ready( BURST );
	const ops = eventCalendarView( { origin: ORIGIN, tile: TILE, state, serverNowMs, measure } );
	const buttons = ops.filter( op => op.kind === "button" );
	assert.deepEqual(
		buttons.map( button => button.id ),
		[ 0, 1, 2, 3, 4, 5, 6 ].map( index => "event-calendar-event:0:" + index )
	);
	assert.ok( texts( ops ).some( line => line.value === "+2 more >" ) );
	const page = eventCalendarView( {
		origin: ORIGIN,
		tile: TILE,
		state: { ...state, selected: state.week[0].events[6] },
		serverNowMs,
		measure
	} );
	assert.deepEqual(
		page.filter( op => op.kind === "button" ).map( op => op.id ),
		[ 6, 7, 0 ].map( i => "event-calendar-event:0:" + i )
	);
});

test("an empty day says so, and a selected event fills the detail panel", () => {
	const { state, serverNowMs } = ready( FEED );
	const picked = state.week[0].events.find( event => event.title === "Capture the Flag" );
	const ops = eventCalendarView( {
		origin: ORIGIN,
		tile: TILE,
		state: { ...state, selected: picked },
		serverNowMs,
		measure
	} );
	const lines = texts( ops );
	assert.ok( lines.some( line => line.value === "No events" ) );
	const detail = lines.find( line => line.value === "Capture the Flag" && line.rect[1] === ORIGIN[1] + 400 );
	assert.ok( detail );
	assert.deepEqual( detail.rect, [ 128, 450, EVENT_CALENDAR_WIDTH - 56, 16 ] );
	assert.deepEqual( detail.color, [ 1, .85, .5, 1 ] );
	assert.ok( lines.some( line => line.value === "Mon Nov 23  14:00-14:30" ) );
	assert.ok( lines.some( line => line.value === "Starts in 2h 00m" ) );
	const button = ops.find( op => op.kind === "button" && op.label === "Capture the Flag" );
	assert.equal( button.selected, true );
	assert.deepEqual( button.color, [ 1, .85, .5, 1 ] );
});

test("no selection and an empty week name the empty detail", () => {
	const { state, serverNowMs } = ready( { serverTime: FEED.serverTime, events: [] } );
	const ops = eventCalendarView( { origin: ORIGIN, tile: TILE, state, serverNowMs, measure } );
	assert.ok( texts( ops ).some( line => line.value === "No events this week." ) );
	assert.equal( ops.filter( op => op.kind === "button" ).length, 0 );
});

test("the loading and failed lines stand in for the grid", () => {
	for (
		const [status, line] of [
			[ "loading", "Loading the schedule..." ],
			[ "idle", "Loading the schedule..." ],
			[ "failed", "The schedule could not be loaded." ]
		]
	) {
		const ops = eventCalendarView( {
			origin: ORIGIN,
			tile: TILE,
			state: { status, week: [], selected: null },
			serverNowMs: 0,
			measure
		} );
		assert.deepEqual( texts( ops ).map( op => op.value ), [ line, "All times are server time." ] );
		assert.equal( EVENT_CALENDAR_HEIGHT, 538 );
	}
});

test("a long title wraps inside its row and never runs into the next column", () => {
	// 92 pixels inside a row: fifteen characters a line.
	assert.deepEqual( rowTitleLines( "Styria Clash (open queue)", 92, measure ), [ "Styria Clash", "(open queue)" ] );
	assert.deepEqual( rowTitleLines( "Capture the Flag", 92, measure ), [ "Capture the", "Flag" ] );
	assert.deepEqual( rowTitleLines( "Maintenance", 92, measure ), [ "Maintenance" ] );
	const cut = rowTitleLines( "A very long event name that needs three lines", 92, measure );
	assert.equal( cut.length, 2 );
	assert.ok( cut[1].endsWith( "..." ) && measure( cut[1] ) <= 92, cut[1] );

	const feed = {
		serverTime: "2026-11-23T12:00:00Z",
		events: [ {
			kind: "styria-clash",
			title: "Styria Clash (open queue)",
			startsAt: "2026-11-23T00:00:00Z",
			endsAt: null,
			running: true
		} ]
	};
	const { state, serverNowMs } = ready( feed );
	const ops = eventCalendarView( { origin: ORIGIN, tile: TILE, state, serverNowMs, measure } );
	for ( const button of ops.filter( op => op.kind === "button" ) ) {
		const inside = texts( ops ).filter( line =>
			line.rect[1] >= button.rect[1] && line.rect[1] < button.rect[1] + button.rect[3] &&
			line.rect[0] >= button.rect[0] && line.rect[0] < button.rect[0] + button.rect[2]
		);
		for ( const line of inside ) {
			assert.ok( line.rect[0] + measure( line.value ) <= button.rect[0] + button.rect[2], line.value );
			assert.ok( line.rect[1] + line.rect[3] <= button.rect[1] + button.rect[3], line.value );
		}
	}
});

test("an event spanning days lists on each day it runs, with that day's time", () => {
	const feed = {
		serverTime: "2026-12-06T18:00:00Z",
		events: [
			{
				kind: "christmas",
				title: "Christmas event",
				startsAt: "2026-11-27T00:00:00Z",
				endsAt: "2027-01-07T00:00:00Z",
				running: true
			},
			{
				kind: "fortress-registration",
				title: "Fortress war registration",
				startsAt: "2026-12-05T16:00:00Z",
				endsAt: "2026-12-08T15:59:59Z",
				running: true
			}
		]
	};
	const { state, serverNowMs } = ready( feed );
	assert.deepEqual( state.week.map( day => day.events.length ), [ 2, 2, 2, 1, 1, 1, 1 ] );
	const ops = eventCalendarView( { origin: ORIGIN, tile: TILE, state, serverNowMs, measure } );
	const clocks = column => texts( ops ).filter( line => line.rect[0] === ORIGIN[0] + 22 + column * 108 + 5 );
	assert.deepEqual( clocks( 0 ).map( line => line.value ).filter( value => /\d|All/.test( value ) ), [
		"All day",
		"All day"
	] );
	assert.ok( clocks( 2 ).some( line => line.value === "until 15:59" ) );
	assert.ok( clocks( 6 ).some( line => line.value === "All day" ) );
	// Green marks "running now", so only today's column uses it.
	const green = [ .55, 1, .55, 1 ];
	assert.ok( clocks( 0 ).some( line => line.value === "All day" && line.color.join() === green.join() ) );
	assert.ok( clocks( 1 ).every( line => line.color.join() !== green.join() ) );
});

test("activity and featured hours have separate space below the selected event", () => {
	const { state, serverNowMs } = ready( FEED );
	const activity = "Queued   CTF 30   /   Styria 12   /   Arena 10   /   1v1 1   /   2v2 2";
	const featured = "Featured UTC   CTF 12:00   /   Caravan 20:00";
	const ops = eventCalendarView( {
		origin: ORIGIN,
		tile: TILE,
		state: { ...state, activity, featured },
		serverNowMs,
		measure
	} );
	const a = texts( ops ).find( op => op.value === activity ).rect;
	const b = texts( ops ).find( op => op.value === featured ).rect;
	assert.ok( a[0] + a[2] <= b[0] && a[1] === b[1] );
	assert.ok( a[1] + a[3] < ORIGIN[1] + EVENT_CALENDAR_HEIGHT - 40 );
});
