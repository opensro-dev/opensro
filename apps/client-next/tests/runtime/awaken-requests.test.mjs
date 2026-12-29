/*
===========================================================================

awaken-requests.test.mjs - Awaken Stone upgrades in the worker (#4574)

Port-only, behind the server's SRO_AWAKEN_STONES: the request bytes, the
answers' item changes and lines, and what may be staged.

===========================================================================
*/
import {
	ANSWER,
	answer,
	bag,
	NEXT_SWORD,
	REQUEST,
	STONE,
	STONE_SLOT,
	SWORD,
	SWORD_SLOT,
	swordBody,
	upgrade
} from "../helpers/awaken-bag.mjs";
import { defined } from "../helpers/defined.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { AWAKEN_ANSWER_TIMEOUT_MS } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/alchemy/awaken.ts"
);
const { awakenNotice, decodeAwakenAnswer } = await import( "../../src/engine/foundation/gameplay/awaken-stones.ts" );
const { EMPTY_AWAKEN_STAGING, heldAwakenStaging, stageAwakenItem, stagedAwakenRequest } = await import(
	"../../src/engine/foundation/ui/awaken-staging.ts"
);
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);

const REFUSED = Uint8Array.of( 2, 0x14, 3, 0x9c ), STOPPED = Uint8Array.of( 1, 0x14, 2 );
const START_BYTES = [ REQUEST, 1, 0x14, 2, SWORD_SLOT, STONE_SLOT ];

const rowAt = ( session, slot ) => session.inventory.state().inventory.find( row => row.slot === slot );

test("a success puts the new item in the old one's slot and spends one stone", () => {
	const session = bag();
	session.inventory.process( upgrade, 100 );
	assert.deepEqual( session.sent, [ START_BYTES ] );
	assert.deepEqual( session.state(), { pending: { target: SWORD_SLOT, stone: STONE_SLOT, startedAtMs: 100 } } );
	assert.equal( session.inventory.state().inventoryPending, true );
	session.inventory.receive( ANSWER, answer( 1, swordBody( NEXT_SWORD ) ) );
	assert.equal( rowAt( session, SWORD_SLOT )?.refObjId, NEXT_SWORD );
	assert.equal( rowAt( session, SWORD_SLOT )?.plus, 0 );
	assert.equal( rowAt( session, STONE_SLOT )?.quantity, 1 );
	assert.deepEqual( session.state(), { pending: null } );
	assert.deepEqual( session.played, [ "SND_ELIXIR_SUCCESS" ] );
});

test("a failure leaves the item as it was and takes the last stone away", () => {
	const session = bag();
	session.inventory.process( upgrade, 0 );
	session.inventory.receive( ANSWER, answer( 0, null ) );
	assert.equal( rowAt( session, SWORD_SLOT )?.refObjId, SWORD );
	assert.equal( rowAt( session, SWORD_SLOT )?.plus, 5 );
	assert.equal( rowAt( session, STONE_SLOT ), undefined );
	assert.deepEqual( session.played, [ "SND_ELIXIR_FAILURE" ] );
});

test("a refusal, a stop and a lost answer each free the bag unchanged", () => {
	for ( const reply of [ REFUSED, STOPPED, null ] ) {
		const session = bag();
		session.inventory.process( upgrade, 0 );
		assert.throws( () => session.inventory.process( upgrade, 1 ), "one upgrade at a time" );
		assert.equal( session.inventory.step( AWAKEN_ANSWER_TIMEOUT_MS - 1 ), false );
		if ( reply ) session.inventory.receive( ANSWER, reply );
		else assert.equal( session.inventory.step( AWAKEN_ANSWER_TIMEOUT_MS ), true );
		assert.deepEqual( session.state(), { pending: null } );
		assert.equal( rowAt( session, SWORD_SLOT )?.refObjId, SWORD );
		assert.equal( rowAt( session, STONE_SLOT )?.quantity, 2 );
	}
});

test("a stop is asked for only while an upgrade runs, and waits for its answer", () => {
	const session = bag();
	session.inventory.process( { kind: "alchemy-cancel" }, 0 );
	assert.deepEqual( session.sent, [] );
	session.inventory.process( upgrade, 0 );
	session.inventory.process( { kind: "alchemy-cancel" }, 1 );
	assert.deepEqual( session.sent.at( -1 ), [ REQUEST, 2, 0x14 ] );
	assert.ok( session.state()?.pending );
});

test("a shard without the setting has no page and sends nothing", () => {
	const session = bag( false );
	assert.equal( session.state(), undefined );
	assert.throws( () => session.inventory.process( upgrade, 0 ) );
	assert.deepEqual( session.sent, [] );
});

test("a click on an item the bag has replaced since is dropped", () => {
	const session = bag(), shown = defined( rowAt( session, SWORD_SLOT ) );
	session.inventory.process( upgrade, 0 );
	session.inventory.receive( ANSWER, answer( 1, swordBody( SWORD, 1 ) ) );
	const stale = { ...upgrade, targetRevision: shown.socketRevision };
	assert.equal( session.inventory.process( stale, 1 ), null );
	assert.equal( session.sent.length, 1 );
});

