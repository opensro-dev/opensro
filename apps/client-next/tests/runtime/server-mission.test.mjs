/*
===========================================================================

server-mission.test.mjs - the Server Mission sync and gauge (port-only)

The 0x3FE3 sync the worker applies (an older frame never overwrites a
newer one; a count moves only its own active mission), the compact
gauge's priority and bar in the four phases (owner F45, F47), its
tooltip, the hidden-gauge state per character (F49) and the column's
gauge slots (F44).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { defined } from "../helpers/defined.mjs";
const { decodeServerMission, applyServerMission, createServerMission, OP_SERVER_MISSION } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/server-mission/server-mission.ts"
);
const {
	serverMissionGauge,
	serverMissionTooltip,
	serverMissionClock,
	serverMissionCopy,
	serverMissionGaugeSavedBook
} = await import( "../../src/engine/foundation/ui/server-mission.ts" );
const { serverMissionPanelModel } = await import( "../../src/engine/foundation/ui/server-mission-panel.ts" );
const { createServerMissionHud, SERVER_MISSION_CLOSE_ID, SERVER_MISSION_RESTORE_ID, SERVER_MISSION_GLOBE_ID } =
	await import(
		"../../src/engine/runtime/ui/hud/server-mission-hud.ts"
	);
const { serverEventLayout } = await import( "../../src/engine/runtime/ui/hud/server-event-hud.ts" );
const { uniqueStatusClock: clock } = await import( "../../src/engine/foundation/gameplay/unique-status.ts" );

/*
================
hudDeps

The hud's deps for a test: the given book and save, the real copy, no
paint, and a panel slot the test reads back.
================
*/
/** @param {Partial<import("../../src/engine/runtime/ui/hud/server-mission-hud.ts").ServerMissionHudDeps>} [over] */
function hudDeps( over = {} ) {
	return {
		book: () => ({}),
		save: () => {},
		copy: serverMissionCopy,
		paint: /** @type {any} */ (null),
		togglePanel: () => {},
		closePanel: () => {},
		showOnMap: () => {},
		...over
	};
}

const T0 = 1_800_000_000_000;
const MINUTE = 60_000, HOUR = 60 * MINUTE;

const MISSION = {
	instance: 1,
	name: "Test Mission",
	description: "",
	status: "active",
	progress: 2,
	target: 3,
	startedAtMs: T0,
	expiresAtMs: T0 + 24 * HOUR,
	endedAtMs: 0,
	cooldownUntilMs: 0,
	unit: ""
};

function event( fields ) {
	return {
		instance: 1,
		mission: 1,
		name: "Test Event",
		description: "",
		status: "scheduled",
		scheduledAtMs: T0,
		startAtMs: T0 + 10 * MINUTE,
		startedAtMs: 0,
		endedAtMs: 0,
		done: 0,
		total: 0,
		endsAtMs: 0,
		details: [],
		unit: "",
		summary: "",
		...fields
	};
}

function state( fields ) {
	return { generation: 1, revision: 5, serverNowMs: T0, mission: MISSION, previous: null, events: [], ...fields };
}

function frame( body ) {
	return { opcode: OP_SERVER_MISSION, payload: new TextEncoder().encode( JSON.stringify( body ) ) };
}

test("a state sync decodes whole and a malformed one is refused", () => {
	const decoded = decodeServerMission( frame( { kind: "state", ...state() } ).payload );
	assert.equal( decoded.kind, "state" );
	assert.deepEqual( decoded.state.mission, MISSION );
	assert.throws( () => decodeServerMission( frame( { kind: "state", ...state( { events: "x" } ) } ).payload ) );
	assert.throws( () =>
		decodeServerMission( frame( { kind: "state", ...state( { mission: { ...MISSION, status: "?" } } ) } ).payload )
	);
	assert.throws( () => decodeServerMission( frame( { kind: "other", ...state() } ).payload ) );
});

