/*
===========================================================================

skill-press.test.mjs - tests for skill-queue.ts, skill-cooldowns.ts and the
gameplay press path: a cooling-down press is held or denied on the client,
never sent to be refused

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const queue = await import( "../../src/engine/foundation/gameplay/skill-queue.ts" );
const cooldowns = await import( "../../src/engine/foundation/gameplay/skill-cooldowns.ts" );
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);

const { QUEUE_WINDOW_MS, ARRIVAL_MARGIN_MS, decidePress, createSkillPressQueue } = queue;
const FIXTURE = new URL(
	"../../../server/internal/game/item/wire/testdata/skill_action_result_fixture.json",
	import.meta.url
);

// ============================================================================
// decidePress

test("a ready skill is sent", () => {
	assert.deepEqual( decidePress( undefined, 50, 1000 ), { kind: "send" } );
	assert.deepEqual( decidePress( 0, 50, 1000 ), { kind: "send" } );
});

test("a skill ready by the time the press arrives is sent", () => {
	// 40 ms left, the press takes 75 ms to arrive.
	assert.deepEqual( decidePress( 40, 75, 1000 ), { kind: "send" } );
});

test("a nearly ready skill is held to arrive just after the server's cooldown ends", () => {
	const d = decidePress( 300, 75, 1000 );
	assert.deepEqual( d, { kind: "queue", fireAtMs: 1000 + 300 - 75 + ARRIVAL_MARGIN_MS } );
	// It arrives one delivery later: just after readiness.
	assert.equal( d.fireAtMs + 75 - (1000 + 300), ARRIVAL_MARGIN_MS );
});

test("a skill further off than the ping-scaled queue window is denied", () => {
	assert.deepEqual( decidePress( QUEUE_WINDOW_MS, 0, 1000 ), {
		kind: "queue",
		fireAtMs: 1000 + QUEUE_WINDOW_MS + ARRIVAL_MARGIN_MS
	} );
	assert.deepEqual( decidePress( QUEUE_WINDOW_MS + 1, 0, 1000 ), {
		kind: "deny",
		remainingMs: QUEUE_WINDOW_MS + 1
	} );
	// 500 ms one-way: 900 ms left, far outside the old local window, is held.
	for ( const oneWayMs of [ 75, 100, 500 ] ) {
		assert.deepEqual( decidePress( QUEUE_WINDOW_MS + oneWayMs, oneWayMs, 1000 ), {
			kind: "queue",
			fireAtMs: 1000 + QUEUE_WINDOW_MS + ARRIVAL_MARGIN_MS
		} );
		assert.deepEqual( decidePress( QUEUE_WINDOW_MS + oneWayMs + 1, oneWayMs, 1000 ), {
			kind: "deny",
			remainingMs: QUEUE_WINDOW_MS + oneWayMs + 1
		} );
	}
});

// ============================================================================
// createSkillPressQueue

test("one held press: a newer press replaces it, and it fires once when due", () => {
	const q = createSkillPressQueue();
	q.queue( { skill: 1, command: "a", fireAtMs: 500 }, 0 );
	q.queue( { skill: 2, command: "b", fireAtMs: 600 }, 0 );
	assert.equal( q.due( 599 ), null );
	assert.equal( q.due( 600 )?.command, "b" );
	assert.equal( q.due( 700 ), null );
});

test("cancel drops the held press", () => {
	const q = createSkillPressQueue();
	assert.equal( q.cancel(), false );
	q.queue( { skill: 1, command: "a", fireAtMs: 500 }, 0 );
	assert.equal( q.cancel(), true );
	assert.equal( q.due( 1000 ), null );
});

test("the round trip is the smoothed time to each press's first answer", () => {
	const q = createSkillPressQueue();
	assert.equal( q.oneWayMs(), 0 );
	q.sent( 0, 1 );
	q.answered( 200 );
	assert.equal( q.oneWayMs(), 100 );
	// A second answer to the same press is not a sample.
	q.answered( 900 );
	assert.equal( q.oneWayMs(), 100 );
	q.sent( 1000, 1 );
	q.answered( 1360 );
	assert.equal( q.oneWayMs(), (200 + (360 - 200) / 8) / 2 );
	// A stall is not a sample.
	q.sent( 2000, 1 );
	q.answered( 9000 );
	assert.equal( q.oneWayMs(), (200 + (360 - 200) / 8) / 2 );
});

test("a press the server queues is published until its count drains", () => {
	const q = createSkillPressQueue();
	q.sent( 1000, 5 );
	assert.equal( q.commandCount( 1, 2, 1010 ), true );
	assert.deepEqual( q.state().skillQueue, { skill: 5, sinceMs: 1010 } );
	// A refused replacement keeps the count and what waits.
	q.sent( 1100, 6 );
	assert.equal( q.commandCount( 3, 2, 1110 ), false );
	assert.equal( q.state().skillQueue?.skill, 5 );
	// A queued attack replaces the skill.
	q.commandSent();
	assert.equal( q.commandCount( 1, 2, 1200 ), true );
	assert.equal( q.state().skillQueue, undefined );
	q.sent( 1300, 7 );
	q.commandCount( 1, 2, 1310 );
	// Promotion releases the count to one.
	assert.equal( q.commandCount( 2, 1, 1500 ), true );
	assert.equal( q.state().skillQueue, undefined );
});

test("a press at a target is starting until its own cast opens", () => {
	const q = createSkillPressQueue(), TARGET = 9;
	assert.equal( q.starting(), false );
	q.sent( 0, 5, TARGET );
	assert.equal( q.starting(), true, "no prediction is needed" );
	q.started();
	assert.equal( q.starting(), false );
	// Queued behind the front command, whose own cast opens first.
	q.sent( 100, 6, TARGET );
	q.commandCount( 1, 2, 110 );
	q.started();
	assert.equal( q.starting(), true, "the front one's cast is not its own" );
	// That cast may also open before the server's count arrives.
	q.sent( 200, 7, TARGET );
	q.started();
	q.commandCount( 1, 2, 210 );
	q.commandCount( 2, 1, 400 );
	assert.equal( q.starting(), true, "at the front, its own cast is awaited" );
	q.started();
	assert.equal( q.starting(), false );
});

test("another command, a vanished target or a reset ends a starting press", () => {
	const TARGET = 9;
	for ( const end of [ "commandSent", "targetGone", "clear" ] ) {
		const q = createSkillPressQueue();
		q.sent( 0, 5, TARGET );
		q[end]( TARGET );
		assert.equal( q.starting(), false, end );
	}
	const untargeted = createSkillPressQueue();
	untargeted.sent( 0, 5 );
	assert.equal( untargeted.starting(), false );
});

test("a client-held press outranks the server's and keeps its start across re-presses", () => {
	const q = createSkillPressQueue();
	q.sent( 0, 5 );
	q.commandCount( 1, 2, 10 );
	q.queue( { skill: 8, command: "a", fireAtMs: 400 }, 100 );
	q.queue( { skill: 8, command: "a", fireAtMs: 420 }, 200 );
	assert.deepEqual( q.state().skillQueue, { skill: 8, sinceMs: 100, fireAtMs: 420 } );
});

// ============================================================================
// skill-cooldowns.ts stand-ins

/** @type {any} Only the cooldown fields take part. */
const SKILL = { id: 7, cooldownGroup: 0, cooldownMs: 2000 };

