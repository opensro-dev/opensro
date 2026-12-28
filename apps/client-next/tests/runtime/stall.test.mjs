/*
===========================================================================

stall.test.mjs - the street stall and stall network, wire to prompt

The naming prompt and its create-then-greeting request (695420 case 9,
5A2890), a visitor's window (751720) and purchase (5A3870), the owner's
sale (755960), the network's rows and purchase (766FC0, 5AE020), the
prompt answers, the result sort, the category tree and a stall's visit
reach (698740).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";

const stall = await import( "../../src/engine/foundation/gameplay/stall.ts" );
const hud = await import( "../../src/engine/runtime/ui/hud/stall-hud.ts" );
const { stallNetworkOrder } = await import( "../../src/engine/foundation/ui/stall-network.ts" );
const { decodeStallNetworkCategories } = await import(
	"../../src/engine/foundation/ui/stall-network-categories.ts"
);
const { interactionApproach, keepsStall } = await import(
	"../../src/engine/foundation/gameplay/interaction-approach.ts"
);
const { textAllowed } = await import( "../../src/engine/foundation/ui/character-create.ts" );
const { createChat } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/chat/chat.ts"
);
const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);

// ITEM_ETC_HP_POTION_01 (etc band, one u16 count).
const POTION = 3630;
const refs = new Map( [ [ POTION, 0x60 | 0x0c ] ] );
const LOCAL = 0x30d40, OWNER = 0x30d41;
const ctx = { localGid: LOCAL, refs };

/**
 * @param {number} opcode
 * @param {number[]} bytes
 */
const frame = ( opcode, bytes ) => ({ opcode, payload: Uint8Array.from( bytes ) });
const u16 = ( /** @type {number} */ v ) => [ v & 255, v >> 8 & 255 ];
const u32 = ( /** @type {number} */ v ) => [ v & 255, v >> 8 & 255, v >> 16 & 255, v >>> 24 ];
const u64 = ( /** @type {number} */ v ) => [ ...u32( v ), 0, 0, 0, 0 ];
const wstr = (
	/** @type {string} */ s
) => [ ...u16( s.length ), ...Array.from( s ).flatMap( c => u16( c.charCodeAt( 0 ) ) ) ];
// [slot][CSOItem: ref, u16 count][bag slot][u16 count][u32 price]
const offer = (
	/** @type {number} */ slot,
	/** @type {number} */ bag,
	/** @type {number} */ count,
	/** @type {number} */ price
) => [
	slot,
	...u32( POTION ),
	...u16( count ),
	bag,
	...u16( count ),
	...u32( price )
];