test("the heaviest state sync the server sends decodes (its view bounds)", () => {
	// The Go server's encodeView output for a state past every client bound
	// (servermission view_bounds_test.go; check:shared-fixtures keeps the copy).
	const body = readFileSync( new URL( "../fixtures/native/server-mission-bounded-view.json", import.meta.url ) );
	const decoded = decodeServerMission( new Uint8Array( body ) );
	assert.equal( decoded.kind, "state" );
	assert.equal( decoded.state.events.length, 64 );
});

test("an event's detail rows decode, none when the server omits them, and a malformed one is refused", () => {
	const decode = details => {
		const { details: _, ...bare } = event( { status: "running" } );
		const body = details === undefined ? bare : { ...bare, details };
		const decoded = decodeServerMission( frame( { kind: "state", ...state( { events: [ body ] } ) } ).payload );
		return decoded.kind === "state" ? decoded.state.events[0]?.details : undefined;
	};
	const row = {
		label: "STR Tiger Girl",
		value: "Jangan",
		tone: "good",
		untilMs: 0,
		badge: "",
		badgeTone: "",
		zone: 0
	};
	assert.deepEqual( decode( undefined ), [], "omitted: none" );
	assert.deepEqual( decode( [ row ] ), [ row ] );
	assert.throws( () => decode( [ { ...row, tone: "loud" } ] ), "a tone outside the closed set" );
	assert.throws( () => decode( [ { ...row, untilMs: -1 } ] ) );
	assert.throws( () => decode( [ { ...row, label: "x".repeat( 65 ) } ] ) );
	assert.throws( () => decode( Array( 17 ).fill( row ) ), "at most 16 rows" );
});

test("units, summaries and badges decode, default when absent, and out-of-bound ones are refused", () => {
	const decode = ( fields, mission = MISSION ) => {
		const decoded = decodeServerMission(
			frame( { kind: "state", ...state( { mission, events: [ event( { status: "running", ...fields } ) ] } ) } )
				.payload
		);
		assert.equal( decoded.kind, "state" );
		return decoded.kind === "state" ? decoded.state : undefined;
	};
	const bare = defined( decode( { details: [ { label: "a", value: "b", tone: "", untilMs: 0 } ] } ) );
	assert.equal( bare.mission?.unit, "" );
	assert.equal( bare.events[0]?.unit, "" );
	assert.equal( bare.events[0]?.summary, "" );
	assert.deepEqual( bare.events[0]?.details[0], {
		label: "a",
		value: "b",
		tone: "",
		untilMs: 0,
		badge: "",
		badgeTone: "",
		zone: 0
	} );
	const row = {
		label: "Enraged B",
		value: "Karakoram",
		tone: "",
		untilMs: 0,
		badge: "INT",
		badgeTone: "info",
		zone: 2
	};
	const full = defined( decode( { unit: "alive", summary: "Wave 1/2 · 0 killed", details: [ row ] }, {
		...MISSION,
		unit: "items"
	} ) );
	assert.equal( full.mission?.unit, "items" );
	assert.equal( full.events[0]?.unit, "alive" );
	assert.equal( full.events[0]?.summary, "Wave 1/2 · 0 killed" );
	assert.deepEqual( full.events[0]?.details[0], row );
	assert.throws( () => decode( { unit: "u".repeat( 17 ) } ), "a unit past 16" );
	assert.throws( () => decode( { summary: "s".repeat( 65 ) } ), "a summary past 64" );
	assert.throws( () => decode( {}, { ...MISSION, unit: "u".repeat( 17 ) } ), "a mission unit past 16" );
	assert.throws( () => decode( { details: [ { ...row, badge: "b".repeat( 9 ) } ] } ), "a badge past 8" );
	assert.throws( () => decode( { details: [ { ...row, badgeTone: "loud" } ] } ), "a badge tone outside the set" );
	assert.throws( () => decode( { details: [ { ...row, tone: "info" } ] } ), "info is a badge's tone only" );
	assert.throws( () => decode( { details: [ { ...row, zone: 17 } ] } ), "a zone link past 16" );
	assert.throws( () => decode( { details: [ { ...row, zone: -1 } ] } ), "a negative zone link" );
});

