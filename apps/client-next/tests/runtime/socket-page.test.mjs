/*
===========================================================================

socket-page.test.mjs - the Alchemy window's Socket page (#3911)

Port-only, behind the server's SRO_SOCKET_ALCHEMY: the request bytes, the
answers' effect on the bag, and the page from the tab to the sent command.

===========================================================================
*/
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";

const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);
const { SOCKET_ANSWER_TIMEOUT_MS } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/alchemy/sockets.ts"
);
const { decodeSocketAlchemyAnswer, socketAlchemyNotice } = await import(
	"../../src/engine/foundation/gameplay/socket-alchemy.ts"
);
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { publishedSocketStones } = await import( "../../src/engine/foundation/gameplay/socket-stones.ts" );

const WEAPON = 7101, STONE = 41000;
const WEAPON_FLAGS = 0x132c, STONE_FLAGS = 0x45ec;
const WEAPON_SLOT = 13, STONE_SLOT = 14;
const SOCKETS = 0x08000000;
const REQUEST = 0x716a, ANSWER = 0xb16a;
const STONES = [ { refObjId: STONE, name: "Gold Stone", skills: [ 1, 2 ] } ];

/*
================
weaponBody

Sockets are [index, stone, level], as the server's writeSockets appends them.
================
*/
/** @param {readonly (readonly [number, number, number])[]} sockets */
function weaponBody( sockets = [] ) {
	const tail = sockets.flatMap( ( [index, stone, level] ) => [
		index,
		stone & 0xff,
		stone >>> 8 & 0xff,
		stone >>> 16 & 0xff,
		stone >>> 24,
		level
	] );
	const body = new Uint8Array( 18 + (sockets.length ? 1 + tail.length : 0) ), view = new DataView( body.buffer );
	view.setUint32( 0, sockets.length ? WEAPON | SOCKETS : WEAPON, true );
	view.setUint32( 13, 60, true );
	if ( sockets.length ) body.set( [ sockets.length, ...tail ], 18 );
	return [ ...body ];
}

/*
================
bag

A weapon and two stones, with the Alchemy window open.
================
*/
/** @param {readonly (readonly [number, number, number])[]} sockets */
function bag( sockets = [], stones = STONES ) {
	/** @type {number[][]} */
	const sent = [];
	const inventory = createInventory( frame => sent.push( [ frame.opcode, ...frame.payload ] ), () => {}, () => {} );
	inventory.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refItemSnapshot: [ { refObjId: WEAPON, typeFlags: WEAPON_FLAGS }, { refObjId: STONE, typeFlags: STONE_FLAGS } ],
		equipItems: [
			{ slot: WEAPON_SLOT, refObjId: WEAPON, body: weaponBody( sockets ) },
			{ slot: STONE_SLOT, refObjId: STONE, body: [ STONE & 0xff, STONE >>> 8, 0, 0, 2, 0 ] }
		]
	} );
	inventory.setSocketStones( publishedSocketStones( stones ) );
	inventory.process( { kind: "alchemy-open" }, 0 );
	return { inventory, sent, socketState: () => inventory.state().socketAlchemy };
}

/** @typedef {import("../../src/engine/contracts/item-process.ts").ItemProcessCommand} Command */

/** @type {Command} */
const insert = { kind: "alchemy-socket", action: "insert", target: WEAPON_SLOT, index: 1, stone: STONE_SLOT };

test("each request has the server's bytes", () => {
	/** @type {readonly [Command, readonly number[]][]} */
	const requests = [
		[ insert, [ 2, 9, WEAPON_SLOT, STONE_SLOT, 1 ] ],
		[ { kind: "alchemy-socket", target: WEAPON_SLOT, index: 1, action: "make" }, [ 3, 8, WEAPON_SLOT, 1 ] ],
		[ { kind: "alchemy-socket", target: WEAPON_SLOT, index: 1, action: "remove" }, [ 4, 10, WEAPON_SLOT, 1 ] ]
	];
	for ( const [command, bytes] of requests ) {
		const { inventory, sent } = bag();
		inventory.process( command, 0 );
		assert.deepEqual( sent, [ [ REQUEST, ...bytes ] ] );
	}
});

