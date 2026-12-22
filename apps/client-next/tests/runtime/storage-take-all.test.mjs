/*
===========================================================================
storage-take-all.test.mjs - a refused slot must not block other moves, and
a guild deposit asks before it hands the bag over.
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

const {
	createStorageTakeAllHud,
	STORAGE_DEPOSIT_ALL_ID,
	STORAGE_GUILD_DEPOSIT_NO_ID,
	STORAGE_GUILD_DEPOSIT_YES_ID,
	STORAGE_WITHDRAW_ALL_ID
} = await import( "../../src/engine/runtime/ui/hud/storage-take-all-hud.ts" );
const NPC = 300;
const DEPOSIT = { kind: "storage-take-all", direction: "deposit" };

/*
================
gameAt

An open warehouse with one worn item and two bag items.
================
*/
function gameAt( guild, over = {} ) {
	return /** @type {any} */ ({
		storageTakeAll: true,
		storage: { npc: NPC, guild, phase: "open", capacity: 30, gold: "0", items: [] },
		equipmentSlotCount: FIRST_SLOT,
		inventorySlotCount: 45,
		inventory: [ { slot: 1 }, { slot: FIRST_SLOT }, { slot: NEXT_SLOT } ],
		inventoryPending: false,
		social: { guild: { name: "Falcons" } },
		...over
	});
}

/*
================
hudAt
================
*/
function hudAt() {
	const hud = createStorageTakeAllHud(), sent = /** @type {unknown[]} */ ([]);
	const send = /** @param {unknown} command */ command => sent.push( command );
	return {
		sent,
		click: ( id, game ) => hud.click( id, game, send ),
		input: ( event, game ) => hud.modalInput( event, false, game, send ),
		prompt: game => hud.modalPrompt( game )
	};
}

test("a guild deposit asks with the guild and the count, and only Yes sends it", () => {
	const game = gameAt( true ), hud = hudAt();
	assert.equal( hud.click( STORAGE_DEPOSIT_ALL_ID, game ), true );
	assert.deepEqual( hud.sent, [] );
	const text = hud.prompt( game )?.lines.join( " " ) ?? "";
	assert.match( text, /2 items/ );
	assert.match( text, /Falcons/ );
	assert.equal( hud.input( { kind: "activate", id: STORAGE_DEPOSIT_ALL_ID }, game ), true, "the window is blocked" );
	assert.equal( hud.input( { kind: "move" }, game ), false, "the pointer still moves" );
	assert.deepEqual( hud.sent, [] );
	hud.input( { kind: "activate", id: STORAGE_GUILD_DEPOSIT_NO_ID }, game );
	assert.equal( hud.prompt( game ), null );
	assert.deepEqual( hud.sent, [] );
	hud.click( STORAGE_DEPOSIT_ALL_ID, game );
	hud.input( { kind: "activate", id: STORAGE_GUILD_DEPOSIT_YES_ID }, game );
	assert.deepEqual( hud.sent, [ DEPOSIT ] );
	assert.equal( hud.prompt( game ), null );
});

test("the question lapses with its warehouse, and never crosses to another", () => {
	for (
		const gone of [
			gameAt( true, { storage: null } ),
			gameAt( false ),
			gameAt( true, { storage: { ...gameAt( true ).storage, npc: NPC + 1 } } ),
			gameAt( true, { inventory: [ { slot: 1 } ] } )
		]
	) {
		const hud = hudAt();
		hud.click( STORAGE_DEPOSIT_ALL_ID, gameAt( true ) );
		assert.equal( hud.input( { kind: "key", code: "Enter" }, gone ), false );
		assert.equal( hud.prompt( gameAt( true ) ), null, "it does not come back" );
		assert.deepEqual( hud.sent, [] );
	}
});

test("a guild withdraw and a personal deposit start at once", () => {
	const hud = hudAt();
	hud.click( STORAGE_WITHDRAW_ALL_ID, gameAt( true ) );
	hud.click( STORAGE_DEPOSIT_ALL_ID, gameAt( false ) );
	assert.deepEqual( hud.sent, [ { ...DEPOSIT, direction: "withdraw" }, DEPOSIT ] );
	hud.click( STORAGE_DEPOSIT_ALL_ID, gameAt( false, { storage: null } ) );
	assert.equal( hud.sent.length, 2, "nothing starts without an open warehouse" );
});
