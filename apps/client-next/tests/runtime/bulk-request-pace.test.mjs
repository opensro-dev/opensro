/*
===========================================================================

bulk-request-pace.test.mjs - bulk actions stay under the server's budget

The server admits 25 requests a second over a burst of 75 and drops the rest
unanswered (ratelimit.go). A pet bag sale that sent as fast as it was answered
passed that after some hundred items and never ended.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { BULK_REQUEST_GAP_MS, createBulkRequestPace } = await import(
	"../../src/engine/foundation/gameplay/bulk-request-pace.ts"
);
const { sellAllStep } = await import( "../../src/engine/foundation/gameplay/cos-trade-info.ts" );

// The server's budget (ratelimit.go) and the share a player's own clicks need.
const BUDGET_PER_SECOND = 25, PLAYER_PER_SECOND = 8;

test("the pace leaves the player's own requests room in the server's budget", () => {
	assert.ok( 1000 / BULK_REQUEST_GAP_MS + PLAYER_PER_SECOND <= BUDGET_PER_SECOND );
});

test("a bulk request waits out the gap after the one before", () => {
	const pace = createBulkRequestPace();
	assert.equal( pace.due( 1000 ), true, "the first goes at once" );
	pace.sent( 1000 );
	assert.equal( pace.due( 1000 + BULK_REQUEST_GAP_MS - 1 ), false );
	assert.equal( pace.due( 1000 + BULK_REQUEST_GAP_MS ), true );
	assert.equal( pace.due( 5 ), true, "a clock that starts again waits for nothing" );
});

test("the transport's sell-all keeps the same pace", () => {
	const next = { slot: 3, quantity: 1, price: 10, maxStack: 1 };
	const run = { slot: 0, quantity: 10, sentAt: 1000 };
	assert.equal( sellAllStep( run, [ next ], false, 1000 + BULK_REQUEST_GAP_MS - 1 ).kind, "wait" );
	assert.deepEqual( sellAllStep( run, [ next ], false, 1000 + BULK_REQUEST_GAP_MS ), { kind: "send", row: next } );
});