test("an older sync never overwrites a newer state, and a count moves only its own active mission", () => {
	const held = state();
	const older = { kind: /** @type {const} */ ("state"), state: state( { revision: 4, mission: null } ) };
	assert.equal( applyServerMission( held, older ), held );
	const count = rev => ({
		kind: /** @type {const} */ ("progress"),
		generation: 1,
		revision: rev,
		serverNowMs: T0 + 1,
		instance: 1,
		progress: 3
	});
	assert.equal( applyServerMission( held, count( 5 ) ), held, "an equal revision is stale" );
	assert.equal( defined( defined( applyServerMission( held, count( 6 ) ) ).mission ).progress, 3 );
	assert.equal( applyServerMission( held, { ...count( 6 ), instance: 2 } ), held, "another mission's count" );
	assert.equal( applyServerMission( null, count( 6 ) ), null, "a count before any state" );
	const reset = { kind: /** @type {const} */ ("state"), state: state( { generation: 2, revision: 1 } ) };
	assert.equal( applyServerMission( held, reset ), reset.state, "a later generation wins whatever its revision" );
});

test("the worker keeps the state until cleared", () => {
	const worker = createServerMission();
	assert.equal( worker.receive( { opcode: 0x34f2, payload: new Uint8Array() }, 0 ), false );
	assert.equal( worker.receive( frame( { kind: "state", ...state() } ), 0 ), true );
	assert.equal( defined( defined( worker.state() ).mission ).progress, 2 );
	worker.clear();
	assert.equal( worker.state(), null );
});

test("the gauge follows the four phases in the owner's priority", () => {
	const now = T0 + MINUTE;
	const mission = defined( serverMissionGauge( state(), now ) );
	assert.equal( mission.phase, "mission" );
	assert.equal( mission.text, "2/3" );
	assert.ok( Math.abs( mission.ratio - 2 / 3 ) < 1e-9 );

	const won = { ...MISSION, status: "succeeded", progress: 3, endedAtMs: T0, cooldownUntilMs: T0 + 4 * HOUR };
	const preparation = defined( serverMissionGauge( state( { mission: won, events: [ event() ] } ), T0 + MINUTE ) );
	assert.equal( preparation.phase, "preparation" );
	assert.equal( preparation.text, "9:00" );
	assert.equal( preparation.ratio, 0.9, "the countdown empties the bar" );

	const running = event( { status: "running", startedAtMs: T0 + 10 * MINUTE, endsAtMs: T0 + 20 * MINUTE } );
	const live = defined( serverMissionGauge( state( { mission: won, events: [ running ] } ), T0 + 15 * MINUTE ) );
	assert.equal( live.phase, "event" );
	assert.equal( live.ratio, 0.5, "the elapsed time fills the bar" );
	assert.equal( live.text, "5:00" );
	const counted = defined(
		serverMissionGauge( state( { mission: won, events: [ { ...running, done: 1, total: 4 } ] } ), T0 )
	);
	assert.equal( counted.text, "1/4" );
	assert.equal( counted.ratio, 0.25 );

	const cooldown = defined( serverMissionGauge( state( { mission: won } ), T0 + HOUR ) );
	assert.equal( cooldown.phase, "cooldown" );
	assert.equal( cooldown.text, "3:00:00" );
	assert.equal( cooldown.ratio, 0.75 );
	assert.equal( serverMissionGauge( state( { mission: won } ), T0 + 4 * HOUR ), null, "the cooldown is over" );
	assert.equal( serverMissionGauge( state( { mission: null } ), T0 ), null );
});