test("an accepted cooldown starts when the server started it", () => {
	const c = cooldowns.createSkillCooldowns();
	// Answered at 1000, one delivery (100 ms) after the server started it.
	c.accepted( SKILL, 900, 1000 );
	assert.equal( cooldowns.skillCooldown( c.state(), { id: 7, cooldownGroup: 0 }, 1000 )?.remainingMs, 1900 );
});

test("a press stands in for its cooldown until the answer replaces it", () => {
	const c = cooldowns.createSkillCooldowns();
	c.pressed( SKILL, 1100, 1700, 1000 );
	assert.equal( cooldowns.skillCooldown( c.state(), { id: 7, cooldownGroup: 0 }, 1050 )?.remainingMs, 2050 );
	c.accepted( SKILL, 1100, 1200 );
	assert.equal( c.state().length, 1 );
	assert.equal( c.state()[0].provisionalUntilMs, undefined );
	// An accepted row outlives the stand-in's deadline.
	c.step( 1800 );
	assert.ok( cooldowns.skillCooldown( c.state(), { id: 7, cooldownGroup: 0 }, 1800 ) );
});

test("a refusal or a missing answer removes the stand-in", () => {
	const c = cooldowns.createSkillCooldowns();
	c.pressed( SKILL, 1100, 1700, 1000 );
	assert.equal( c.refused(), true );
	assert.equal( cooldowns.skillCooldown( c.state(), { id: 7, cooldownGroup: 0 }, 1100 ), null );
	c.pressed( SKILL, 1100, 1700, 1000 );
	c.step( 1699 );
	assert.ok( cooldowns.skillCooldown( c.state(), { id: 7, cooldownGroup: 0 }, 1699 ) );
	c.step( 1700 );
	assert.equal( cooldowns.skillCooldown( c.state(), { id: 7, cooldownGroup: 0 }, 1700 ), null );
});

// ============================================================================
// The gameplay press path