test("malformed answers are refused, and each answer has its line", () => {
	const cut = answer( 1, null ).slice( 0, -1 );
	const bodyless = answer( 1, null );
	bodyless[7] = 1;
	for (
		const bad of [ [], [ 1, 0x17, 2 ], [ 1, 0x14, 3 ], [ 2, 0x14, 3 ], cut, bodyless, [ ...answer( 1, null ), 0 ] ]
	) {
		assert.throws( () => decodeAwakenAnswer( Uint8Array.from( bad ) ) );
	}
	const line = payload => awakenNotice( ANSWER, payload )?.key;
	assert.equal( line( REFUSED ), "UIIT_MSG_UPGRADE_CONDITION_TYPE_ERROR" );
	assert.equal( line( STOPPED ), "UIIT_MSG_UPGRADE_CANCEL" );
	assert.equal( line( answer( 1, swordBody() ) ), "UIIT_MSG_UPGRADE_SUCCESS" );
	assert.equal( line( answer( 1, null ) ), "UIIT_MSG_UPGRADE_FAIL_BREAKDOWN" );
	assert.equal( awakenNotice( REQUEST, REFUSED ), null );
});

test("the page takes equipment first, then a stone, and lets go of what left", () => {
	const rows = bag().inventory.state().inventory;
	const sword = defined( rows.find( row => row.slot === SWORD_SLOT ) );
	const stone = defined( rows.find( row => row.slot === STONE_SLOT ) );
	const refusal = "UIIT_MSG_UPGRADE_CONDITION_TYPE_ERROR";
	assert.equal( stageAwakenItem( EMPTY_AWAKEN_STAGING, stone ).refusal, refusal );
	assert.equal( stageAwakenItem( EMPTY_AWAKEN_STAGING, { ...sword, slot: 6 } ).refusal, refusal );
	const ofClass = itemClass => ({ ...sword, tooltip: { fields: { itemClass } } });
	assert.equal( stageAwakenItem( EMPTY_AWAKEN_STAGING, ofClass( 30 ) ).refusal, refusal );
	assert.equal( stageAwakenItem( EMPTY_AWAKEN_STAGING, ofClass( 31 ) ).refusal, undefined );

	const first = stageAwakenItem( EMPTY_AWAKEN_STAGING, sword ).staging;
	assert.equal( stagedAwakenRequest( first ), null );
	assert.equal( stageAwakenItem( first, { ...stone, typeFlags: 0x45ec } ).refusal, refusal );
	const both = stageAwakenItem( first, stone ).staging;
	assert.deepEqual( stagedAwakenRequest( both ), {
		target: SWORD_SLOT,
		stone: STONE_SLOT,
		targetRevision: sword.socketRevision,
		stoneRevision: stone.socketRevision
	} );
	assert.deepEqual( stageAwakenItem( both, stone ).staging, first );
	assert.deepEqual( stageAwakenItem( both, sword ).staging, EMPTY_AWAKEN_STAGING );

	const fewer = { ...stone, quantity: 1 };
	assert.equal( heldAwakenStaging( both, [ sword, fewer ] ).stone, fewer );
	assert.deepEqual( heldAwakenStaging( both, [ sword ] ), first );
	assert.deepEqual( heldAwakenStaging( both, [ { ...sword, refObjId: NEXT_SWORD }, stone ] ), EMPTY_AWAKEN_STAGING );
	const twin = { ...sword, plus: 12, socketRevision: defined( sword.socketRevision ) + 100 };
	assert.deepEqual( heldAwakenStaging( both, [ twin, stone ] ), EMPTY_AWAKEN_STAGING );
	assert.equal( heldAwakenStaging( both, [ { ...sword }, stone ] ).stone, stone, "a fresh copy of the row stays" );
});

test("the game session reads the shard's switch and prints the result once", () => {
	/** @type {number[][]} */
	const sent = [];
	const game = createGameplay( frame => sent.push( [ frame.opcode, ...frame.payload ] ) );
	game.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		awakenStones: true,
		refItemSnapshot: [ { refObjId: SWORD, typeFlags: 0x132c }, { refObjId: STONE, typeFlags: 0x75ec } ],
		equipItems: [
			{ slot: SWORD_SLOT, refObjId: SWORD, body: swordBody() },
			{ slot: STONE_SLOT, refObjId: STONE, body: [ STONE & 0xff, STONE >>> 8, 0, 0, 2, 0 ] }
		]
	} );
	game.seed( {
		gid: 1,
		refObjId: 1907,
		kind: "local-player",
		name: "One",
		regionId: 1,
		x: 0,
		y: 0,
		z: 0,
		heading: 0
	} );
	game.command( { kind: "alchemy-open" }, 0, undefined );
	game.command( upgrade, 1, undefined );
	assert.deepEqual( sent.at( -1 ), START_BYTES );
	game.receive( { opcode: ANSWER, payload: answer( 1, null ) }, 2 );
	const after = game.take();
	assert.deepEqual( after?.awakenStones, { pending: null } );
	assert.deepEqual( after?.notices?.map( notice => notice.key ), [ "UIIT_MSG_UPGRADE_FAIL_BREAKDOWN" ] );
});