test("a running event outranks a preparation and a mission; the latest shows and the others count", () => {
	const first = event( { instance: 1, status: "running", startedAtMs: T0, endsAtMs: T0 + HOUR } );
	const second = event( {
		instance: 2,
		name: "Later",
		status: "running",
		startedAtMs: T0 + MINUTE,
		endsAtMs: T0 + HOUR
	} );
	const waiting = event( { instance: 3, scheduledAtMs: T0 + 2 * MINUTE, startAtMs: T0 + 12 * MINUTE } );
	const gauge = defined( serverMissionGauge( state( { events: [ first, second, waiting ] } ), T0 + 3 * MINUTE ) );
	assert.equal( gauge.phase, "event" );
	assert.equal( gauge.name, "Later" );
	assert.equal( gauge.others, 2 );
	const ended = event( { instance: 4, status: "finished" } );
	assert.equal( defined( serverMissionGauge( state( { events: [ ended, waiting ] } ), T0 ) ).phase, "preparation" );
	assert.equal( defined( serverMissionGauge( state( { events: [ ended ] } ), T0 ) ).phase, "mission" );
	const tooltip = serverMissionTooltip( gauge, serverMissionCopy );
	assert.match( tooltip, /^Later\nEvent in progress\nTime left: 57:00\nOther active events: 2$/ );
});

test("the clock prints h:mm:ss from an hour, else m:ss", () => {
	assert.equal( serverMissionClock( 0 ), "0:00" );
	assert.equal( serverMissionClock( 59_001 ), "1:00" );
	assert.equal( serverMissionClock( 4 * HOUR - 1 ), "4:00:00" );
	assert.equal( serverMissionClock( HOUR + 61_000 ), "1:01:01" );
	assert.equal( serverMissionClock( -5 ), "0:00" );
});

test("the hidden gauge is one character's choice, kept in the book until restored", () => {
	/** @type {Readonly<Record<string, true>>} */
	let book = {};
	const hud = createServerMissionHud( hudDeps( {
		book: () => book,
		save: ( character, hidden ) => {
			book = serverMissionGaugeSavedBook( book, character, hidden );
		}
	} ) );
	hud.reconcile( state(), true, "Ann", T0 );
	assert.equal( defined( hud.gauge( T0 ) ).phase, "mission" );
	assert.equal( hud.restoreIcon( T0 ), false );
	assert.equal( hud.activate( SERVER_MISSION_CLOSE_ID ), true );
	assert.deepEqual( book, { Ann: true } );
	assert.equal( hud.gauge( T0 ), null );
	assert.equal( hud.restoreIcon( T0 ), true, "the restore icon replaces the gauge" );

	hud.reconcile( state( { revision: 9, mission: { ...MISSION, instance: 2 } } ), true, "Ann", T0 );
	assert.equal( hud.gauge( T0 ), null, "a new mission keeps the choice" );
	hud.reconcile( state(), true, "Bob", T0 );
	assert.ok( hud.gauge( T0 ), "another character keeps the default" );
	hud.reconcile( state(), false, "Ann", T0 );
	assert.equal( hud.restoreIcon( T0 ), false, "the Experimental row hides the whole UI" );
	assert.deepEqual( book, { Ann: true }, "and leaves the choice alone" );
	hud.reconcile( state(), true, "Ann", T0 );
	hud.activate( SERVER_MISSION_RESTORE_ID );
	assert.deepEqual( book, {} );
	assert.ok( hud.gauge( T0 ) );
});

test("the column's gauge slots: none reserved while the Server Mission UI runs", () => {
	/** @type {Readonly<Record<string, true>>} */
	let book = {};
	const hud = createServerMissionHud( hudDeps( { book: () => book } ) );
	assert.equal( hud.columnSlots( false, T0 ), null, "no engine: the Christmas slot stays reserved" );
	hud.reconcile( state(), true, "Ann", T0 );
	assert.equal( hud.columnSlots( false, T0 ), 1 );
	assert.equal( hud.columnSlots( true, T0 ), 2 );
	book = { Ann: true };
	assert.equal( hud.columnSlots( false, T0 ), 0, "a hidden gauge leaves no empty slot" );
	assert.equal( hud.columnSlots( true, T0 ), 1 );
});