const LOCAL_GID = 7;
const QUICK = 501;
const SLOW = 502;
/** @type {import("../../src/engine/contracts/world.ts").EntityState} */
const local = {
	gid: LOCAL_GID,
	refObjId: 1907,
	kind: "local-player",
	name: "presser",
	regionId: 257,
	x: 100,
	y: 0,
	z: 100,
	heading: 0
};

/*
================
skillRef

An untargeted skill with a cooldown.
================
*/
function skillRef( id, cooldownMs ) {
	return {
		id,
		group: id,
		level: 1,
		status: false,
		effectRider: false,
		ui: {
			name: `SKILL_${id}`,
			trainable: true,
			spCost: 1,
			targetRequired: false,
			cooldownMs,
			// Any weapon, no other gate: the server admits every press.
			admit: { weaponKinds: [ 255, 255 ] },
			masteries: [ { ID: 0, Level: 0 }, { ID: 0, Level: 0 } ],
			prerequisites: [ { ID: 0, Level: 0 }, { ID: 0, Level: 0 }, { ID: 0, Level: 0 } ]
		}
	};
}

/*
================
presser

A gameplay owner knowing QUICK (300 ms cooldown) and SLOW (5 s), the
skill presses it sends, and the sounds it plays.
================
*/
function presser() {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [], sounds = [];
	const game = createGameplay( f => sent.push( f ), handle => sounds.push( handle ) );
	game.bootstrap( {
		simulationProtocolVersion: 1,
		character: { skills: [ QUICK, SLOW ] },
		refSkillSnapshot: [ skillRef( QUICK, 300 ), skillRef( SLOW, 5000 ) ]
	} );
	game.seed( local );
	const presses = () => sent.filter( f => f.opcode === 0x72cd && f.payload[1] === 4 );
	return { game, presses, sounds };
}

test("a re-press inside the cooldown is held and goes out once the skill is ready", () => {
	const { game, presses } = presser();
	game.command( { kind: "skill", skillId: QUICK }, 1000, undefined, local );
	assert.equal( presses().length, 1 );
	// 100 ms later: 200 ms of cooldown left, inside the queue window.
	assert.equal( game.command( { kind: "skill", skillId: QUICK }, 1100, undefined, local ), null );
	assert.equal( presses().length, 1, "a cooling-down press was sent" );
	assert.equal( game.take()?.skillQueue?.skill, QUICK );
	for ( let now = 1116; now < 1300; now += 16 ) game.step( now, local );
	assert.equal( presses().length, 1, "the held press left before the cooldown ended" );
	for ( let now = 1300; now <= 1400; now += 16 ) game.step( now, local );
	assert.equal( presses().length, 2, "the held press never left" );
	assert.equal( game.take()?.skillQueue, undefined );
	game.dispose();
});

test("a press far from ready is denied silently and nothing sent", () => {
	const { game, presses, sounds } = presser();
	game.command( { kind: "skill", skillId: SLOW }, 1000, undefined, local );
	game.command( { kind: "skill", skillId: SLOW }, 1100, undefined, local );
	assert.equal( presses().length, 1 );
	assert.deepEqual( sounds, [] );
	const state = game.take();
	assert.equal( state?.skillDenied?.skill, SLOW );
	assert.equal( state?.skillQueue, undefined );
	game.dispose();
});

test("a ground click drops a held press", () => {
	const { game, presses } = presser();
	game.command( { kind: "skill", skillId: QUICK }, 1000, undefined, local );
	game.command( { kind: "skill", skillId: QUICK }, 1100, undefined, local );
	game.command( { kind: "move", destination: { ...local, x: 200, angle: 0 } }, 1150, undefined, local );
	for ( let now = 1166; now <= 1600; now += 16 ) game.step( now, local );
	assert.equal( presses().length, 1, "the dropped press went out" );
	game.dispose();
});

test("a refusal frees the skill for an immediate retry", () => {
	const { game, presses } = presser();
	game.command( { kind: "skill", skillId: SLOW }, 1000, undefined, local );
	game.receive( { opcode: 0xb245, payload: Uint8Array.of( 2, 4 ) }, 1100 );
	game.command( { kind: "skill", skillId: SLOW }, 1150, undefined, local );
	assert.equal( presses().length, 2 );
	game.dispose();
});

test("only the local player's own answers time the round trip", () => {
	const { game } = presser();
	const fixture = JSON.parse( readFileSync( FIXTURE, "utf8" ) ), peerCast = fixture.scenarios[0];
	assert.notEqual( fixture.expect.casterGid, LOCAL_GID );
	game.command( { kind: "skill", skillId: QUICK }, 1000, undefined, local );
	// A nearby caster's cast lands first; the press's own admission at 1060.
	game.receive( { opcode: peerCast.opcode, payload: Buffer.from( peerCast.payloadHex, "hex" ) }, 1020 );
	game.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 1 ) }, 1060 );
	assert.equal( game.command( { kind: "skill", skillId: QUICK }, 1100, undefined, local ), null );
	// One delivery is 30 ms: 200 ms left, sent 30 ms early, plus the margin.
	assert.equal( game.take()?.skillQueue?.fireAtMs, 1100 + 200 - 30 + ARRIVAL_MARGIN_MS );
	game.dispose();
});