test("naming opens on the action and its answer sends the stall and its greeting", () => {
	let state = stall.emptyStall();
	assert.throws( () => stall.stallRequest( state, { kind: "stall-create", title: "Potions", greeting: "Hi" } ) );
	state = stall.stallRequest( state, { kind: "stall-name" } ).state;
	assert.equal( state.phase, "naming" );
	const created = stall.stallRequest( state, { kind: "stall-create", title: "Potions", greeting: "Hi" } );
	assert.deepEqual( created.frames.map( f => f.opcode ), [ 0x7049, 0x71a8 ] );
	assert.deepEqual( [ ...created.frames[0].payload ], wstr( "Potions" ) );
	assert.deepEqual( [ ...created.frames[1].payload ], [ 6, ...wstr( "Hi" ) ] );
	state = defined( stall.stallFrame( created.state, frame( 0xb049, [ 1 ] ), ctx ) ).state;
	assert.equal( state.phase, "owner" );
	assert.equal( state.title, "Potions" );
	const ended = defined( stall.stallFrame( state, frame( 0xb42c, [ 1 ] ), ctx ) ).state;
	assert.equal(
		stall.stallRequest( ended, { kind: "stall-name" } ).state.namingSequence,
		2,
		"creation and close replies retain identity for the next naming action"
	);
	const visited = defined(
		stall.stallFrame( ended, frame( 0xb61f, [ 1, ...u32( OWNER ), ...wstr( "Hi" ), 0, 0, 0xff, 0 ] ), ctx )
	).state;
	for ( const close of [ frame( 0xb6e7, [ 1 ] ), frame( 0x33d1, [ ...u32( OWNER ), 0 ] ) ] ) {
		const closed = defined( stall.stallFrame( visited, close, ctx ) ).state;
		assert.equal(
			stall.stallRequest( closed, { kind: "stall-name" } ).state.namingSequence,
			2,
			"visit, leave and disappearance replies cannot reuse an earlier naming identity"
		);
	}
	const cancelled = stall.stallRequest( stall.stallRequest( stall.emptyStall(), { kind: "stall-name" } ).state, {
		kind: "stall-name-cancel"
	} );
	assert.equal( cancelled.state.phase, "none" );
	assert.equal( cancelled.frames.length, 0 );
	const inventory = createInventory( () => {} );
	inventory.stallCommand( { kind: "stall-name" } );
	let sequence = defined( inventory.state().stall ).namingSequence;
	for ( const reset of [ () => inventory.bootstrap( {} ), () => inventory.clear() ] ) {
		reset();
		inventory.stallCommand( { kind: "stall-name" } );
		assert.equal(
			defined( inventory.state().stall ).namingSequence,
			++sequence,
			"bootstrap and clear cannot reuse a naming identity from an earlier publication"
		);
	}
});

test("a visitor sees the offers, buys one into the bag, and the owner gives it up", () => {
	const visit = frame( 0xb61f, [
		1,
		...u32( OWNER ),
		...wstr( "Welcome" ),
		1,
		0,
		...offer( 2, 20, 5, 300 ),
		0xff,
		1,
		...u32( 7 )
	] );
	let state = defined( stall.stallFrame( stall.emptyStall(), visit, ctx ) ).state;
	assert.equal( state.phase, "visitor" );
	assert.equal( state.greeting, "Welcome" );
	assert.deepEqual( state.offers.map( r => [ r.slot, r.bagSlot, r.quantity, r.price ] ), [ [ 2, 20, 5, 300 ] ] );
	assert.deepEqual( state.visitors, [ 7 ] );
	const buy = stall.stallRequest( state, { kind: "stall-buy", slot: 2 } );
	assert.deepEqual( [ buy.frames[0].opcode, ...buy.frames[0].payload ], [ 0x73f9, 2 ] );
	const bought = defined( stall.stallFrame( state, frame( 0xb3f9, [ 1, 2 ] ), ctx ) );
	assert.equal( bought.receive?.[0]?.quantity, 5 );

	const owner = { ...stall.emptyStall(), phase: /** @type {const} */ ("owner"), owner: LOCAL, offers: state.offers };
	const sold = defined( stall.stallFrame( owner, frame( 0x3260, [ 3, 2, ...u16( 3 ), 66, 111, 98, 0xff ] ), ctx ) );
	assert.deepEqual( sold.give, [ { bagSlot: 20, quantity: 5 } ] );
	assert.deepEqual( sold.messages?.map( m => m.key ), [ "UIIT_MSG_STREET_STORE_SELL_COMMODITY" ] );
	assert.equal( sold.messages?.[0]?.args[0], "Bob" );
	assert.equal( sold.state.offers.length, 0 );
	// 74F8F0: the stall closing under a visitor closes the window.
	state = defined( stall.stallFrame( state, frame( 0x33d1, [ ...u32( OWNER ), 0 ] ), ctx ) ).state;
	assert.equal( state.phase, "none" );
});

