/*
===========================================================================

pvp-duel-surrender.test.mjs - a fighter's Surrender button

It stands under the pill from the first fight on, takes two presses, and
never shows for a spectator, in the first warmup or after the verdict.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { pvpDuelCommandBody } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/pvp-duel/pvp-duel.ts"
);
const { pvpDuelOverlay, pvpDuelOverlayBottom } = await import(
	"../../src/engine/runtime/ui/hud/pvp-duel-overlay.ts"
);
const { createPvpDuelHud } = await import( "../../src/engine/runtime/ui/hud/pvp-duel-hud.ts" );
const { PVP_SURRENDER_CONFIRM_MS, PVP_SURRENDER_ID } = await import(
	"../../src/engine/foundation/gameplay/pvp-duel.ts"
);
const { createPortCopy } = await import( "../../src/engine/foundation/ui/port-copy.ts" );
const portCopy = createPortCopy();

const NOW = 1_000_000;
const ROW_ON = { experimental: { state: () => ({ saved: { pvpQueue: true } }) }, overlayBottom: pvpDuelOverlayBottom };
const UNRATED = { rating: 0, wins: 0, losses: 0, rank: 0 };

/** @returns {import("../../src/engine/contracts/pvp-duel.ts").PvpDuelFeed} */
function feed( match = {}, extra = {} ) {
	return {
		available: true,
		standings: [ UNRATED, UNRATED ],
		queue: null,
		match: {
			mode: 1,
			phase: "fight",
			phaseEndsAtMs: NOW + 60_000,
			round: 1,
			ours: 0,
			theirs: 0,
			region: 1,
			x: 0,
			z: 0,
			radius: 500,
			fighters: [],
			...match
		},
		leashForfeitAtMs: null,
		result: null,
		resultRevision: 0,
		board: null,
		lobby: null,
		revision: 1,
		...extra
	};
}

/*
================
surrender

The drawn button and its label, or null.
================
*/
function surrender( duel, surrenderUntil = 0 ) {
	const ops = pvpDuelOverlay(
		{ screenWidth: 1024, feed: duel, now: NOW, resultUntil: 0, surrenderUntil },
		key => portCopy( key ) ?? ""
	);
	for ( const op of ops ) if ( op.kind === "button" && op.id === PVP_SURRENDER_ID ) return op;
	return null;
}

test("the button stands from the first fight to the verdict, for a fighter only", () => {
	assert.equal( surrender( feed( { phase: "countdown" } ) ), null, "the first warmup" );
	assert.ok( surrender( feed() ) );
	assert.ok( surrender( feed( { phase: "reset", round: 2 } ) ) );
	assert.ok( surrender( feed( { phase: "countdown", round: 2 } ) ), "a later warmup" );
	assert.equal( surrender( feed( { phase: "over", round: 3 } ) ), null );
	assert.equal( surrender( feed( {}, { watching: 7 } ) ), null, "a spectator" );
	assert.equal( surrender( feed( {}, { match: null } ) ), null );
});

test("the button stands between the meter and the target window", () => {
	const meter = /** @type {const} */ ({ damage: [ 0, 0 ], hp: [ 100, 100 ] });
	for ( const match of [ {}, { meter } ] ) {
		const button = surrender( feed( match ) );
		assert.ok( button && button.rect[1] + button.rect[3] <= pvpDuelOverlayBottom( feed( match ), NOW, 0 ) );
	}
});

test("the first press arms it, a second one in time sends it", () => {
	const hud = createPvpDuelHud( ROW_ON );
	assert.equal( hud.click( PVP_SURRENDER_ID, NOW ), null );
	const { surrenderUntil } = hud.state();
	assert.equal( surrender( feed() )?.label, "Surrender" );
	assert.equal( surrender( feed(), surrenderUntil )?.label, "Press again to give up" );
	assert.equal( hud.click( PVP_SURRENDER_ID, NOW + PVP_SURRENDER_CONFIRM_MS ), null, "too late arms it again" );
	const sent = hud.click( PVP_SURRENDER_ID, NOW + PVP_SURRENDER_CONFIRM_MS + 1 );
	assert.deepEqual( sent, { kind: "pvp-duel-surrender" } );
	assert.equal( hud.state().surrenderUntil, 0, "one surrender per two presses" );
});

test("a verdict disarms it, so the next match starts with the first press", () => {
	const hud = createPvpDuelHud( ROW_ON );
	hud.click( PVP_SURRENDER_ID, NOW );
	hud.noteFeed( feed( {}, { result: { outcome: "loss", delta: -9, rating: 991 }, resultRevision: 1 } ), NOW + 1 );
	assert.equal( hud.click( PVP_SURRENDER_ID, NOW + 2 ), null );
});

test("the request carries the server's command", () => {
	assert.deepEqual( [ ...pvpDuelCommandBody( { kind: "pvp-duel-surrender" } ) ], [ 8 ] );
});
