/*
===========================================================================

v1696-attendance-window.test.mjs - the attendance calendar under the later skin

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";

const STEPS = 80;

/*
================
open

Set the option and settle the world before opening the window.
================
*/
function open( t, on, setup = /** @type {(f: any) => void} */ (() => {}) ) {
	const sent = [], f = uiFixture( message => sent.push( message ) );
	t.after( () => f.dispose() );
	f.state.width = 1024;
	f.state.height = 768;
	setup( f );
	let now = 1000, last = null;
	const step = ( /** @type {(out: any) => boolean} */ until = () => true ) => {
		for ( let i = 0; i < STEPS; i++ ) {
			last = f.ui.step( f.state, now += 100 ) ?? last;
			if ( last && until( last ) ) break;
		}
		return defined( last );
	};
	f.ui.event(
		/** @type {any} */ ({
			kind: "experimental-preferences",
			value: { v1696Interface: on, attendanceCalendar: true }
		})
	);
	step();
	f.ui.event( { kind: "activate", id: "mall-notice-close" } );
	step();
	return { f, step, sent };
}

/*
================
control
================
*/
function control( out, id ) {
	return defined( out.controls.find( c => c.id === id ), id );
}

const FEED = {
	monthKey: 202611,
	today: 4,
	daysInMonth: 30,
	checked: 7,
	continuityClaimed: 0,
	accumulationClaimed: 0,
	continuityTiers: [ { days: 3, rewards: [ { codename: "Reward", count: 1 } ] } ],
	accumulationTiers: [ { days: 5, rewards: [ { codename: "Reward", count: 2 } ] } ],
	nextResetMs: 5000000,
	serverNowMs: 1000000,
	revision: 1
};

/*
================
attendance
================
*/
function attendance( f ) {
	f.state.gameplay.attendance = FEED;
}

test("off: the original calendar draws without requesting the later layout", t => {
	const { f, step } = open( t, false, attendance );
	f.ui.event( { kind: "activate", id: "open-window:Attendance Calendar" } );
	const out = step( o => o.controls.some( c => c.id === "attendance-check-in" ) );
	control( out, "attendance-tab:rewards" );
	assert.ok( !f.requested.some( p => p.includes( "res-ui-v1696/nifattendanceevent.json" ) ) );
});

test("on: the calendar cells and reward routes use the later layout", t => {
	const { f, step, sent } = open( t, true, attendance );
	f.ui.event( { kind: "activate", id: "open-window:Attendance Calendar" } );
	let out = step( o => o.controls.some( c => c.id === "window-drag:v1696-attendance" ) );
	const drag = control( out, "window-drag:v1696-attendance" );
	assert.equal( drag.rect[2], 597 );
	// November 2026 begins on Sunday; authored cell 101 is [73, 189, 80, 48].
	assert.deepEqual( control( out, "attendance-day:1" ).rect, [ drag.rect[0] + 23, drag.rect[1] + 123, 80, 48 ] );
	assert.deepEqual( control( out, "attendance-day:8" ).rect, [ drag.rect[0] + 23, drag.rect[1] + 171, 80, 48 ] );
	// Only today's cell carries the gold highlight.
	const cells = f.scenes.at( -1 ).quads.filter( q => q.texture.endsWith( "/summer_day_frame.texture" ) );
	const gold = cells.filter( q => q.color[2] < 1 );
	assert.equal( gold.length, 1, "one highlighted day" );
	assert.deepEqual( gold[0]?.rect, control( out, "attendance-day:" + FEED.today ).rect );
	control( out, "attendance-check-in" );
	f.ui.event( { kind: "activate", id: "attendance-check-in" } );
	assert.ok( sent.some( message => message.command?.kind === "attendance" ) );
	f.ui.event( { kind: "activate", id: "attendance-tab:rewards" } );
	out = step( o => o.controls.some( c => c.id === "attendance-claim:continuity:0" ) );
	assert.equal( control( out, "attendance-claim:continuity:0" ).disabled, false );
	assert.equal( control( out, "attendance-claim:accumulation:0" ).disabled, true );
	// Slot 266's icon hovers its item; the tier's line hovers every item whole.
	const reward = control( out, "attendance-reward:accumulation:0:0" );
	assert.equal( reward.label, "Reward" );
	assert.ok( reward.rect[0] + reward.rect[2] <= control( out, "attendance-claim:accumulation:0" ).rect[0] );
	const line = control( out, "attendance-reward:accumulation:0" );
	assert.equal( line.label, "2x Reward" );
	assert.ok( line.rect[0] + line.rect[2] <= control( out, "attendance-claim:accumulation:0" ).rect[0] );
	f.ui.event( { kind: "activate", id: "attendance-claim:continuity:0" } );
	assert.ok( sent.some( message => message.command?.kind === "attendance" && message.command.operation === 1 ) );
});

/*
================
calendarEntry

The Features menu's Attendance Calendar entry in a published view.
================
*/
function calendarEntry( view ) {
	return view?.featureMenu?.find( entry => entry.id === "toggle-window:Attendance Calendar" );
}

test("the Features menu's calendar entry follows the row, dots a due day and opens the window", t => {
	const { f, step } = open( t, false, attendance );
	// Day 4 of FEED is not checked: the entry stands with its dot.
	let out = step( o => calendarEntry( o )?.due === true );
	assert.equal( calendarEntry( out )?.due, true );
	f.ui.event( { kind: "activate", id: "toggle-window:Attendance Calendar" } );
	out = step( o => o.controls.some( c => c.id === "attendance-check-in" ) );
	control( out, "attendance-tab:rewards" );

	f.state.gameplay.attendance = { ...FEED, checked: FEED.checked | 8, revision: 2 };
	out = step( o => calendarEntry( o )?.due === false );
	assert.equal( calendarEntry( out )?.due, false, "today checked: no dot" );

	f.ui.event(
		/** @type {any} */ ({
			kind: "experimental-preferences",
			value: { v1696Interface: false, attendanceCalendar: false }
		})
	);
	out = step( o => calendarEntry( o ) === undefined );
	assert.equal( calendarEntry( out ), undefined, "the row off hides it" );
});

test("the System menu has no calendar row: the Features menu is the only way in", t => {
	const { f, step } = open( t, false, attendance );
	assert.equal( calendarEntry( step( o => calendarEntry( o )?.due === true ) )?.due, true, "the row is on" );
	f.ui.event( { kind: "key", code: "Escape" } );
	const out = step( o => o.controls.some( c => c.id === "open-window:Experimental" ) );
	control( out, "open-window:Experimental" );
	assert.ok( !out.controls.some( c => c.label === "Attendance Calendar" ) );
	assert.ok( !out.controls.some( c => c.id === "open-window:Attendance Calendar" ) );
});