test("the stall open/close lines print ahead of the registration line (751A60)", () => {
	const owner = { ...stall.emptyStall(), phase: /** @type {const} */ ("owner"), owner: LOCAL };
	const registered = defined( stall.stallFrame( owner, frame( 0xb1a8, [ 1, 5, 1, 1 ] ), ctx ) );
	assert.equal( registered.state.open, true );
	assert.equal( registered.state.networkRegistered, true );
	assert.deepEqual( registered.messages, [
		{ key: "UIIT_STT_STALL_CONDITION_START", args: [] },
		{ key: "UIIT_MSG_WARENETWORK_REGIST_SUCCESS", args: [] }
	] );
	// Opening without registering prints only the state line; closing
	// prints the END line; other ware codes add no register line.
	for (
		const c of [
			{ edit: [ 1, 5, 1, 0 ], key: "UIIT_STT_STALL_CONDITION_START" },
			{ edit: [ 1, 5, 1, 2 ], key: "UIIT_STT_STALL_CONDITION_START" },
			{ edit: [ 1, 5, 0, 1 ], key: "UIIT_STT_STALL_CONDITION_END" }
		]
	) {
		assert.deepEqual( defined( stall.stallFrame( owner, frame( 0xb1a8, c.edit ), ctx ) ).messages, [
			{ key: c.key, args: [] }
		] );
	}
});

test("the stall's own lines print in its chat module, in order, once", () => {
	const visit = frame( 0xb61f, [
		1,
		...u32( OWNER ),
		...wstr( "Welcome" ),
		1,
		0,
		...offer( 2, 20, 5, 300 ),
		0xff,
		0
	] );
	const seen = defined( stall.stallFrame( stall.emptyStall(), visit, ctx ) ).state;
	/** @type {import("../../src/engine/foundation/gameplay/stall.ts").StallState} */
	let owner = { ...stall.emptyStall(), phase: "owner", owner: LOCAL, offers: seen.offers };
	const box = hud.createStallHud();
	box.observeChat( owner, [] );
	owner = defined( stall.stallFrame( owner, frame( 0xb1a8, [ 1, 5, 1, 0 ] ), ctx ) ).state;
	box.observeChat( owner, [] );
	const said = { sequence: 1, channel: 9, name: "Bob", text: "hi", outgoing: false };
	box.observeChat( owner, [ said ] );
	// The wire offer carries no display name; the sale line takes it from
	// the reference names the bag uses.
	const named = { ...ctx, names: new Map( [ [ POTION, "HP Recovery Herb" ] ] ) };
	owner = defined( stall.stallFrame( owner, frame( 0x3260, [ 3, 2, ...u16( 3 ), 66, 111, 98, 0xff ] ), named ) )
		.state;
	box.observeChat( owner, [ said ] );
	// A later snapshot of the same state appends nothing again.
	assert.deepEqual( box.observeChat( structuredClone( owner ), [ said ] ), { cleared: false, appended: false } );
	assert.deepEqual(
		box.messages().map( entry => entry.kind === "chat" ? entry.line.text : entry.line.key ),
		[ "UIIT_STT_STALL_CONDITION_START", "hi", "UIIT_MSG_STREET_STORE_SELL_COMMODITY" ]
	);
	const sale = box.messages()[2];
	assert.deepEqual( sale?.kind === "system" ? sale.line.args : null, [ "Bob", "HP Recovery Herb" ] );
	// A fresh stall starts an empty log whose sequence keeps growing, so a
	// window that never saw the empty phase still prints its first line.
	const reopened = defined( stall.stallFrame( owner, frame( 0xb049, [ 1 ] ), ctx ) ).state;
	assert.deepEqual( reopened.log, [] );
	const opened = defined( stall.stallFrame( reopened, frame( 0xb1a8, [ 1, 5, 1, 0 ] ), ctx ) ).state;
	assert.deepEqual( opened.log.map( line => line.sequence ), [ owner.logSequence + 1 ] );
	// Only the owner reads the sale line; a visitor's log stays empty.
	const visitor = defined( stall.stallFrame( seen, frame( 0x3260, [ 3, 2, ...u16( 3 ), 66, 111, 98, 0xff ] ), ctx ) )
		.state;
	assert.deepEqual( visitor.log, [] );
});