test("the Experimental row off hides the gauge, its restore icon and the panel, and keeps the choice", () => {
	/** @type {Readonly<Record<string, true>>} */
	let book = {};
	const hud = createServerMissionHud( hudDeps( { book: () => book } ) );
	hud.reconcile( state(), false, "Ann", T0 );
	assert.equal( hud.present(), false );
	assert.equal( hud.gauge( T0 ), null );
	assert.equal( hud.columnSlots( true, T0 ), null, "off: the column keeps its native rule" );
	hud.drawPanel( /** @type {any} */ (null), T0 );
	book = { Ann: true };
	assert.equal( hud.restoreIcon( T0 ), false, "no restore icon while off" );
	hud.reconcile( state(), true, "Ann", T0 );
	assert.equal( hud.restoreIcon( T0 ), true, "on again: the hidden choice stands" );
	assert.equal( hud.gauge( T0 ), null );
});

test("the second gauge stands directly under the first, without overlap", () => {
	const minimap = /** @type {[number, number, number, number]} */ ([ 1100, 0, 172, 184 ]);
	const first = serverEventLayout( 1280, minimap ), second = serverEventLayout( 1280, minimap, null, 1 );
	assert.equal( second.frame[0], first.frame[0] );
	assert.ok( second.frame[1] >= first.frame[1] + first.frame[3], "below the first frame" );
	assert.ok( second.snow[1] >= first.snow[1] + first.snow[3], "below the first globe slot" );
	assert.deepEqual( serverEventLayout( 1280, minimap, null, 0 ), first );
});

test("the server's clock runs on from the last sync", () => {
	const hud = createServerMissionHud( hudDeps() );
	hud.reconcile( state( { serverNowMs: T0 } ), true, "Ann", 1000 );
	assert.equal( hud.serverNowMs( 3500 ), T0 + 2500 );
	hud.reconcile( state( { serverNowMs: T0 } ), true, "Ann", 5000 );
	assert.equal( hud.serverNowMs( 5000 ), T0 + 4000, "the same revision keeps its base" );
	hud.reconcile( state( { revision: 6, serverNowMs: T0 + 10_000 } ), true, "Ann", 5000 );
	assert.equal( hud.serverNowMs( 5000 ), T0 + 10_000 );
});

test("the panel model's mission block: label, one countdown, counter with unit and bar, bullets", () => {
	const mission = {
		...MISSION,
		description: "Enhance items.\nEach counts once.",
		unit: "items",
		progress: 12,
		target: 20
	};
	const model = serverMissionPanelModel( state( { mission } ), T0 + HOUR, serverMissionCopy );
	assert.equal( model.missionLabel, "CURRENT MISSION" );
	assert.equal( model.clock, "23:00:00 left" );
	const block = defined( model.mission );
	assert.equal( block.name, "Test Mission" );
	assert.equal( block.badge, null );
	assert.equal( block.counter, "12 / 20" );
	assert.equal( block.unit, "items" );
	assert.equal( block.ratio, 0.6 );
	assert.deepEqual( block.bullets, [
		{ text: "Enhance items.", accent: false },
		{ text: "Each counts once.", accent: false },
		{ text: "Success starts a server event for everyone.", accent: true }
	] );
	assert.equal( model.foot, "Times are server time (" + clock( T0 + HOUR ) + ")." );
});