test("a finished insertion changes the item and names the stone and its level", () => {
	const { inventory, socketState } = bag( [ [ 1, 0, 0 ] ] );
	inventory.process( insert, 100 );
	assert.equal( socketState()?.pending?.startedAtMs, 100 );
	assert.equal( inventory.state().inventoryPending, true );
	inventory.receive( ANSWER, Uint8Array.of( 1, 2, WEAPON_SLOT, ...weaponBody( [ [ 1, STONE, 2 ] ] ) ) );
	assert.equal( socketState()?.pending, null );
	assert.deepEqual( socketState()?.outcome, {
		sequence: 1,
		action: "insert",
		stone: { name: "Gold Stone", level: 2 }
	} );
	assert.equal( inventory.state().inventory.find( row => row.slot === WEAPON_SLOT )?.sockets?.[0]?.stone, STONE );
});

test("a removal names the stone that is gone", () => {
	const { inventory, socketState } = bag( [ [ 1, STONE, 1 ] ] );
	inventory.process( { kind: "alchemy-socket", action: "remove", target: WEAPON_SLOT, index: 1 }, 0 );
	inventory.receive( ANSWER, Uint8Array.of( 1, 4, WEAPON_SLOT, ...weaponBody( [ [ 1, 0, 0 ] ] ) ) );
	assert.deepEqual( socketState()?.outcome?.stone, { name: "Gold Stone", level: 1 } );
	assert.equal( inventory.state().inventory.find( row => row.slot === WEAPON_SLOT )?.sockets?.[0]?.stone, 0 );
});

test("only an insertion can be stopped, and it holds the bag until the server says so", () => {
	const { inventory, sent, socketState } = bag( [ [ 1, 0, 0 ] ] );
	inventory.process( insert, 0 );
	assert.throws( () => inventory.process( insert, 1 ) );
	inventory.process( { kind: "alchemy-cancel" }, 1 );
	assert.deepEqual( sent.at( -1 ), [ REQUEST, 1, 9 ] );
	assert.notEqual( socketState()?.pending, null );
	inventory.receive( ANSWER, Uint8Array.of( 1, 1, 9 ) );
	assert.equal( socketState()?.pending, null );
	inventory.process( { kind: "alchemy-socket", action: "make", target: WEAPON_SLOT, index: 0 }, 2 );
	const count = sent.length;
	inventory.process( { kind: "alchemy-cancel" }, 3 );
	assert.equal( sent.length, count );
});

test("an insertion the server dropped does not hold the bag for good", () => {
	const { inventory, socketState } = bag( [ [ 1, 0, 0 ] ] );
	inventory.process( insert, 0 );
	inventory.step( SOCKET_ANSWER_TIMEOUT_MS - 1 );
	assert.notEqual( socketState()?.pending, null );
	inventory.step( SOCKET_ANSWER_TIMEOUT_MS );
	assert.equal( socketState()?.pending, null );
	assert.equal( inventory.state().inventoryPending, false );
});

test("a refusal frees the bag and shows the later client's line", () => {
	const { inventory, socketState } = bag();
	inventory.process( insert, 0 );
	const refused = Uint8Array.of( 2, 2, 0x10, 0x6c );
	inventory.receive( ANSWER, refused );
	assert.equal( socketState()?.pending, null );
	assert.equal( socketState()?.outcome, undefined );
	assert.equal(
		socketAlchemyNotice( ANSWER, refused )?.key,
		"UIIT_STT_SOCKETERR_ITEM_LEVEL_LESS_THAN_THIS_SOCKET_STONE"
	);
	assert.equal( socketAlchemyNotice( ANSWER, Uint8Array.of( 2, 2, 1, 1 ) )?.key, "UIIT_STT_SOCKETERR_NOT_ABNORMAL" );
	assert.equal( socketAlchemyNotice( ANSWER, Uint8Array.of( 1, 1, 9 ) ), null );
	for ( const bad of [ [], [ 2, 2, 1 ], [ 1, 2, 13 ], [ 1, 7, 13, 1 ], [ 1, 1, 8 ], [ 3, 1, 9 ] ] ) {
		assert.throws( () => decodeSocketAlchemyAnswer( Uint8Array.from( bad ) ) );
	}
});

test("a shard without the setting has no page and sends nothing", () => {
	const { inventory, sent, socketState } = bag( [], undefined );
	inventory.setSocketStones( publishedSocketStones( undefined ) );
	assert.equal( socketState(), undefined );
	assert.throws( () => inventory.process( insert, 0 ) );
	assert.deepEqual( sent, [] );
});