test("a network sale prints the commission under the sale line", () => {
	const soldAt = ( /** @type {number} */ price ) => {
		const visit = frame( 0xb61f, [
			1,
			...u32( OWNER ),
			...wstr( "Welcome" ),
			1,
			0,
			...offer( 2, 20, 5, price ),
			0xff,
			1,
			...u32( 7 )
		] );
		const seen = defined( stall.stallFrame( stall.emptyStall(), visit, ctx ) ).state;
		const owner = {
			...stall.emptyStall(),
			phase: /** @type {const} */ ("owner"),
			owner: LOCAL,
			offers: seen.offers
		};
		return defined( stall.stallFrame( owner, frame( 0x3260, [ 4, 2, ...u16( 3 ), 66, 111, 98, 0xff ] ), ctx ) );
	};
	const sold = soldAt( 250_000 );
	assert.deepEqual( sold.messages?.map( m => m.key ), [
		"UIIT_MSG_WARENETWORK_BUY_SUCCESS",
		"UIIT_MSG_WARENETWORK_CHARGE"
	] );
	assert.equal( sold.messages?.[1]?.args[0], "2,500" );
	// One percent floored, clamped to [1, 100000].
	assert.equal( soldAt( 50 ).messages?.[1]?.args[0], "1" );
	assert.equal( soldAt( 20_000_000 ).messages?.[1]?.args[0], "100,000" );
	// A free network sale prints no commission line.
	assert.deepEqual( soldAt( 0 ).messages?.map( m => m.key ), [ "UIIT_MSG_WARENETWORK_BUY_SUCCESS" ] );
});

test("a visitor still receives the purchase when the sold notice lands first", () => {
	const visit = frame( 0xb61f, [
		1,
		...u32( OWNER ),
		...wstr( "Welcome" ),
		1,
		0,
		...offer( 2, 20, 5, 300 ),
		0xff,
		1,
		...u32( 7 )
	] );
	const state = defined( stall.stallFrame( stall.emptyStall(), visit, ctx ) ).state;
	// The sold notice for the visitor's own purchase takes the slot off
	// the board before the buy answer arrives; the answer names only the
	// slot, so the item must still be at hand when it lands.
	const noticed = defined(
		stall.stallFrame( state, frame( 0x3260, [ 3, 2, ...u16( 3 ), 66, 111, 98, 0xff ] ), ctx )
	);
	assert.equal( noticed.state.offers.length, 0 );
	const bought = defined( stall.stallFrame( noticed.state, frame( 0xb3f9, [ 1, 2 ] ), ctx ) );
	assert.equal( bought.receive?.[0]?.quantity, 5 );
});

