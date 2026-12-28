/*
===========================================================================
arena-chest-hud.test.mjs - the reward chest window's page, hiding and discard question.
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { ARENA_PAGE_ITEMS, createArenaChestHud } = await import( "../../src/engine/runtime/ui/hud/arena-chest-hud.ts" );

const BAG_START = 13;
/** @returns {any} */
const chest = ( overrides = {} ) => ({
	id: "run-1",
	stage: 2,
	kills: 50,
	phase: "claimable",
	remainingMs: 0,
	decisionEndsAt: 0,
	gold: "0",
	items: Array.from( { length: ARENA_PAGE_ITEMS * 2 + 1 }, ( _, slot ) => ({ slot }) ),
	...overrides
});
/** @returns {{ hud: any, sent: any[], send: (command: any) => void }} */
function open() {
	/** @type {any[]} */
	const sent = [];
	return { hud: createArenaChestHud(), sent, send: command => sent.push( command ) };
}

test("the page stops at both ends and starts over with a new chest or stage", () => {
	const { hud, send } = open(), full = chest();
	assert.equal( hud.page( full ), 0 );
	for (
		const [id, page] of /** @type {const} */ ([
			[ "arena-prev", 0 ],
			[ "arena-next", 1 ],
			[ "arena-next", 2 ],
			[ "arena-next", 2 ],
			[ "arena-prev", 1 ]
		])
	) {
		assert.equal( hud.activate( id, full, send ), true );
		assert.equal( hud.page( full ), page, id );
	}
	assert.equal( hud.page( chest( { items: full.items.slice( 0, 3 ) } ) ), 0, "a chest that shrank" );
	hud.activate( "arena-next", full, send );
	assert.equal( hud.page( chest( { stage: 3 } ) ), 0, "a new stage" );
	assert.equal( hud.page( chest( { items: [] } ) ), 0, "an empty chest still has a page" );
});

test("throwing the rest away asks first, and any other step drops the question", () => {
	const { hud, sent, send } = open(), full = chest();
	hud.activate( "arena-discard", full, send );
	assert.equal( hud.discarding( full ), true );
	assert.deepEqual( sent, [] );
	hud.activate( "arena-discard", full, send );
	assert.equal( hud.discarding( full ), false );
	assert.deepEqual( sent, [ { kind: "arena-decision", operation: 5, id: "run-1" } ] );

	const steps = [
		() => hud.activate( "arena-close", full, send ),
		() => hud.activate( "arena-claim", full, send ),
		() => hud.drop( "arena-chest-item:4", "", { arenaChest: full }, send ),
		() => hud.reconcile( chest( { phase: "recoverable" } ) )
	];
	for ( const step of steps ) {
		hud.activate( "arena-discard", full, send );
		assert.equal( hud.discarding( full ), true );
		step();
		assert.equal( hud.discarding( full ), false );
	}
	const waiting = chest( { phase: "checkpoint" } );
	hud.activate( "arena-discard", waiting, send );
	assert.equal( hud.discarding( waiting ), false, "a checkpoint has nothing to throw away yet" );
});

test("going on hides the chest until another one arrives or the server refuses", () => {
	const { hud, sent, send } = open(), waiting = chest( { phase: "checkpoint" } );
	assert.equal( hud.visible( waiting ), true );
	hud.activate( "arena-continue", waiting, send );
	assert.deepEqual( sent, [ { kind: "arena-decision", operation: 2, id: "run-1" } ] );
	hud.reconcile( waiting );
	assert.equal( hud.visible( waiting ), false );
	assert.equal( hud.visible( chest( { id: "run-2" } ) ), true );
	hud.reconcile( chest( { error: "Not yet." } ) );
	assert.equal( hud.visible( waiting ), true );
	for ( const phase of [ "closed", "countdown" ] ) assert.equal( hud.visible( chest( { phase } ) ), false, phase );
});

test("a reward is taken only onto a bag slot of a chest that can be claimed", () => {
	const { hud, sent, send } = open(), full = chest();
	const game = { arenaChest: full, equipmentSlotCount: BAG_START, inventoryPending: false };
	hud.drop( "arena-chest-item:4", "slot:20", game, send );
	assert.deepEqual( sent.splice( 0 ), [
		{ kind: "arena-decision", operation: 4, id: "run-1", source: 4, destination: 20 }
	] );
	hud.drop( "arena-chest-item:4", "slot:12", game, send );
	hud.drop( "arena-chest-item:4", "storage:20", game, send );
	hud.drop( "arena-chest-item:4", "", game, send );
	hud.drop( "arena-chest-item:999", "slot:20", game, send );
	hud.drop( "arena-chest-item:4", "slot:invalid", game, send );
	hud.drop( "arena-chest-item:4", "slot:20.5", game, send );
	hud.drop( "arena-chest-item:4", "slot:20", { ...game, inventoryPending: true }, send );
	hud.drop( "arena-chest-item:4", "slot:20", { ...game, arenaChest: chest( { phase: "checkpoint" } ) }, send );
	hud.drop( "arena-chest-item:4", "slot:20", undefined, send );
	assert.deepEqual( sent, [] );
});

test("another window's button is left alone", () => {
	const { hud, sent, send } = open();
	assert.equal( hud.activate( "arena-inventory", chest(), send ), false );
	assert.equal( hud.activate( "arena-claim", undefined, send ), false );
	assert.equal( hud.activate( "arena-close", undefined, send ), true );
	assert.deepEqual( sent, [ { kind: "arena-dismiss" } ] );
});
