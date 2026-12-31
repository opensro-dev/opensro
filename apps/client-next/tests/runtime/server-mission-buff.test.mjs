/*
===========================================================================

server-mission-buff.test.mjs - a Server Mission reward buff on the board

Port-only, custom (server SRO_SERVER_MISSIONS). The optional event buff
the 0x3FE3 state carries (Blacksmith's Blessing): its decoding (absent,
well formed, malformed), the receipt stamp, and the one board slot per
key that wears the strongest instance in force, with the owner's
tooltip, a countdown on server time, no cancel, and no dependence on the
Experimental "Server Missions" row (the board never reads it).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { defined } from "../helpers/defined.mjs";
const { decodeServerMission, createServerMission, OP_SERVER_MISSION } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/server-mission/server-mission.ts"
);
const { serverMissionBuffRows, remainingText } = await import(
	"../../src/engine/foundation/gameplay/server-mission-buff.ts"
);
const { buffBoard } = await import( "../../src/engine/foundation/ui/buff-board.ts" );

const T0 = 1_800_000_000_000;
const MINUTE = 60_000;
const NAME = "Blacksmith's Blessing";
const ICON = "v1696/icon/etc/event_probability_up.ddj";
const ICON_URL = "/assets/images/v1696/icon/etc/event_probability_up.texture";

/*
================
buff
================
*/
function buff( level, untilMs ) {
	return {
		key: "blacksmith-blessing",
		icon: ICON,
		title: NAME,
		text: `Equipment reinforcement success rates are increased by ${level} percentage points.`,
		level,
		untilMs
	};
}

/*
================
running

A running Blessing instance started at startedAtMs with its buff.
================
*/
function running( instance, startedAtMs, level, minutes ) {
	return {
		instance,
		mission: 1,
		name: NAME,
		description: "",
		status: "running",
		scheduledAtMs: startedAtMs,
		startAtMs: startedAtMs,
		startedAtMs,
		endedAtMs: 0,
		done: 0,
		total: 0,
		endsAtMs: startedAtMs + minutes * MINUTE,
		details: [ { label: "Reinforcement bonus", value: `+${level} pp`, tone: "good", untilMs: 0 } ],
		buff: buff( level, startedAtMs + minutes * MINUTE )
	};
}

/*
================
body
================
*/
function body( events, serverNowMs = T0, revision = 5 ) {
	return { kind: "state", generation: 1, revision, serverNowMs, mission: null, previous: null, events };
}

/*
================
frame
================
*/
function frame( value ) {
	return { opcode: OP_SERVER_MISSION, payload: new TextEncoder().encode( JSON.stringify( value ) ) };
}

/*
================
held

The worker's state after one sync received at frame clock receivedAtMs.
================
*/
function held( events, serverNowMs = T0, receivedAtMs = 0 ) {
	const worker = createServerMission();
	worker.receive( frame( body( events, serverNowMs ) ), receivedAtMs );
	return defined( worker.state() );
}

test("an event buff decodes when present, is absent otherwise, and a malformed one is refused", () => {
	const decoded = decodeServerMission( frame( body( [ running( 1, T0, 3, 60 ) ] ) ).payload );
	assert.ok( decoded.kind === "state" );
	assert.deepEqual( decoded.state.events[0].buff, buff( 3, T0 + 60 * MINUTE ) );
	const { buff: _, ...plain } = running( 1, T0, 3, 60 );
	const older = decodeServerMission( frame( body( [ plain ] ) ).payload );
	assert.ok( older.kind === "state" );
	assert.equal( "buff" in older.state.events[0], false, "a server that predates the field" );
	for (
		const bad of [
			{ ...buff( 3, T0 ), key: "" },
			{ ...buff( 3, T0 ), icon: "../secret.ddj" },
			{ ...buff( 3, T0 ), icon: "/v1696/icon/x.ddj" },
			{ ...buff( 3, T0 ), icon: "v1696/icon/x.png" },
			{ ...buff( 3, T0 ), level: -1 },
			{ ...buff( 3, T0 ), untilMs: "soon" },
			{ ...buff( 3, T0 ), text: "x".repeat( 257 ) },
			"buff"
		]
	) {
		assert.throws( () =>
			decodeServerMission( frame( body( [ { ...running( 1, T0, 3, 60 ), buff: bad } ] ) ).payload )
		);
	}
});

test("a state the frame moves is stamped with the frame clock; a dropped one keeps its stamp", () => {
	const worker = createServerMission();
	assert.equal( worker.receive( frame( body( [], T0, 5 ) ), 1000 ), true );
	assert.equal( worker.state()?.receivedAtMs, 1000 );
	worker.receive( frame( body( [], T0 + MINUTE, 4 ) ), 2000 );
	assert.equal( worker.state()?.receivedAtMs, 1000, "an older revision moves nothing" );
	worker.receive( frame( body( [], T0 + MINUTE, 6 ) ), 3000 );
	assert.equal( worker.state()?.receivedAtMs, 3000 );
});