test("the game session sends the page's request and prints a refusal once", () => {
	const sent = [], game = createGameplay( frame => sent.push( [ frame.opcode, ...frame.payload ] ) );
	game.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		socketStones: STONES,
		refItemSnapshot: [ { refObjId: WEAPON, typeFlags: WEAPON_FLAGS } ],
		equipItems: [ { slot: WEAPON_SLOT, refObjId: WEAPON, body: weaponBody() } ]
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
	game.command( { kind: "alchemy-socket", action: "make", target: WEAPON_SLOT, index: 0 }, 1, undefined );
	assert.deepEqual( sent.at( -1 ), [ REQUEST, 3, 8, WEAPON_SLOT, 0 ] );
	assert.equal( game.take()?.socketAlchemy?.pending?.action, "make" );
	game.receive( { opcode: ANSWER, payload: Uint8Array.of( 2, 3, 0x08, 0x6c ) }, 2 );
	const after = game.take();
	assert.equal( after?.socketAlchemy?.pending, null );
	assert.deepEqual( after?.notices?.map( notice => notice.key ), [ "UIIT_STT_SOCKETERR_NOT_EXIST_RECIPE" ] );
});

/*
================
page

The open Alchemy window over a session's bag. Send applies what the UI asked.
================
*/
/** @param {import("node:test").TestContext} t @param {{ sockets?: readonly (readonly [number, number, number])[]; enabled?: boolean; alchemyBox?: boolean; }} options */
function page( t, { sockets = [], alchemyBox = false, enabled = true } = {} ) {
	const session = bag( sockets );
	if ( !enabled ) session.inventory.setSocketStones( publishedSocketStones( undefined ) );
	const commands = [], f = uiFixture( command => commands.push( command ) );
	t.after( () => f.dispose() );
	let now = 1000, last = null;
	const step = () => {
		const { inventory, inventoryPending, alchemy, socketAlchemy } = session.inventory.state();
		Object.assign( f.state.gameplay, {
			inventory: inventory.map( row => ({ ...row, name: row.refObjId === STONE ? "Gold Stone" : "Sword" }) ),
			inventoryPending,
			alchemy,
			socketAlchemy,
			alchemyBox,
			inventorySlotCount: 45,
			equipmentSlotCount: 13
		} );
		for ( let i = 0; i < 20; i++ ) last = f.ui.step( f.state, now += 50 ) ?? last;
		return defined( last ).controls;
	};
	const press = id => {
		f.ui.event( { kind: "activate", id } );
		return step();
	};
	const give = slot => {
		f.ui.event( { kind: "double-activate", id: "slot:" + slot } );
		return step();
	};
	const asked = () => commands.filter( c => JSON.stringify( c ).includes( "alchemy-socket" ) );
	step();
	press( "open-window:Alchemy" );
	return { f, step, press, give, asked, session };
}

const has = ( controls, id ) => controls.some( c => c.id === id );

test("the tab is there only with the setting, beside either set of tabs, and inside the window", t => {
	assert.ok( !has( page( t, { enabled: false } ).step(), "alchemy-tab:socket" ) );
	for ( const alchemyBox of [ false, true ] ) {
		const controls = page( t, { alchemyBox } ).step();
		const tabs = controls.filter( c => /^alchemy-(tab|mode):/.test( c.id ) ).map( c => c.rect );
		assert.equal( tabs.length, alchemyBox ? 5 : 3 );
		const body = defined( controls.find( c => c.id === "window-body:Alchemy" ) ).rect;
		tabs.sort( ( a, b ) => a[0] - b[0] ).forEach( ( r, i ) => {
			const right = i + 1 < tabs.length ? tabs[i + 1][0] : body[0] + body[2];
			assert.ok( r[0] + r[2] <= right, `tab ${i} overlaps` );
		} );
	}
});

test("a stone goes into the chosen socket only after the question", t => {
	const ui = page( t, { sockets: [ [ 0, STONE, 1 ], [ 1, 0, 0 ] ] } );
	ui.press( "alchemy-tab:socket" );
	assert.ok( !has( ui.give( STONE_SLOT ), "alchemy-socket-yes" ), "a stone needs an item first" );
	let controls = ui.give( WEAPON_SLOT );
	assert.ok( has( controls, "alchemy-slot:" + WEAPON_SLOT ) );
	assert.equal( controls.find( c => c.id === "alchemy-socket:1" )?.selected, true );
	assert.ok( has( ui.give( STONE_SLOT ), "alchemy-socket-yes" ) );
	assert.ok( !has( ui.press( "alchemy-socket-no" ), "alchemy-socket-yes" ) );
	assert.deepEqual( ui.asked(), [] );
	ui.give( STONE_SLOT );
	ui.press( "alchemy-socket-yes" );
	assert.equal( ui.asked().length, 1 );
	assert.ok( JSON.stringify( ui.asked()[0] ).includes( '"stone":14' ) );

	ui.session.inventory.process( insert, 0 );
	controls = ui.step();
	assert.ok( has( controls, "alchemy-cancel" ), "the running insertion has a stop button" );
	assert.equal( controls.find( c => c.id === "alchemy-socket-make" )?.disabled, true );
	ui.session.inventory.receive(
		ANSWER,
		Uint8Array.of( 1, 2, WEAPON_SLOT, ...weaponBody( [ [ 0, STONE, 1 ], [ 1, STONE, 2 ] ] ) )
	);
	assert.equal( ui.step().find( c => c.id === "alchemy-socket:1" )?.label, "Gold Stone Lv.2" );
});

