/*
===========================================================================

pvp-duel-ready.test.mjs - a fighter's Ready button

It stands under the pill while a warmup's clock runs, beside Surrender
from the second round on, and counts who is ready once someone is.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { createPvpDuel, OP_PVP_DUEL_EVENT, pvpDuelCommandBody } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/pvp-duel/pvp-duel.ts"
);
const { pvpDuelOverlay, pvpDuelOverlayBottom } = await import(
	"../../src/engine/runtime/ui/hud/pvp-duel-overlay.ts"
);
const { createPvpDuelHud } = await import( "../../src/engine/runtime/ui/hud/pvp-duel-hud.ts" );
const { PVP_READY_ID, PVP_SURRENDER_ID } = await import( "../../src/engine/foundation/gameplay/pvp-duel.ts" );
const { createPortCopy } = await import( "../../src/engine/foundation/ui/port-copy.ts" );
const portCopy = createPortCopy();

const NOW = 1_000_000, WARMUP_MS = 30_000;
const COUNTDOWN = 1, FIGHT = 2, RESET = 3;
const ROW_ON = { experimental: { state: () => ({ saved: { pvpQueue: true } }) }, overlayBottom: pvpDuelOverlayBottom };

/*
================
state

A match state (event 3) without fighters or a meter.
================
*/
function state( phase, round, leftMs = WARMUP_MS ) {
	const p = new Uint8Array( 23 ), v = new DataView( p.buffer );
	p.set( [ 3, 1, phase, round ] );
	v.setUint32( 6, leftMs, true );
	return p;
}

/*
================
listening

A feed that heard the lobby and then these payloads.
================
*/
function listening( ...payloads ) {
	const duel = createPvpDuel();
	for ( const payload of [ new Uint8Array( [ 7, 0, 0, 0, 0, 0, 0 ] ), ...payloads ] ) {
		duel.receive( { opcode: OP_PVP_DUEL_EVENT, payload }, NOW );
	}
	const feed = duel.current();
	assert.ok( feed );
	return feed;
}

/*
================
buttons

The overlay's buttons for a feed, by id.
================
*/
function buttons( feed, now = NOW ) {
	const ops = pvpDuelOverlay(
		{ screenWidth: 1024, feed, now, resultUntil: 0 },
		key => portCopy( key ) ?? ""
	);
	const found = ops.filter( op => op.kind === "button" );
	return new Map( found.map( op => [ op.id, op ] ) );
}

test("the button stands only while a warmup's clock runs", () => {
	assert.ok( buttons( listening( state( COUNTDOWN, 1 ) ) ).has( PVP_READY_ID ) );
	assert.ok( !buttons( listening( state( COUNTDOWN, 1, 0 ) ) ).has( PVP_READY_ID ), "held for an arrival" );
	assert.ok( !buttons( listening( state( COUNTDOWN, 1 ) ), NOW + WARMUP_MS ).has( PVP_READY_ID ), "run out" );
	assert.ok( !buttons( listening( state( FIGHT, 1 ) ) ).has( PVP_READY_ID ) );
	assert.ok( !buttons( listening( state( RESET, 2 ) ) ).has( PVP_READY_ID ) );
	const watched = { ...listening( state( COUNTDOWN, 1 ) ), watching: 7 };
	assert.ok( !buttons( watched ).has( PVP_READY_ID ), "a spectator" );
});

test("it stands beside Surrender, above the target window", () => {
	const feed = listening( state( COUNTDOWN, 2 ) );
	const ready = buttons( feed ).get( PVP_READY_ID ), surrender = buttons( feed ).get( PVP_SURRENDER_ID );
	assert.ok( ready && surrender );
	assert.ok( ready.rect[0] + ready.rect[2] <= surrender.rect[0], "no overlap" );
	assert.equal( ready.rect[0] + surrender.rect[0] + surrender.rect[2], 1024, "centred" );
	assert.ok( ready.rect[1] + ready.rect[3] <= pvpDuelOverlayBottom( feed, NOW, 0 ) );
});

test("it counts who is ready and lights for one's own press", () => {
	const fresh = buttons( listening( state( COUNTDOWN, 1 ) ) ).get( PVP_READY_ID );
	assert.deepEqual( [ fresh?.label, fresh?.selected ], [ "Ready", false ] );
	const theirs = buttons( listening( state( COUNTDOWN, 1 ), new Uint8Array( [ 10, 0, 1, 2 ] ) ) ).get( PVP_READY_ID );
	assert.deepEqual( [ theirs?.label, theirs?.selected ], [ "Ready  1 / 2", false ] );
	const mine = buttons( listening( state( COUNTDOWN, 1 ), new Uint8Array( [ 10, 1, 1, 2 ] ) ) ).get( PVP_READY_ID );
	assert.deepEqual( [ mine?.label, mine?.selected ], [ "Ready  1 / 2", true ] );
});

test("the count outlives the shortened clock and ends with its warmup", () => {
	const all = new Uint8Array( [ 10, 1, 2, 2 ] );
	assert.equal( listening( state( COUNTDOWN, 1 ), all, state( COUNTDOWN, 1, 5_000 ) ).ready?.ready, 2 );
	assert.equal( listening( state( COUNTDOWN, 1 ), all, state( FIGHT, 1 ) ).ready, null );
	assert.equal( listening( state( COUNTDOWN, 1 ), all, state( COUNTDOWN, 2 ) ).ready, null );
});

test("a press asks the shard once per click", () => {
	assert.deepEqual( createPvpDuelHud( ROW_ON ).click( PVP_READY_ID, NOW ), { kind: "pvp-duel-ready" } );
	assert.deepEqual( [ ...pvpDuelCommandBody( { kind: "pvp-duel-ready" } ) ], [ 9 ] );
});

test("a malformed count is a protocol error", () => {
	assert.throws( () => listening( new Uint8Array( [ 10, 1 ] ) ), /ready count/ );
});