test("the panel model's running event: badge, counter, facts, and rows with badges and their map zone", () => {
	const zones = [ { regionId: 0x5980, x: 900, z: 1400, radius: 3000 }, {
		regionId: 0x5a80,
		x: 10,
		z: 20,
		radius: 3000
	} ];
	const detail = ( label, value, fields = {} ) => ({
		label,
		value,
		tone: "",
		untilMs: 0,
		badge: "",
		badgeTone: "",
		zone: 0,
		...fields
	});
	const hunt = event( {
		instance: 4,
		status: "running",
		startedAtMs: T0,
		done: 2,
		total: 4,
		unit: "alive",
		summary: "Wave 1/2 · 0 killed",
		description: "Enraged uniques roam.\nOnly STR hurts STR.",
		zones,
		details: [
			detail( "Wave", "1/2" ),
			detail( "Next wave", "", { untilMs: T0 + 9 * MINUTE } ),
			detail( "Killed", "0" ),
			detail( "Enraged A", "Karakoram", { badge: "STR", badgeTone: "bad", zone: 1 } ),
			detail( "Enraged B", "Hotan", { badge: "INT", badgeTone: "info", zone: 2 } ),
			detail( "Enraged C", "the wilds", { badge: "INT", badgeTone: "info", zone: 3 } )
		]
	} );
	const won = { ...MISSION, status: "succeeded", progress: 3, endedAtMs: T0, cooldownUntilMs: T0 + 4 * HOUR };
	const model = serverMissionPanelModel(
		state( { mission: won, events: [ hunt ] } ),
		T0 + 5 * MINUTE,
		serverMissionCopy
	);
	const block = defined( model.events[0] );
	assert.equal( block.key, "event:4" );
	assert.equal( block.badge, "live" );
	assert.equal( block.counter, "2 / 4" );
	assert.equal( block.unit, "alive" );
	assert.equal( block.ratio, 0.5 );
	assert.equal( block.summary, "Wave 1/2 · 0 killed" );
	assert.deepEqual( block.bullets.map( bullet => bullet.text ), [ "Enraged uniques roam.", "Only STR hurts STR." ] );
	assert.deepEqual( block.facts.map( fact => [ fact.label, fact.value ] ), [ [ "Wave", "1/2" ], [
		"Next wave",
		"4:00"
	], [
		"Killed",
		"0"
	] ] );
	assert.deepEqual( block.rows.map( row => [ row.label, row.value, row.badge, row.badgeTone ] ), [
		[ "Enraged A", "Karakoram", "STR", "bad" ],
		[ "Enraged B", "Hotan", "INT", "info" ],
		[ "Enraged C", "the wilds", "INT", "info" ]
	] );
	assert.deepEqual( block.rows[0]?.zone, { regionId: 0x5980, x: 900, y: 0, z: 1400, angle: 0 } );
	assert.deepEqual( block.rows[1]?.zone, { regionId: 0x5a80, x: 10, y: 0, z: 20, angle: 0 } );
	assert.equal( block.rows[2]?.zone, null, "a zone link past the event's zones has no map button" );
	assert.equal( model.missionLabel, "LAST MISSION" );
	assert.equal( model.clock, "Next mission in 3:55:00" );
	assert.equal( model.mission?.badge, "completed" );
});

test("the panel model's other event states: timed, upcoming, ended, cancelled, and none at all", () => {
	const now = T0 + 5 * MINUTE;
	const won = { ...MISSION, status: "succeeded", progress: 3, endedAtMs: T0, cooldownUntilMs: T0 + 4 * HOUR };
	const timed = event( {
		instance: 5,
		status: "running",
		startedAtMs: T0,
		endsAtMs: T0 + 20 * MINUTE,
		summary: "+5 pp"
	} );
	const chests = event( {
		instance: 6,
		status: "running",
		startedAtMs: T0,
		endsAtMs: T0 + 20 * MINUTE,
		done: 3,
		total: 10
	} );
	const waiting = event( { instance: 3, scheduledAtMs: T0 + MINUTE, startAtMs: T0 + 11 * MINUTE } );
	const ended = event( { instance: 1, status: "finished", endedAtMs: T0, scheduledAtMs: T0 - HOUR } );
	const cancelled = event( { instance: 2, status: "cancelled", scheduledAtMs: T0 - HOUR + 1 } );
	const stale = event( { instance: 9, mission: 0, status: "cancelled", scheduledAtMs: 0 } );
	const model = serverMissionPanelModel(
		state( { mission: won, events: [ waiting, stale, timed, chests, ended, cancelled ] } ),
		now,
		serverMissionCopy
	);
	assert.deepEqual(
		model.events.map( block => [ block.key, block.badge, block.counter, block.ratio ] ),
		[
			[ "event:1", "ended", "", null ],
			[ "event:2", "cancelled", "", null ],
			[ "event:5", "live", "15:00 left", null ],
			[ "event:6", "live", "3 / 10", 0.3 ],
			[ "event:3", "upcoming", "Starts in 6:00", null ]
		],
		"oldest first; the old mission's cancelled event is not shown"
	);
	assert.deepEqual( model.events[3]?.facts.map( fact => [ fact.label, fact.value ] ), [ [ "Time left", "15:00" ] ] );
	assert.equal( model.events[2]?.summary, "+5 pp" );
	const none = serverMissionPanelModel( state( { mission: null } ), now, serverMissionCopy );
	assert.equal( none.mission, null );
	assert.deepEqual( none.events, [] );
	assert.equal( none.clock, "" );
	assert.equal( none.foot, "Times are server time (" + clock( now ) + ")." );
});