test("a full item asks nothing, and a removal is asked about first", t => {
	const ui = page( t, { sockets: [ [ 0, STONE, 1 ] ] } );
	ui.press( "alchemy-tab:socket" );
	ui.give( WEAPON_SLOT );
	assert.ok( !has( ui.give( STONE_SLOT ), "alchemy-socket-yes" ) );
	assert.ok( !has( ui.press( "alchemy-socket-remove" ), "alchemy-socket-yes" ), "the chosen place is not made" );
	ui.press( "alchemy-socket:0" );
	assert.ok( has( ui.press( "alchemy-socket-remove" ), "alchemy-socket-yes" ) );
	assert.deepEqual( ui.asked(), [] );
	ui.press( "alchemy-socket-yes" );
	assert.ok( JSON.stringify( ui.asked()[0] ).includes( "remove" ) );
	ui.press( "alchemy-socket:2" );
	ui.press( "alchemy-socket-make" );
	assert.ok( JSON.stringify( ui.asked()[1] ).includes( "make" ) );
});

test("the other tabs keep their own page", t => {
	const ui = page( t );
	ui.press( "alchemy-tab:socket" );
	ui.give( WEAPON_SLOT );
	const controls = ui.press( "alchemy-mode:reinforce" );
	assert.ok( !has( controls, "alchemy-socket-make" ) );
	assert.ok( has( controls, "alchemy-start" ) );
	assert.ok( !has( controls, "alchemy-slot:" + WEAPON_SLOT ) );
});

// A question must follow the items the player saw, even when no empty
// slot or redraw separates a change from the Yes click.
test("a stale socket question never acts on a replacement in the same slot", async () => {
	const { createSocketPage } = await import( "../../src/engine/runtime/ui/hud/socket-page.ts" );
	const { inventory } = bag( [ [ 0, STONE, 1 ], [ 1, 0, 0 ] ] );
	const rows = inventory.state().inventory;
	const target = defined( rows.find( item => item.slot === WEAPON_SLOT ) );
	const stone = defined( rows.find( item => item.slot === STONE_SLOT ) );
	const idle = { pending: null };
	const ui = createSocketPage();
	ui.choose( true );
	ui.give( target, rows, idle );
	ui.press( "alchemy-socket:0", rows, idle );
	ui.press( "alchemy-socket-remove", rows, idle );
	const swapped = { ...target, refObjId: WEAPON + 1 };
	assert.deepEqual( ui.press( "alchemy-socket-yes", [ swapped, stone ], idle ), {} );
	ui.press( "alchemy-socket-remove", rows, idle );
	const replaced = { ...target, sockets: [] };
	assert.deepEqual( ui.press( "alchemy-socket-yes", [ replaced, stone ], idle ), {} );
	ui.give( stone, rows, idle );
	const changed = { ...stone, socketRevision: -1 };
	assert.deepEqual( ui.press( "alchemy-socket-yes", [ target, changed ], idle ), {} );
	ui.give( stone, rows, idle );
	const command = ui.press( "alchemy-socket-yes", structuredClone( rows ), idle )?.command;
	assert.ok( command?.kind === "alchemy-socket" && command.action === "insert" );
	assert.equal( command.targetRevision, target.socketRevision );
	assert.equal( command.stoneRevision, stone.socketRevision );
	assert.ok( command.targetRevision && command.stoneRevision );
	assert.equal( inventory.process( { ...command, targetRevision: -1 }, 0 ), null );
	assert.equal( inventory.process( { ...command, stoneRevision: -1 }, 0 ), null );
	assert.equal( inventory.state().inventoryPending, false );
	assert.equal( inventory.process( command, 0 )?.opcode, REQUEST );
});