/*
================
castOpen

A B245 that opens the local caster's cast of skill: result 1, the skill,
the caster and cast token 1, no target.
================
*/
function castOpen( skill ) {
	const open = Buffer.alloc( 19 );
	open[0] = 1;
	open.writeUInt32LE( skill, 2 );
	open.writeUInt32LE( LOCAL_GID, 6 );
	open.writeUInt32LE( 1, 10 );
	return new Uint8Array( open );
}

test("the queue window counts from arrival: at 100 ms one-way, 450 ms left is held, 501 ms denied", () => {
	const { game, presses } = presser();
	// Cast at 1000; its B245 open lands at 1200, a 200 ms round trip, so the
	// cooldown started one delivery earlier (1100) and ends at 6100.
	game.command( { kind: "skill", skillId: SLOW }, 1000, undefined, local );
	game.receive( { opcode: 0xb245, payload: castOpen( SLOW ) }, 1200 );
	// 501 ms left arrives with 401 to wait: outside the window.
	assert.equal( game.command( { kind: "skill", skillId: SLOW }, 5599, undefined, local ), null );
	assert.equal( game.take()?.skillQueue, undefined );
	// 450 ms left arrives with 350 to wait: held, and sent 80 ms before the
	// local end so it lands ARRIVAL_MARGIN_MS after it.
	assert.equal( game.command( { kind: "skill", skillId: SLOW }, 5650, undefined, local ), null );
	assert.equal( game.take()?.skillQueue?.fireAtMs, 5650 + 450 - 100 + ARRIVAL_MARGIN_MS );
	game.step( 6019, local );
	assert.equal( presses().length, 1, "the held press left early" );
	game.step( 6020, local );
	assert.equal( presses().length, 2, "the held press never left" );
	game.dispose();
});

/*
================
targetedPresser

A gameplay owner knowing TARGETED (300 ms cooldown, target required) and
two monsters it can read: 9 and 10, which dead makes a corpse.
================
*/
function targetedPresser( dead = false ) {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	/** @type {Map<number, import("../../src/engine/contracts/world.ts").EntityState>} */
	const entities = new Map();
	for ( const gid of [ 9, 10 ] ) {
		entities.set( gid, {
			...local,
			gid,
			kind: "monster",
			name: "mob",
			x: local.x + 10,
			...(gid === 10 && dead ? { appearanceState: [ 2, 0, 0 ] } : {})
		} );
	}
	const game = createGameplay( f => sent.push( f ), () => {}, () => {}, gid => entities.get( gid ) );
	const row = skillRef( TARGETED, 300 );
	game.bootstrap( {
		simulationProtocolVersion: 1,
		character: { skills: [ TARGETED ] },
		// Range 60: the monsters stand within it, so the server casts at once.
		refSkillSnapshot: [ { ...row, ui: { ...row.ui, targetRequired: true, range: 60, targets: 6 } } ]
	} );
	game.seed( local );
	// The target gid of each skill press (SkillAction +7).
	const targets = () =>
		sent.filter( f => f.opcode === 0x72cd && f.payload[1] === 4 ).map( f =>
			Buffer.from( f.payload ).readUInt32LE( 7 )
		);
	// A select, granted at once (B45A [1, gid, 0, ...]).
	const select = ( gid, now ) => {
		game.command( { kind: "select", gid }, now, entities.get( gid ), local );
		const grant = Buffer.alloc( 11 );
		grant[0] = 1;
		grant.writeUInt32LE( gid, 1 );
		game.receive( { opcode: 0xb45a, payload: grant }, now );
	};
	const press = ( gid, now ) =>
		game.command( { kind: "skill", skillId: TARGETED, gid }, now, entities.get( gid ), local );
	return { game, targets, select, press };
}

const TARGETED = 503;

test("a held press goes to the newest selection, as a fresh press would", () => {
	const { game, targets, select, press } = targetedPresser();
	select( 9, 900 );
	press( 9, 1000 );
	assert.equal( press( 9, 1100 ), null, "the re-press was not held" );
	select( 10, 1150 );
	for ( let now = 1166; now <= 1400; now += 16 ) game.step( now, local );
	assert.deepEqual( targets(), [ 9, 10 ] );
	game.dispose();
});