test("the globe toggles the panel, which closes when the UI goes away", () => {
	let toggles = 0, closes = 0;
	const hud = createServerMissionHud( hudDeps( {
		togglePanel: () => toggles++,
		closePanel: () => closes++
	} ) );
	hud.reconcile( state(), true, "Ann", T0 );
	assert.equal( closes, 0 );
	assert.equal( hud.activate( SERVER_MISSION_GLOBE_ID ), true );
	assert.equal( toggles, 1 );
	hud.reconcile( state(), false, "Ann", T0 );
	assert.equal( closes, 1, "the Experimental row closes it" );
	hud.reconcile( undefined, true, "Ann", T0 );
	assert.equal( closes, 2, "the engine's absence closes it" );
});

/*
================
panelFrame

A frame and window primitives for drawing the panel in a test: texts
measured at 6 pixels a character, the measures counted.
================
*/
function panelFrame( h = 900 ) {
	const counts = { runs: 0 };
	const frame = {
		w: 1280,
		h,
		quads: [],
		controls: [],
		paths: [],
		full: [ 0, 0, 1280, 900 ],
		hover: null,
		pressed: null,
		resources: { size: () => [ 16, 16 ] },
		text: {
			run: /** @param {string} value */ value => {
				counts.runs++;
				return { width: value.length * 6 };
			},
			quads: () => []
		}
	};
	const paint = {
		beginWindow: () => [ 0, 0, 0, 0 ],
		endWindow: () => {},
		windowOrigin: /** @param {any} _ @param {{ initial: number[] }} spec */ ( _, spec ) => spec.initial,
		windowBox: () => {},
		closeButton: () => {}
	};
	return { frame: /** @type {any} */ (frame), paint: /** @type {any} */ (paint), counts };
}

/*
================
huntState

A won mission with a running hunt (two uniques, the first with a map
zone) and an ended event.
================
*/
function huntState( fields = {} ) {
	const detail = ( label, fields ) => ({
		label,
		value: "Karakoram",
		tone: "",
		untilMs: 0,
		badge: "",
		badgeTone: "",
		zone: 0,
		...fields
	});
	const hunt = event( {
		instance: 4,
		status: "running",
		startedAtMs: T0,
		done: 2,
		total: 2,
		zones: [ { regionId: 0x5980, x: 900, z: 1400, radius: 3000 } ],
		details: [
			detail( "Enraged A", { badge: "STR", badgeTone: "bad", zone: 1 } ),
			detail( "Enraged B", { badge: "INT", badgeTone: "info" } )
		]
	} );
	const ended = event( { instance: 3, status: "finished", endedAtMs: T0, scheduledAtMs: T0 - HOUR } );
	const won = { ...MISSION, status: "succeeded", progress: 3, endedAtMs: T0, cooldownUntilMs: T0 + 4 * HOUR };
	return state( { mission: won, events: [ ended, hunt ], ...fields } );
}

/*
================
panelControls

The panel's controls drawn at atMs, by id.
================
*/
function panelControls( hud, atMs ) {
	const { frame, paint } = panelFrame();
	hud.drawPanel( frame, atMs );
	return new Set( frame.controls.map( control => control.id ) );
}

