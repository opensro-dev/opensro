/*
===========================================================================

pickup-intent.test.mjs - repeated input through the shipped command owner

Delay server replies while submitting shortcut-equivalent and direct pickup
commands. Only one request may race the grant; explicit replacement and the
authoritative release must leave the next action usable.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);

// A script or a fast key repeat presses the shortcut about 33 times a second.
const HELD_PRESS_MS = 30;
const HELD_PRESSES = 100;
// The server's per-session budget (ratelimit.go), and the loot a key must still take.
const SERVER_REQUESTS_PER_SECOND = 25;
const LOOT_PER_SECOND = 15;
const SERVER_BURST = 75;
// A minute of hunting with an attack at every third press, about 11 a second.
const FIGHT_MS = 60000;
const ATTACK_EVERY = 3;
const FIGHT_LOOT_PER_SECOND = 10;
// Forty requests a second, and how soon after them the key must work again.
const STEP_MS = 50;
const OVER_BUDGET_PER_STEP = 2;
const RECOVERY_MS = 1100;
// How soon a picked item leaves the ground for a player near the server.
const DESPAWN_MS = 15;
// Two clicks of a fast hand.
const CLICK_MS = 80;

/*
================
pickupFixture
================
*/
function pickupFixture() {
	/** @type {import('../../src/engine/contracts/world').EntityState} */
	const local = {
		gid: 1,
		refObjId: 1907,
		name: "actor",
		kind: "player",
		regionId: 0x62a8,
		x: 100,
		y: 20,
		z: 100,
		heading: 0
	};
	/** @type {import('../../src/engine/contracts/world').EntityState} */
	const item = { ...local, gid: 7, kind: "ground-item", name: "gold" };
	const sent = [];
	const game = createGameplay( frame => sent.push( frame ) );
	game.bootstrap( { simulationProtocolVersion: 1 } );
	game.seed( local );
	return { game, local, item, sent };
}

test("repeated pickup intent is coalesced before reply and during approach", () => {
	const { game, local, item, sent } = pickupFixture();
	const request = { kind: /** @type {const} */ ("pickup"), gid: item.gid };
	assert.ok( game.command( request, 0, item, local ) );
	for ( let i = 1; i < 5; i++ ) assert.equal( game.command( request, i, item, local ), null );
	assert.equal( sent.length, 1 );
	assert.deepEqual( [ ...sent[0].payload ], [ 1, 2, 1, 7, 0, 0, 0 ] );
	assert.equal( game.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 1 ) }, 5 ), true );
	assert.equal( game.command( request, 6, item, local ), null );
	assert.throws( () => game.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2 ) }, 7 ) );
	assert.equal( game.command( request, 8, item, local ), null, "malformed release cannot change intent" );
	assert.equal( game.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 0 ) }, 9 ), true );
	assert.equal( game.command( request, 10, item, local ), null, "a held key does not retry at the answer's pace" );
	assert.ok( game.command( request, 210, item, local ), "partial stack or refused pickup can retry" );
	assert.equal( sent.length, 2 );
	game.dispose();
});

/*
================
pickupsPerSecond

Holds the pickup key over a pile, another item each press; between runs after
every press that was sent.
================
*/
function pickupsPerSecond( between ) {
	const { game, local, item } = pickupFixture();
	let pickups = 0;
	for ( let press = 0; press < HELD_PRESSES; press++ ) {
		const now = press * HELD_PRESS_MS;
		const next = { ...item, gid: item.gid + press };
		if ( !game.command( { kind: "pickup", gid: next.gid }, now, next, local ) ) continue;
		pickups++;
		game.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 0 ) }, now );
		between( { game, local, gid: next.gid, now: now + DESPAWN_MS } );
	}
	game.dispose();
	return pickups / (HELD_PRESSES * HELD_PRESS_MS / 1000);
}

test("a held key in a pile of loot stays inside the server's request budget", () => {
	const between = {
		"nothing": () => {},
		"the picked item leaves": ( { game, gid } ) => game.entityLifecycle( { kind: "despawn", gid } ),
		"an attack": ( { game, local, now } ) => {
			const wolf = { ...local, gid: 5000, kind: "monster", name: "wolf" };
			game.command( { kind: "attack", gid: wolf.gid }, now, wolf, local );
		}
	};
	for ( const [name, act] of Object.entries( between ) ) {
		const rate = pickupsPerSecond( act );
		assert.ok( rate < SERVER_REQUESTS_PER_SECOND, `${name}: ${rate} pickups a second` );
		assert.ok( rate >= LOOT_PER_SECOND, `${name}: a pile is still taken fast, not ${rate} a second` );
	}
});