test("a held press at a monster that died lapses", () => {
	const { game, targets, select, press } = targetedPresser( true );
	select( 9, 900 );
	press( 9, 1000 );
	press( 9, 1100 );
	select( 10, 1150 );
	for ( let now = 1166; now <= 1400; now += 16 ) game.step( now, local );
	assert.deepEqual( targets(), [ 9 ] );
	game.dispose();
});

/*
================
cooldownAfterPress

Presses a targeted skill (range 60, 5 s cooldown) at a monster dx away and
returns the cooldown the client shows right after.
================
*/
function cooldownAfterPress( dx ) {
	const game = createGameplay( () => {} );
	const row = skillRef( TARGETED, 5000 );
	game.bootstrap( {
		simulationProtocolVersion: 1,
		character: { skills: [ TARGETED ] },
		refSkillSnapshot: [ { ...row, ui: { ...row.ui, targetRequired: true, range: 60, targets: 6 } } ]
	} );
	game.seed( local );
	/** @type {import("../../src/engine/contracts/world.ts").EntityState} */
	const monster = { ...local, gid: 9, kind: "monster", name: "mob", x: local.x + dx };
	game.command( { kind: "skill", skillId: TARGETED, gid: 9 }, 1000, monster, local );
	const shown = cooldowns.skillCooldown(
		game.take()?.skillCooldowns ?? [],
		{ id: TARGETED, cooldownGroup: 0 },
		1010
	);
	game.dispose();
	return shown;
}

test("a press the server must run to first shows no cooldown until the cast starts", () => {
	assert.ok( cooldownAfterPress( 50 ), "an in-range press stands in for its cooldown" );
	assert.equal( cooldownAfterPress( 200 ), null, "an out-of-range press showed a cooldown that would vanish" );
});

/*
================
cooldownAfterPressWithMp

Presses an untargeted skill costing 50 MP (5 s cooldown) with mp of 100
maximum and returns the cooldown the client shows right after.
================
*/
function cooldownAfterPressWithMp( mp ) {
	const game = createGameplay( () => {} );
	const row = skillRef( SLOW, 5000 );
	game.bootstrap( {
		simulationProtocolVersion: 1,
		character: { skills: [ SLOW ], mp, maxMp: 100 },
		refSkillSnapshot: [ { ...row, ui: { ...row.ui, mp: 50 } } ]
	} );
	game.seed( local );
	game.command( { kind: "skill", skillId: SLOW }, 1000, undefined, local );
	const shown = cooldowns.skillCooldown( game.take()?.skillCooldowns ?? [], { id: SLOW, cooldownGroup: 0 }, 1010 );
	game.dispose();
	return shown;
}

test("a press the caster cannot pay MP for shows no cooldown", () => {
	assert.ok( cooldownAfterPressWithMp( 60 ), "a paid press stands in for its cooldown" );
	assert.equal( cooldownAfterPressWithMp( 10 ), null, "a press the server refuses for MP showed a cooldown" );
});

/*
================
cooldownAfterRidingPress

Presses an untargeted skill (5 s cooldown) as a rider or on foot and
returns whether it was sent, the cooldown the client shows right after and
the notices raised.
================
*/
function cooldownAfterRidingPress( mountedOn, needsFooting ) {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const game = createGameplay( f => sent.push( f ) );
	const row = skillRef( SLOW, 5000 );
	game.bootstrap( {
		simulationProtocolVersion: 1,
		character: { skills: [ SLOW ] },
		refSkillSnapshot: [ { ...row, ui: { ...row.ui, needsFooting } } ]
	} );
	const rider = { ...local, ...(mountedOn ? { mountedOn } : {}) };
	game.seed( rider );
	game.command( { kind: "skill", skillId: SLOW }, 1000, undefined, rider );
	const state = game.take();
	const shown = cooldowns.skillCooldown( state?.skillCooldowns ?? [], { id: SLOW, cooldownGroup: 0 }, 1010 );
	game.dispose();
	return {
		sent: sent.filter( f => f.opcode === 0x72cd && f.payload[1] === 4 ).length,
		shown,
		notices: (state?.notices ?? []).map( n => n.key )
	};
}

test("a rider's press is refused at the press, as 6FCD50", () => {
	for ( const needsFooting of [ false, true ] ) {
		const riding = cooldownAfterRidingPress( 88, needsFooting ),
			walking = cooldownAfterRidingPress( 0, needsFooting );
		assert.equal( riding.sent, 0, "a rider's skill press left the client" );
		assert.equal( riding.shown, null, "a refused press showed a cooldown" );
		assert.ok( riding.notices.includes( "UIIT_MSG_SKILL_USE_FAIL_CANT_USESKILL_IN_RIDESTATE" ) );
		assert.equal( walking.sent, 1 );
		assert.ok( walking.shown, "an on-foot press stands in for its cooldown" );
	}
});