test("a running event opens unfolded and an ended one folded; folds survive a sync and a vanished event drops its key", () => {
	const hud = createServerMissionHud( hudDeps( { paint: panelFrame().paint } ) );
	hud.reconcile( huntState(), true, "Ann", 1000 );
	let ids = panelControls( hud, 1000 );
	assert.ok( ids.has( "server-mission-map:event:4:0" ), "the running hunt is open: its map button stands" );
	assert.ok( !ids.has( "server-mission-map:event:4:1" ), "a row without a zone has no map button" );
	hud.activate( "server-mission-fold:event:4" );
	ids = panelControls( hud, 1000 );
	assert.ok( !ids.has( "server-mission-map:event:4:0" ), "folded" );
	hud.reconcile( huntState( { revision: 6 } ), true, "Ann", 2000 );
	ids = panelControls( hud, 2000 );
	assert.ok( !ids.has( "server-mission-map:event:4:0" ), "the fold survives a new sync" );
	hud.reconcile( huntState( { revision: 7, events: [] } ), true, "Ann", 3000 );
	panelControls( hud, 3000 );
	hud.reconcile( huntState( { revision: 8 } ), true, "Ann", 4000 );
	ids = panelControls( hud, 4000 );
	assert.ok( ids.has( "server-mission-map:event:4:0" ), "a vanished event's fold was dropped: it opens again" );
});

test("Collapse all folds every section, then Expand all opens them", () => {
	const hud = createServerMissionHud( hudDeps( { paint: panelFrame().paint } ) );
	hud.reconcile( huntState(), true, "Ann", 1000 );
	panelControls( hud, 1000 );
	hud.activate( "server-mission-fold-all" );
	assert.ok( !panelControls( hud, 1000 ).has( "server-mission-map:event:4:0" ), "all folded" );
	hud.activate( "server-mission-fold-all" );
	assert.ok( panelControls( hud, 1000 ).has( "server-mission-map:event:4:0" ), "all open" );
});

test("Show on map hands the row's zone to the map", () => {
	/** @type {unknown[]} */
	const shown = [];
	const hud = createServerMissionHud(
		hudDeps( { paint: panelFrame().paint, showOnMap: centre => shown.push( centre ) } )
	);
	hud.reconcile( huntState(), true, "Ann", 1000 );
	panelControls( hud, 1000 );
	assert.ok( hud.activate( "server-mission-map:event:4:0" ) );
	hud.activate( "server-mission-map:event:4:9" );
	assert.deepEqual(
		shown,
		[ { regionId: 0x5980, x: 900, y: 0, z: 1400, angle: 0 } ],
		"a row past the list shows nothing"
	);
});

test("an unchanged panel reuses its layout between frames", () => {
	const { frame, paint, counts } = panelFrame();
	const hud = createServerMissionHud( hudDeps( { paint } ) );
	hud.reconcile( huntState(), true, "Ann", 1000 );
	hud.drawPanel( frame, 1000 );
	assert.ok( counts.runs > 0, "the first frame measures" );
	const first = counts.runs;
	hud.drawPanel( frame, 1400 );
	hud.drawPanel( frame, 1900 );
	assert.equal( counts.runs, first, "the same second measures nothing again" );
	hud.drawPanel( frame, 2100 );
	assert.equal( counts.runs, 2 * first, "a new second lays out once" );
	hud.activate( "server-mission-fold:event:4" );
	hud.drawPanel( frame, 2200 );
	assert.ok( counts.runs > 2 * first, "a fold lays out again" );
});

test("a scrolling panel reuses its layout between frames too", () => {
	const { frame, paint, counts } = panelFrame( 260 );
	const hud = createServerMissionHud( hudDeps( { paint } ) );
	hud.reconcile( huntState(), true, "Ann", 1000 );
	hud.drawPanel( frame, 1000 );
	assert.ok( frame.controls.some( control => control.id === "server-mission-scroll-down" ), "the panel scrolls" );
	const first = counts.runs;
	hud.drawPanel( frame, 1400 );
	hud.drawPanel( frame, 1900 );
	assert.equal( counts.runs, first, "the same second measures nothing again" );
});
