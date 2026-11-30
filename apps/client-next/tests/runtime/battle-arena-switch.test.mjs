/*
===========================================================================

battle-arena-switch.test.mjs - the server's SRO_BATTLE_ARENA alone turns the arena on

Port-only, not native (#3910). The client has no option of its own for
the Battle Arena: the world-entry blob's "battleArena" switch reaches the
gameplay snapshot, turns the arena lane (its feed) on, and clears on a
native reentry.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createGameplay } = await import(
	sourceFileUrl( "src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts" ).href
);

const POSE = {
	gid: 7,
	refObjId: 1907,
	kind: "player",
	name: "Tester",
	regionId: 0x6b4f,
	x: 60,
	y: 10,
	z: 100,
	heading: 0
};

/*
================
snapshotAfter

The gameplay snapshot after a world entry with the given blob.
================
*/
function snapshotAfter( game, blob ) {
	game.bootstrap( { simulationProtocolVersion: 1, ...blob } );
	game.seed( POSE );
	return game.take();
}

test("the server's Battle Arena switch turns the arena on, and a native reentry turns it off", () => {
	const game = createGameplay( () => {} );
	const on = snapshotAfter( game, { battleArena: true } );
	assert.equal( on?.battleArenaOn, true );
	assert.notEqual( on?.battleArena ?? null, null );
	const off = snapshotAfter( game, {} );
	assert.equal( off?.battleArenaOn, undefined );
	assert.equal( off?.battleArena ?? null, null );
	// Only a real true turns it on.
	assert.equal( snapshotAfter( game, { battleArena: "true" } )?.battleArenaOn, undefined );
	game.dispose();
});