test("seated and mounted skill presses never invent a pending approach", () => {
	for ( const posture of [ "seated", "mounted" ] ) {
		for ( const needsFooting of [ false, true ] ) {
			for ( const path of [ "targeted", "self", "untargeted" ] ) {
				const sent = [], game = createGameplay( frame => sent.push( frame ) );
				const row = skillRef( SLOW, 5000 );
				const caster = {
					...local,
					movementMode: posture === "seated" ? 4 : 0,
					mountedOn: posture === "mounted" ? 99 : undefined
				};
				const target = { ...local, gid: 9, kind: /** @type {const} */ ("monster"), x: 150 };
				game.bootstrap( {
					simulationProtocolVersion: 1,
					character: { skills: [ SLOW ] },
					refSkillSnapshot: [ {
						...row,
						ui: {
							...row.ui,
							needsFooting,
							actionMs: 1000,
							targetRequired: path !== "untargeted",
							targetSelf: path === "self",
							targets: 7,
							range: 60
						}
					} ]
				} );
				game.seed( caster );
				game.command(
					{ kind: "skill", skillId: SLOW, ...(path === "targeted" ? { gid: 9 } : {}) },
					1000,
					path === "targeted" ? target : undefined,
					caster
				);
				// 6FCD50 sends nothing for a rider.
				assert.equal( sent.length, posture === "mounted" ? 0 : 1 );
				if ( sent.length ) assert.equal( sent[0].opcode, 0x72cd );
				const pressed = game.take();
				assert.equal( pressed?.castPrediction, undefined );
				assert.equal( pressed?.skillQueue, undefined );
				assert.equal(
					pressed?.skillCooldowns?.some( entry => entry.provisionalUntilMs !== undefined ) ?? false,
					false
				);
				if ( posture === "seated" ) {
					// Our server consumes the command by standing: no B245 follows.
					const stand = Buffer.alloc( 6 );
					stand.writeUInt32LE( LOCAL_GID );
					stand[4] = 1;
					game.receive( { opcode: 0x3122, payload: stand }, 1100 );
					game.step( 10000, { ...local, movementMode: 0 } );
					assert.equal(
						game.take()?.skillQueue,
						undefined,
						"a stand-only reply leaves no stuck next-skill icon"
					);
					assert.equal( sent.length, 1, "standing must not resend the consumed skill" );
				}
				game.dispose();
			}
		}
	}
});

test("a press the server queues drops its cooldown stand-in", () => {
	const { game } = presser();
	game.command( { kind: "skill", skillId: SLOW }, 1000, undefined, local );
	assert.ok( cooldowns.skillCooldown( game.take()?.skillCooldowns ?? [], { id: SLOW, cooldownGroup: 0 }, 1010 ) );
	game.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 2 ) }, 1050 );
	assert.equal(
		cooldowns.skillCooldown( game.take()?.skillCooldowns ?? [], { id: SLOW, cooldownGroup: 0 }, 1060 ),
		null
	);
	game.dispose();
});

test("a press the server runs to its target for shows as next until its cast starts", () => {
	const game = createGameplay( () => {} );
	const row = skillRef( TARGETED, 5000 );
	game.bootstrap( {
		simulationProtocolVersion: 1,
		character: { skills: [ TARGETED ] },
		refSkillSnapshot: [ { ...row, ui: { ...row.ui, targetRequired: true, range: 60, targets: 6 } } ]
	} );
	game.seed( local );
	/** @type {import("../../src/engine/contracts/world.ts").EntityState} */
	const monster = { ...local, gid: 9, kind: "monster", name: "mob", x: local.x + 200 };
	game.command( { kind: "skill", skillId: TARGETED, gid: 9 }, 1000, monster, local );
	assert.deepEqual( game.take()?.skillQueue, { skill: TARGETED, sinceMs: 1000 } );
	// The admission (B2CD arm, count 1) leaves the run-up in place.
	game.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 1 ) }, 1100 );
	assert.equal( game.take()?.skillQueue?.skill, TARGETED );
	// In range the cast is refused or opens: nothing waits any more.
	game.receive( { opcode: 0xb245, payload: Uint8Array.of( 2, 4 ) }, 3000 );
	assert.equal( game.take()?.skillQueue, undefined );
	game.dispose();
});

test("a skill at the target brings the selection ring back from the move marker", () => {
	const { game, select, press } = targetedPresser();
	select( 9, 900 );
	assert.equal( game.take()?.selectionDecal?.kind, "target" );
	game.command( { kind: "move", destination: { ...local, x: local.x - 30, angle: 0 } }, 950, undefined, local );
	assert.equal( game.take()?.selectionDecal?.kind, "ground", "the click marks its point" );
	press( 9, 1000 );
	const decal = game.take()?.selectionDecal;
	assert.equal( decal?.kind, "target", "the press left the move marker up" );
	assert.equal( decal?.gid, 9 );
	game.dispose();
});