test("the network lists rows and hands the bought one over", () => {
	let state = stall.stallRequest( stall.emptyStall(), { kind: "stall-network-open", open: true } ).state;
	const search = stall.stallRequest( state, { kind: "stall-network-search", category: 40, page: 1, degree: 3 } );
	assert.deepEqual( [ ...search.frames[0].payload ], [ 0, 1, ...u32( 40 ), 3 ] );
	const row = [ ...u32( POTION ), ...u16( 4 ), ...u32( OWNER ), 0, ...u16( 4 ), 0, ...u64( 900 ), ...u64( 77 ) ];
	state = defined( stall.stallFrame( search.state, frame( 0xb6f9, [ 1, 1, 2, ...row ] ), ctx ) ).state;
	assert.equal( state.network.pages, 2 );
	assert.equal( state.network.rows[0]?.price, 900n );
	const goods = stall.listingKey( state.network.rows[0] );
	const buy = stall.stallRequest( state, { kind: "stall-network-buy", row: 0, goods } );
	assert.deepEqual( [ ...buy.frames[0].payload ], [
		...u32( OWNER ),
		0,
		...u64( 900 ),
		...u16( 4 ),
		0,
		...u64( 77 )
	] );
	// A newer search put another listing in the row the player agreed to.
	const newer = [ ...row.slice( 0, -8 ), ...u64( 78 ) ];
	const moved = defined( stall.stallFrame( state, frame( 0xb6f9, [ 1, 1, 2, ...newer ] ), ctx ) ).state;
	assert.deepEqual( stall.stallRequest( moved, { kind: "stall-network-buy", row: 0, goods } ), {
		frames: [],
		state: moved
	} );
	const bought = defined( stall.stallFrame( buy.state, frame( 0xb2ca, [ 1 ] ), ctx ) );
	assert.equal( bought.receive?.[0]?.quantity, 4 );
	assert.equal( bought.state.network.rows.length, 0 );
	// A search answered before the purchase replaces the rows; the answer
	// still hands over the listing that was bought, wherever it stands now.
	/** @type {[string, number, number[][], bigint[]][]} */
	const results = [
		[ "another listing in its row", 1, [ newer ], [ 78n ] ],
		[ "no listing left", 0, [], [] ],
		[ "the listing one row down", 2, [ newer, row ], [ 78n ] ]
	];
	for ( const [why, count, rows, left] of results ) {
		const searched = defined(
			stall.stallFrame( buy.state, frame( 0xb6f9, [ 1, count, 2, ...rows.flat() ] ), ctx )
		).state;
		const late = defined( stall.stallFrame( searched, frame( 0xb2ca, [ 1 ] ), ctx ) );
		assert.deepEqual( late.receive?.map( item => item.quantity ), [ 4 ], why );
		assert.deepEqual( late.state.network.rows.map( listing => listing.serial ), left, why );
		assert.equal( late.state.network.buying, null, why );
		const refused = defined( stall.stallFrame( searched, frame( 0xb2ca, [ 2, 1 ] ), ctx ) );
		assert.equal( refused.receive, undefined, why );
		assert.equal( refused.state.network.buying, null, why );
		assert.equal( refused.state.network.rows.length, count, why );
	}
	// 0x49 outside a town closes the window.
	const town = defined( stall.stallFrame( state, frame( 0xb6f9, [ 2, 0x49 ] ), ctx ) );
	assert.equal( town.state.network.open, false );
});

test("a purchase is only answered while the same goods are for sale", () => {
	/** @type {any} */
	const item = { slot: 13, refObjId: 1, quantity: 5, plus: 3, durability: 40, variance: "7", magic: [ "1", "2" ] };
	const offer = { slot: 3, bagSlot: 13, quantity: 5, price: 900, item };
	const row = { slot: 3, owner: 2, serial: 11n, quantity: 5, price: 900n, item };
	/** @type {any} */
	const shown = { ...stall.emptyStall(), phase: "visitor", owner: 2, open: true, offers: [ offer ] };
	shown.network = { ...shown.network, open: true, rows: [ row ] };
	const network = ( /** @type {any} */ more ) => ({ ...shown, network: { ...shown.network, ...more } });
	const offers = hud.stallPurchase( shown, 3 ), listing = hud.stallNetworkPurchase( shown, 0 );
	assert.ok( offers && listing );
	const kept = structuredClone( shown );
	assert.deepEqual( hud.stallPromptCommand( offers, kept, true, "" ), { kind: "stall-buy", slot: 3 } );
	assert.deepEqual( hud.stallPromptCommand( listing, kept, true, "" ), {
		kind: "stall-network-buy",
		row: 0,
		goods: stall.listingKey( shown.network.rows[0] )
	} );
	/** @type {[string, any, any][]} */
	const moved = [
		[ "another buyer took it", offers, { ...shown, offers: [] } ],
		[ "the price changed", offers, { ...shown, offers: [ { ...offer, price: 901 } ] } ],
		[ "the count changed", offers, { ...shown, offers: [ { ...offer, quantity: 4 } ] } ],
		[ "a weaker copy took its place", offers, {
			...shown,
			offers: [ { ...offer, item: { ...item, plus: 0 } } ]
		} ],
		[ "its options changed", offers, { ...shown, offers: [ { ...offer, item: { ...item, magic: [ "1" ] } } ] } ],
		[ "another stall is visited", offers, { ...shown, owner: 9 } ],
		[ "the stall closed", offers, { ...shown, open: false } ],
		[ "the row is gone", listing, network( { rows: [] } ) ],
		[ "another listing took the row", listing, network( { rows: [ { ...row, serial: 12n } ] } ) ],
		[ "the row's price changed", listing, network( { rows: [ { ...row, price: 901n } ] } ) ],
		[ "the row's owner changed", listing, network( { rows: [ { ...row, owner: 9 } ] } ) ],
		[ "the network closed", listing, network( { open: false } ) ]
	];
	for ( const [why, prompt, now] of moved ) {
		assert.equal( hud.stallPromptLive( prompt, now ), false, why );
		assert.equal( hud.stallPromptCommand( prompt, now, true, "" ), null, why );
	}
	assert.equal( hud.stallPurchase( shown, 4 ), null );
	assert.equal( hud.stallNetworkPurchase( shown, -1 ), null );
});

