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
const { storageRow } = await import( "../../src/engine/foundation/gameplay/storage-transfer.ts" );
const FIRST_SLOT = 13;
const NEXT_SLOT = FIRST_SLOT + 1;
const ITEM = { refObjId: 100, typeFlags: 0, plus: 0, durability: 0, variance: "", magic: [], quantity: 1 };
const FRAME = {
	items: [ { ...ITEM, slot: FIRST_SLOT, quantity: 3 }, { ...ITEM, slot: NEXT_SLOT } ],
	pending: false,
	error: null,
	locked: false
};
const NPC = 300;
const PLAN = { npc: NPC, guild: true, rows: FRAME.items.map( storageRow ) };
const REFUSED = { ...FRAME, error: "Inventory rejected: 1" };

test("skip refused items once, wait for replies and reset between runs", () => {
	const run = createStorageTakeAllRun();
	run.start( "deposit", PLAN );
	assert.equal( run.step( FRAME ).move?.source, FIRST_SLOT );
	assert.equal( run.step( { ...REFUSED, pending: true } ).move, null );
	assert.equal( run.step( REFUSED ).move?.source, NEXT_SLOT );
	assert.equal( run.step( REFUSED ).ended, true );
	run.start( "withdraw", PLAN );
	assert.equal( run.step( REFUSED ).move?.source, FIRST_SLOT );
	assert.equal( run.step( { ...FRAME, locked: true } ).ended, true );
});

test("a full destination can still take a later matching stack", () => {
	const run = createStorageTakeAllRun();
	run.start( "withdraw", PLAN );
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
const DEPOSIT = { kind: "storage-take-all", direction: "deposit", plan: PLAN };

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
		inventory: [ { slot: 1 }, ...FRAME.items ],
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
	assert.match( text, /2 item stacks/ );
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
			gameAt( true, { storage: { ...gameAt( true ).storage, phase: "closed" } } )
		]
	) {
		const hud = hudAt();
		hud.click( STORAGE_DEPOSIT_ALL_ID, gameAt( true ) );
		assert.equal( hud.input( { kind: "key", code: "Enter" }, gone ), true );
		assert.equal( hud.prompt( gone ), null );
		assert.equal( hud.prompt( gameAt( true ) ), null, "it does not come back" );
		assert.deepEqual( hud.sent, [] );
	}
});

test("a guild withdraw and a personal deposit start at once", () => {
	const hud = hudAt();
	hud.click(
		STORAGE_WITHDRAW_ALL_ID,
		gameAt( true, { storage: { ...gameAt( true ).storage, items: FRAME.items } } )
	);
	hud.click( STORAGE_DEPOSIT_ALL_ID, gameAt( false ) );
	assert.deepEqual( hud.sent, [ { ...DEPOSIT, direction: "withdraw" }, {
		...DEPOSIT,
		plan: { ...PLAN, guild: false }
	} ] );
	hud.click( STORAGE_DEPOSIT_ALL_ID, gameAt( false, { storage: null } ) );
	assert.equal( hud.sent.length, 2, "nothing starts without an open warehouse" );
});

test("a full bag asks first and a changed plan expires", () => {
	const hud = hudAt(),
		game = gameAt( false, {
			inventorySlotCount: NEXT_SLOT + 1,
			storage: { ...gameAt( false ).storage, items: FRAME.items }
		} );
	hud.click( STORAGE_WITHDRAW_ALL_ID, game );
	assert.match( hud.prompt( game )?.lines.join( " " ) ?? "", /Free slots: 0/ );
	hud.input( { kind: "key", code: "Escape" }, game );
	assert.deepEqual( hud.sent, [] );
	hud.click( STORAGE_DEPOSIT_ALL_ID, gameAt( true ) );
	const changed = gameAt( true, { inventory: FRAME.items.map( row => ({ ...row, plus: 1 }) ) } );
	assert.equal( hud.input( { kind: "key", code: "Enter" }, changed ), true );
	assert.equal( hud.prompt( changed )?.single, "cancel" );
	assert.equal( hud.input( { kind: "key", code: "Enter" }, changed ), true );
	assert.equal( hud.prompt( changed ), null );
	assert.deepEqual( hud.sent, [] );
	hud.click( STORAGE_WITHDRAW_ALL_ID, { ...game, inventoryPending: true, storageTakingAll: "withdraw" } );
	assert.deepEqual( hud.sent, [ { kind: "storage-take-all", direction: "withdraw", plan: null } ] );
});

test("partial progress is allowed but pickups, replacements and unchanged replies never repeat", () => {
	const run = createStorageTakeAllRun();
	run.start( "deposit", PLAN );
	assert.equal( run.matches( NPC, false ), false );
	assert.equal( run.step( FRAME ).move?.source, FIRST_SLOT );
	const changed = {
		...FRAME,
		items: [ { ...FRAME.items[0], quantity: 1 }, { ...FRAME.items[1], plus: 2 }, { ...ITEM, slot: NEXT_SLOT + 1 } ]
	};
	assert.equal( run.step( changed ).move?.source, FIRST_SLOT );
	assert.deepEqual( run.step( changed ), { move: null, ended: true, skipped: 2 } );
	run.start( "withdraw", PLAN );
	assert.equal( run.step( FRAME ).move?.source, FIRST_SLOT );
	assert.equal( run.cancel(), true );
	assert.equal( run.step( FRAME ).move, null );
});