/*
================
pressAt

Presses an enemy-only targeted skill (Cold Wave Arrest's groups: animal,
monster, player; range 60, 5 s cooldown) at entity and returns what the
client shows right after: a cooldown, a prediction, and the frames sent.
================
*/
function pressAt( entity ) {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const game = createGameplay( f => sent.push( f ) );
	const row = skillRef( TARGETED, 5000 );
	game.bootstrap( {
		simulationProtocolVersion: 1,
		character: { skills: [ TARGETED ] },
		refSkillSnapshot: [ { ...row, ui: { ...row.ui, targetRequired: true, range: 60, targets: 14, actionMs: 800 } } ]
	} );
	game.seed( local );
	game.command( { kind: "skill", skillId: TARGETED, gid: entity.gid }, 1000, entity, local );
	const state = game.take();
	const shown = {
		cooldown: cooldowns.skillCooldown( state?.skillCooldowns ?? [], { id: TARGETED, cooldownGroup: 0 }, 1010 ),
		predicted: !!state?.castPrediction,
		presses: sent.filter( f => f.opcode === 0x72cd ).length
	};
	game.dispose();
	return shown;
}

test("an enemy skill at the caster or an NPC is sent with no prediction and no cooldown", () => {
	for ( const entity of [ local, { ...local, gid: 77, kind: "npc", name: "npc", x: local.x + 10 } ] ) {
		const shown = pressAt( entity );
		assert.equal( shown.presses, 1, "the press is still the server's to answer (6FCD50)" );
		assert.equal( shown.cooldown, null, `a ${entity.kind} target stood a cooldown in` );
		assert.equal( shown.predicted, false, `a ${entity.kind} target predicted the cast` );
	}
	const monster = pressAt( { ...local, gid: 9, kind: "monster", name: "mob", x: local.x + 10 } );
	assert.ok( monster.cooldown && monster.predicted, "a monster in range still predicts and stands in" );
});

test("an enemy skill pressed with nothing selected never animates, cools down or sends", () => {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const game = createGameplay( f => sent.push( f ) );
	const row = skillRef( TARGETED, 5000 );
	game.bootstrap( {
		simulationProtocolVersion: 1,
		character: { skills: [ TARGETED ] },
		refSkillSnapshot: [ { ...row, ui: { ...row.ui, targetRequired: true, range: 60, targets: 14, actionMs: 800 } } ]
	} );
	game.seed( local );
	assert.equal( game.command( { kind: "skill", skillId: TARGETED }, 1000, undefined, local ), null );
	const state = game.take();
	assert.deepEqual( state?.notices?.map( n => n.key ), [ "UIIT_SKILL_USE_FAIL_NONESELECTETARGET" ] );
	assert.equal(
		cooldowns.skillCooldown( state?.skillCooldowns ?? [], { id: TARGETED, cooldownGroup: 0 }, 1010 ),
		null
	);
	assert.ok( !state?.castPrediction, "a targetless press predicted a cast" );
	assert.equal( sent.filter( f => f.opcode === 0x72cd ).length, 0 );
	game.dispose();
});

// ============================================================================
// Authoritative entry cooldowns

test("entry cooldowns retain remaining time across loading, shared groups and exact expiry", () => {
	const owner = cooldowns.createSkillCooldowns();
	const first = { ...SKILL, cooldownMs: 180000, cooldownGroup: 7 };
	owner.restore(
		{
			protocolVersion: 3,
			skillCooldowns: [ { skill: first.id, remainingMs: 60000, durationMs: 180000 } ]
		},
		[ first ],
		10000
	);
	assert.deepEqual( cooldowns.skillCooldown( owner.state(), { id: first.id, cooldownGroup: 7 }, 15000 ), {
		remainingMs: 55000,
		fraction: 55000 / 180000
	} );
	assert.equal( cooldowns.skillCooldown( owner.state(), { id: 99, cooldownGroup: 7 }, 15000 )?.remainingMs, 55000 );
	assert.equal( cooldowns.skillCooldown( owner.state(), { id: 99, cooldownGroup: 0 }, 15000 ), null );
	owner.refused();
	assert.equal( owner.state().length, 1, "a rejected press cannot erase restored authority" );
	assert.equal( cooldowns.skillCooldown( owner.state(), { id: first.id, cooldownGroup: 7 }, 69999 )?.remainingMs, 1 );
	assert.equal( cooldowns.skillCooldown( owner.state(), { id: first.id, cooldownGroup: 7 }, 70000 ), null );
	owner.restore( { protocolVersion: 3, skillCooldowns: [] }, [ first ], 70000 );
	assert.equal( owner.state().length, 0, "a different entry cannot inherit this character's rows" );
});

