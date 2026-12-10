/*
===========================================================================

attendance-notice.test.mjs - the attendance reward notice (wave 1 slice 9)

Port-only, custom. While a tier of the month is earned and not
received, the production UI publishes a notice (UiSemantics.
attendanceNotice) naming its rewards; its Receive id is the calendar's
own claim. The notice stands on its own Experimental row, off by
default, over the calendar's row.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const { attendanceClaimable, attendanceNotice, ATTENDANCE_NOTICE_PREFIX } = await import(
	sourceFileUrl( "src/engine/foundation/ui/attendance-notice.ts" ).href
);
const { experimentalOptions } = await import(
	sourceFileUrl( "src/engine/foundation/ui/experimental-options.ts" ).href
);

const STEPS = 40;

// Days 1-3 checked: Continuity's 3-day tier is earned, Accumulation's
// 5-day tier is not.
const FEED = Object.freeze( {
	monthKey: 202612,
	today: 3,
	daysInMonth: 31,
	checked: 0b111,
	continuityClaimed: 0,
	accumulationClaimed: 0,
	continuityTiers: [
		{ days: 3, rewards: [ { codename: "ITEM_SUMMON_PARTY", count: 5 } ] },
		{ days: 8, rewards: [ { codename: "ITEM_MON_BOX", count: 6 } ] }
	],
	accumulationTiers: [ { days: 5, rewards: [ { codename: "ITEM_MALL_GACHA_CARD", count: 3 } ] } ],
	nextResetMs: 5000000,
	serverNowMs: 1000000,
	revision: 1
} );

test("the first earned, unreceived tier is offered, Continuity first", () => {
	assert.deepEqual( attendanceClaimable( FEED ), { column: "continuity", index: 0 } );
	const notice = attendanceNotice( FEED );
	assert.equal( notice.id, ATTENDANCE_NOTICE_PREFIX + "attendance-claim:continuity:0" );
	assert.equal( notice.text, "Attendance reward ready: 5x ITEM_SUMMON_PARTY" );
});

test("a received tier steps aside for the next earned one, then nothing waits", () => {
	const fiveDays = { ...FEED, checked: 0b11111 };
	assert.deepEqual( attendanceClaimable( { ...fiveDays, continuityClaimed: 0b1 } ), {
		column: "accumulation",
		index: 0
	} );
	assert.equal( attendanceClaimable( { ...fiveDays, continuityClaimed: 0b1, accumulationClaimed: 0b1 } ), null );
	assert.equal( attendanceNotice( { ...FEED, checked: 0b11 } ), undefined, "two days earn nothing" );
	assert.equal( attendanceNotice( null ), undefined );
});

test("the reward names come from the namer when given", () => {
	const notice = attendanceNotice( FEED, reward => reward.codename === "ITEM_SUMMON_PARTY" ? "Party Summon" : "?" );
	assert.equal( notice.text, "Attendance reward ready: 5x Party Summon" );
});

test("the notice row is off by default", () => {
	assert.equal( experimentalOptions( {} ).attendanceNotice, false );
	assert.equal( experimentalOptions( { attendanceNotice: true } ).attendanceNotice, true );
});

/*
================
world

The production UI in the world with the attendance feed and the rows as
asked; step settles it and returns the latest view.
================
*/
function world( t, rows ) {
	const sent = [], f = uiFixture( message => sent.push( message ) );
	t.after( () => f.dispose() );
	f.state.gameplay.attendance = FEED;
	f.ui.event( { kind: "experimental-preferences", value: experimentalOptions( rows ) } );
	let now = 1000, view;
	const step = () => {
		for ( let i = 0; i < STEPS; i++ ) view = f.ui.step( f.state, now += 100 ) ?? view;
		if ( !view ) throw Error( "the UI published no view" );
		return view;
	};
	return { f, step, sent };
}

test("off, the production UI publishes no notice and its id sends nothing", t => {
	const { f, step, sent } = world( t, {} );
	assert.equal( step().attendanceNotice, undefined );
	f.ui.event( { kind: "activate", id: ATTENDANCE_NOTICE_PREFIX + "attendance-claim:continuity:0" } );
	assert.ok( !sent.some( message => message.command?.kind === "attendance" ) );
});

test("on, the notice names the waiting tier and Receive claims it", t => {
	const { f, step, sent } = world( t, { attendanceNotice: true } );
	const notice = step().attendanceNotice;
	assert.equal( notice?.id, ATTENDANCE_NOTICE_PREFIX + "attendance-claim:continuity:0" );
	f.ui.event( { kind: "activate", id: notice.id } );
	const claim = sent.find( message => message.command?.kind === "attendance" )?.command;
	assert.deepEqual( claim, { kind: "attendance", operation: 1, tier: 0 } );
});

test("the calendar row off hides the notice too", t => {
	const { step } = world( t, { attendanceNotice: true, attendanceCalendar: false } );
	assert.equal( step().attendanceNotice, undefined );
});