test("one slot wears the owner's tooltip and counts down on server time", () => {
	const state = held( [ running( 1, T0, 3, 60 ) ], T0 + 12 * MINUTE + 28_000, 5000 );
	const rows = serverMissionBuffRows( state, 5000 );
	assert.equal( rows.length, 1 );
	assert.equal( rows[0].path, ICON_URL );
	assert.equal(
		rows[0].helpText,
		"Blacksmith's Blessing\nEquipment reinforcement success rates are increased by 3 percentage points.\nRemaining time: 00:47:32"
	);
	assert.ok( Math.abs( rows[0].fraction - (47 * MINUTE + 32_000) / (60 * MINUTE) ) < 1e-9 );
	const later = serverMissionBuffRows( state, 5000 + 47 * MINUTE );
	assert.match( later[0].helpText, /Remaining time: 00:00:32$/ );
	assert.equal(
		serverMissionBuffRows( state, 5000 + 47 * MINUTE + 32_000 ).length,
		0,
		"the slot leaves at its end before the sync that ends the instance"
	);
});

test("overlapping instances show one slot with the strongest bonus in force, then fall back", () => {
	// Owner 2026-12-14: A +3 from 14:00 to 15:00, B +5 from 14:15 to 14:45.
	const events = [ running( 1, T0, 3, 60 ), running( 2, T0 + 15 * MINUTE, 5, 30 ) ];
	const state = held( events, T0 + 20 * MINUTE, 0 );
	const during = serverMissionBuffRows( state, 0 );
	assert.equal( during.length, 1, "one icon only" );
	assert.match( during[0].helpText, /increased by 5 percentage points\.\nRemaining time: 00:25:00$/ );
	const after = serverMissionBuffRows( state, 26 * MINUTE );
	assert.equal( after.length, 1 );
	assert.match( after[0].helpText, /increased by 3 percentage points\.\nRemaining time: 00:14:00$/ );
	const cancelled = held( [ events[0], { ...events[1], status: "cancelled", buff: undefined } ], T0 + 20 * MINUTE );
	assert.match( serverMissionBuffRows( cancelled, 0 )[0].helpText, /3 percentage points/, "cancelling B keeps A" );
	assert.equal( serverMissionBuffRows( held( [] ), 0 ).length, 0, "no instance, no slot" );
});

test("an equal bonus shows the latest end", () => {
	const state = held( [ running( 1, T0, 3, 60 ), running( 2, T0 + 30 * MINUTE, 3, 60 ) ], T0 + 30 * MINUTE );
	assert.match( serverMissionBuffRows( state, 0 )[0].helpText, /Remaining time: 01:00:00$/ );
});

test("a reconnect during an overlap draws the same slot from the entry snapshot", () => {
	const events = [ running( 1, T0, 3, 60 ), running( 2, T0 + 15 * MINUTE, 5, 30 ) ];
	const fresh = createServerMission();
	fresh.receive( frame( body( events, T0 + 40 * MINUTE, 9 ) ), 123 );
	const rows = serverMissionBuffRows( defined( fresh.state() ), 123 );
	assert.equal( rows.length, 1 );
	assert.match( rows[0].helpText, /5 percentage points\.\nRemaining time: 00:05:00$/ );
});

test("the board draws the slot from the shard state alone, without a cancel", () => {
	const game = /** @type {import("../../src/engine/contracts/gameplay.ts").GameplayState} */ ({
		localGid: 1,
		serverMission: held( [ running( 1, T0, 3, 60 ) ] )
	});
	const rows = buffBoard( game, 0 ).filter( entry => entry.id === "server-mission-buff:blacksmith-blessing" );
	assert.equal( rows.length, 1 );
	assert.equal( rows[0].path, ICON_URL );
	assert.equal( rows[0].label, NAME );
	assert.equal( "cancel" in rows[0], false, "the buff cannot be cancelled" );
	const quiet = /** @type {import("../../src/engine/contracts/gameplay.ts").GameplayState} */ ({ localGid: 1 });
	assert.equal( buffBoard( quiet, 0 ).length, 0, "no shard state (the switch off), no slot" );
});

test("the countdown reads HH:MM:SS, rounded up to the second", () => {
	assert.equal( remainingText( 47 * MINUTE + 31_001 ), "00:47:32" );
	assert.equal( remainingText( 25 * 60 * MINUTE ), "25:00:00" );
	assert.equal( remainingText( -5 ), "00:00:00" );
});