test("malformed entry cooldowns never partially replace accepted rows", () => {
	const owner = cooldowns.createSkillCooldowns();
	owner.accepted( SKILL, 1000, 1000 );
	const before = owner.state();
	const valid = { skill: SKILL.id, remainingMs: 1000, durationMs: 2000 };
	for (
		const source of [
			null,
			{},
			[ null ],
			[ valid, valid ],
			[ valid, { ...valid, skill: 99 } ],
			[ { ...valid, remainingMs: -1 } ],
			[ { ...valid, remainingMs: 0 } ],
			[ { ...valid, remainingMs: 1.5 } ],
			[ { ...valid, durationMs: 0 } ],
			[ { ...valid, durationMs: 0x100000000 } ]
		]
	) {
		assert.throws(
			() => owner.restore( { protocolVersion: 3, skillCooldowns: source }, [ SKILL ], 2000 ),
			/Invalid entry skill cooldown/
		);
		assert.equal( owner.state(), before );
	}
});

test("a fresh gameplay owner refuses restored reuse without predicting a cast, then sends at expiry", () => {
	const frames = [];
	const game = createGameplay( frame => frames.push( frame ) );
	try {
		game.bootstrap(
			{
				protocolVersion: 3,
				simulationProtocolVersion: 1,
				character: { skills: [ SLOW ] },
				refSkillSnapshot: [ skillRef( SLOW, 180000 ) ],
				skillCooldowns: [ { skill: SLOW, remainingMs: 60000, durationMs: 180000 } ]
			},
			false,
			10000
		);
		game.seed( local );
		game.step( 15000, local );
		game.command( { kind: "skill", skillId: SLOW }, 15000, undefined, local );
		const state = game.take();
		assert.equal( frames.filter( frame => frame.opcode === 0x72cd ).length, 0 );
		assert.equal( state?.skillDenied?.skill, SLOW );
		assert.deepEqual( state?.casts, [] );
		assert.equal(
			cooldowns.skillCooldown( state?.skillCooldowns ?? [], { id: SLOW, cooldownGroup: 0 }, 15000 )?.remainingMs,
			55000
		);
		game.step( 70000, local );
		game.command( { kind: "skill", skillId: SLOW }, 70000, undefined, local );
		assert.equal( frames.filter( frame => frame.opcode === 0x72cd && frame.payload[1] === 4 ).length, 1 );
	} finally {
		game.dispose();
	}
});

test("older entries without a cooldown projection clear the previous owner's rows", () => {
	const owner = cooldowns.createSkillCooldowns();
	owner.accepted( SKILL, 1000, 1000 );
	assert.equal( owner.state().length, 1 );
	owner.restore( { protocolVersion: 3 }, [ SKILL ], 2000 );
	assert.deepEqual( owner.state(), [] );
});

// Port-only Mana Spring preserves provisional rows and never creates reuse.
test("Mana Spring shortens confirmed cooldowns and clamps at ready", () => {
	const c = cooldowns.createSkillCooldowns();
	c.accepted( SKILL, 1000, 1000 );
	c.pressed( { ...SKILL, id: 8 }, 1100, 1700, 1000 );
	c.recover( 500, 1500 );
	assert.equal( cooldowns.skillCooldown( c.state(), { id: 7, cooldownGroup: 0 }, 1500 )?.remainingMs, 1000 );
	assert.equal( c.state().find( r => r.skill === 8 )?.startedAtMs, 1100 );
	c.recover( 500, 1500 );
	c.recover( 500, 1500 );
	assert.equal( cooldowns.skillCooldown( c.state(), { id: 7, cooldownGroup: 0 }, 1500 ), null );
	assert.equal( c.state().length, 2 );
});

test("Mana Spring private frame validates before changing cooldowns", () => {
	const game = createGameplay( () => {} );
	try {
		game.bootstrap(
			{
				simulationProtocolVersion: 1,
				character: { skills: [ SLOW ] },
				refSkillSnapshot: [ skillRef( SLOW, 5000 ) ],
				skillCooldowns: [ { skill: SLOW, remainingMs: 5000, durationMs: 5000 } ]
			},
			false,
			1000
		);
		game.seed( local );
		assert.throws(
			() => game.receive( { opcode: 0x3fb8, payload: Uint8Array.of( 0xf4 ) }, 1000 ),
			/Invalid Mana Spring/
		);
		game.receive( { opcode: 0x3fb8, payload: Uint8Array.of( 0xf4, 1 ) }, 1000 );
		assert.equal(
			cooldowns.skillCooldown( game.take()?.skillCooldowns ?? [], { id: SLOW, cooldownGroup: 0 }, 1000 )
				?.remainingMs,
			4500
		);
	} finally {
		game.dispose();
	}
});
