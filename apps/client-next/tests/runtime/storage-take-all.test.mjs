/*
===========================================================================
storage-take-all.test.mjs - a refused slot must not block other moves.
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { createStorageTakeAllRun } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/storage-take-all-run.ts"
);
const FIRST_SLOT = 13;
const NEXT_SLOT = FIRST_SLOT + 1;
const FRAME = { items: [ { slot: FIRST_SLOT }, { slot: NEXT_SLOT } ], pending: false, error: null, locked: false };
const REFUSED = { ...FRAME, error: "Inventory rejected: 1" };

test("skip refused items once, wait for replies and reset between runs", () => {
	const run = createStorageTakeAllRun();
	run.start( "deposit", FRAME.items.length );
	assert.equal( run.step( FRAME ).move?.source, FIRST_SLOT );
	assert.equal( run.step( { ...REFUSED, pending: true } ).move, null );
	assert.equal( run.step( REFUSED ).move?.source, NEXT_SLOT );
	assert.equal( run.step( REFUSED ).ended, true );
	run.start( "withdraw", FRAME.items.length );
	assert.equal( run.step( REFUSED ).move?.source, FIRST_SLOT );
	assert.equal( run.step( { ...FRAME, locked: true } ).ended, true );
});

test("a full destination can still take a later matching stack", () => {
	const run = createStorageTakeAllRun();
	run.start( "withdraw", FRAME.items.length );
	assert.equal( run.step( FRAME ).move?.source, FIRST_SLOT );
	run.skipSource();
	assert.equal( run.step( FRAME ).move?.source, NEXT_SLOT );
	assert.equal( run.step( { ...FRAME, error: "Connection lost" } ).ended, true );
});