test("the prompts answer with the native commands", () => {
	const naming = { ...stall.emptyStall(), phase: /** @type {const} */ ("naming") };
	assert.deepEqual( hud.stallPromptCommand( { kind: "title", text: " Shop " }, naming, true, "Welcome" ), {
		kind: "stall-create",
		title: "Shop",
		greeting: "Welcome"
	} );
	// 5A2890 reuses the greeting last typed.
	const remembered = { ...naming, savedGreeting: "Cheap!" };
	assert.equal(
		/** @type {any} */ (hud.stallPromptCommand( { kind: "title", text: "Shop" }, remembered, true, "x" )).greeting,
		"Cheap!"
	);
	assert.deepEqual( hud.stallPromptCommand( { kind: "title", text: "Shop" }, naming, false, "x" ), {
		kind: "stall-name-cancel"
	} );
	const owner = { ...stall.emptyStall(), phase: /** @type {const} */ ("owner") };
	const price = {
		kind: /** @type {const} */ ("price"),
		slot: 1,
		bagSlot: 14,
		carried: 20,
		quantity: "5",
		price: "300",
		modify: false
	};
	assert.deepEqual( hud.stallPromptCommand( price, owner, true, "" ), {
		kind: "stall-add",
		slot: 1,
		bagSlot: 14,
		quantity: 5,
		price: 300
	} );
	assert.equal( hud.stallPromptCommand( { ...price, price: "" }, owner, true, "" ), null );
	assert.deepEqual( hud.stallPromptCommand( { kind: "register" }, owner, false, "" ), {
		kind: "stall-open",
		open: true,
		network: false
	} );
	assert.equal( hud.stallPromptLive( price, { ...owner, open: true } ), false );

	const box = hud.createStallHud();
	box.open( price );
	box.type( "quantity", "99" );
	box.type( "price", "12a3" );
	assert.deepEqual( [ /** @type {any} */ (box.prompt()).quantity, /** @type {any} */ (box.prompt()).price ], [
		"20",
		"123"
	] );
});

test("results sort by a column and reverse on a second press", () => {
	const row = ( /** @type {string} */ name, /** @type {number} */ price ) => ({
		item: { name },
		owner: 1,
		slot: 0,
		quantity: 1,
		price: BigInt( price ),
		serial: 0n
	});
	const rows = /** @type {any} */ ([ row( "b", 30 ), row( "a", 10 ), row( "c", 20 ) ]);
	const box = hud.createStallHud();
	assert.deepEqual( stallNetworkOrder( rows, box.network(), [] ), [ 0, 1, 2 ] );
	box.sortBy( "price" );
	assert.deepEqual( stallNetworkOrder( rows, box.network(), [] ), [ 1, 2, 0 ] );
	box.sortBy( "price" );
	assert.deepEqual( stallNetworkOrder( rows, box.network(), [] ), [ 0, 2, 1 ] );
	box.sortBy( "name" );
	assert.deepEqual( stallNetworkOrder( rows, box.network(), [] ), [ 1, 0, 2 ] );
	assert.equal( box.searchReady( 0 ), true );
	box.searched( 0 );
	assert.equal( box.searchReady( hud.STALL_SEARCH_COOLDOWN_MS - 1 ), false );
	assert.equal( box.searchReady( hud.STALL_SEARCH_COOLDOWN_MS ), true );
});