/*
================
fightOverLoot

Plays two keys of a hunting script for a while: the pickup key over a pile
and an attack on the next monster at every third press. The
server's own budget counts every request as it arrives.
================
*/
function fightOverLoot() {
	let budget = SERVER_BURST, now = 0, dropped = 0, pickups = 0, sent = 0;
	const { local, item } = pickupFixture();
	const game = createGameplay( frame => {
		const pickup = frame.opcode === 0x72cd && frame.payload[1] === 2;
		if ( budget < 1 ) dropped++;
		else budget--;
		sent++;
		if ( pickup ) pickups++;
	} );
	game.bootstrap( { simulationProtocolVersion: 1 } );
	game.seed( local );
	for ( let press = 0; now < FIGHT_MS; press++, now += HELD_PRESS_MS ) {
		budget = Math.min( SERVER_BURST, budget + HELD_PRESS_MS * SERVER_REQUESTS_PER_SECOND / 1000 );
		game.step( now, local, sent );
		const drop = { ...item, gid: 100 + press };
		if ( game.command( { kind: "pickup", gid: drop.gid }, now, drop, local ) ) {
			game.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 0 ) }, now );
		}
		if ( press % ATTACK_EVERY !== 0 ) continue;
		const wolf = { ...local, gid: 100000 + press, kind: /** @type {const} */ ("monster"), name: "wolf" };
		game.command( { kind: "attack", gid: wolf.gid }, now, wolf, local );
	}
	game.dispose();
	return { dropped, pickups: pickups / (FIGHT_MS / 1000) };
}

test("the pickup key leaves the budget the attacks beside it need", () => {
	const { dropped, pickups } = fightOverLoot();
	assert.equal( dropped, 0, "requests the server would have dropped" );
	assert.ok( pickups >= FIGHT_LOOT_PER_SECOND, `the loot is still taken, not ${pickups} a second` );
});

test("a minute over the budget does not silence the pickup key after it", () => {
	const { game, local, item } = pickupFixture();
	let now = 0, sent = 0;
	for ( ; now < FIGHT_MS; now += STEP_MS ) {
		sent += OVER_BUDGET_PER_STEP;
		game.step( now, local, sent );
	}
	const pickup = () => game.command( { kind: "pickup", gid: item.gid }, now, item, local );
	assert.equal( pickup(), null, "the reserve is spent" );
	for ( const quiet = now + RECOVERY_MS; now < quiet; now += STEP_MS ) game.step( now, local, sent );
	assert.ok( pickup(), "the server takes requests again" );
	game.dispose();
});

test("move, despawn, replacement and scene lifecycle retire pickup intent", () => {
	for ( const reason of [ "move", "despawn", "replacement", "travel", "bootstrap" ] ) {
		const { game, local, item, sent } = pickupFixture();
		const request = { kind: /** @type {const} */ ("pickup"), gid: item.gid };
		game.command( request, 0, item, local );
		if ( reason === "move" ) {
			game.command( { kind: "move", destination: { ...local, x: 120, angle: 0 } }, 1, undefined, local );
		}
		if ( reason === "despawn" ) game.entityLifecycle( { kind: "despawn", gid: item.gid } );
		if ( reason === "replacement" ) {
			game.command( { kind: "pickup", gid: 8 }, CLICK_MS, { ...item, gid: 8 }, local );
		}
		if ( reason === "travel" ) game.resetWorld();
		if ( reason === "bootstrap" ) game.bootstrap( {} );
		if ( reason === "travel" || reason === "bootstrap" ) game.seed( local );
		const count = sent.length;
		assert.ok( game.command( request, 2 * CLICK_MS, item, local ), reason );
		assert.equal( sent.length, count + 1, reason );
		game.dispose();
	}
});

test("a repeated attack is sent once per pause, and at once after a walk or on another target", () => {
	const { game, local, sent } = pickupFixture();
	const wolf = { ...local, gid: 8, kind: /** @type {const} */ ("monster"), name: "wolf" };
	const bear = { ...wolf, gid: 9, name: "bear" };
	const attacks = () => sent.filter( frame => frame.opcode === 0x72cd ).length;
	const attack = ( target, now ) => game.command( { kind: "attack", gid: target.gid }, now, target, local );
	for ( let now = 0; now < 1000; now += 20 ) attack( wolf, now );
	assert.equal( attacks(), 5, "fifty presses in one second" );
	attack( bear, 1000 );
	assert.equal( attacks(), 6, "another target" );
	game.command( { kind: "move", destination: { ...local, x: 130, angle: 0 } }, 1010, undefined, local );
	attack( bear, 1020 );
	assert.equal( attacks(), 7, "stop and go" );
	game.dispose();
});