test("the category tree nests children under their roots", () => {
	const text = "﻿1\tWK_CH_WEAPON\tUIIT_CTL_WK_CH_WEAPON\txxx\t0\t0\r\n" +
		"1\tWK_CH_WEAPON_SWORD\tUIIT_CTL_WK_CH_WEAPON_SWORD\tWK_CH_WEAPON\t1\t8\r\n" +
		"0\tWK_OFF\tUIIT_CTL_WK_OFF\txxx\t0\t0\r\n";
	const bytes = Buffer.from( text, "utf16le" );
	const roots = decodeStallNetworkCategories(
		bytes.buffer.slice( bytes.byteOffset, bytes.byteOffset + bytes.length )
	);
	assert.equal( roots.length, 1 );
	assert.deepEqual( roots[0]?.children.map( c => [ c.codename, c.id, c.degrees ] ), [ [
		"WK_CH_WEAPON_SWORD",
		1,
		8
	] ] );
	const orphan = Buffer.from( "1\tX\tY\tNOPE\t3\t0\n", "utf16le" );
	assert.throws( () =>
		decodeStallNetworkCategories( orphan.buffer.slice( orphan.byteOffset, orphan.byteOffset + orphan.length ) )
	);
});

test("a stall is visited inside 100 units and approached to 80", () => {
	const pose = { regionId: 0x62a8, x: 0, y: 0, z: 0, angle: 0 };
	const keeper = /** @type {any} */ ({
		kind: "player",
		gid: 9,
		regionId: 0x62a8,
		x: 300,
		y: 0,
		z: 0,
		appearanceState: [ 1, 0, 0, 0, 0, 0, 4 ]
	});
	assert.equal( keepsStall( keeper ), true );
	assert.equal( keepsStall( { ...keeper, appearanceState: [ 1, 0, 0, 0, 0, 0, 0 ] } ), false );
	const walk = defined( interactionApproach( pose, keeper ) );
	assert.equal( Math.round( walk.x ), 220 );
	assert.equal( interactionApproach( { ...pose, x: 210 }, keeper ), null );
});

test("a stall title is held to the abuse filter's words, not the name characters", () => {
	const rules = { allowed: new Set(), forbidden: [ "bad" ], wholeWords: [ "gm" ] };
	assert.equal( textAllowed( "Good Shop!", rules ), true );
	assert.equal( textAllowed( "BADshop", rules ), false );
	assert.equal( textAllowed( "the GM shop", rules ), false );
});

test("stall chat is sent as type 9 and received by name", () => {
	/** @type {{ opcode: number; payload: Uint8Array }[]} */
	const sent = [];
	const chat = createChat( frame => sent.push( frame ) );
	chat.request( stall.STALL_CHAT_CHANNEL, "hi", "", 0 );
	assert.deepEqual( [ ...defined( sent[0] ).payload ], [ 9, 0xff, ...wstr( "hi" ) ] );
	chat.receive( frame( 0xb367, [ 1, 9, 0xff ] ), LOCAL );
	// [9][ascii name][wide message] (753760).
	chat.receive( frame( 0x3667, [ 9, ...u16( 3 ), 66, 111, 98, ...wstr( "yo" ) ] ), LOCAL );
	assert.deepEqual( chat.state().lines.map( line => [ line.channel, line.text, line.outgoing ] ), [
		[ 9, "hi", true ],
		[ 9, "yo", false ]
	] );
});
