/*
===========================================================================

exchange.test.mjs - the exchange window's frames, requests and swap

0xB237 / 0x3219 opening (75B370, 75B420), the 0x3569 lists (75B690), the
partner's gold (75B580), the confirm button's lock-then-approve
(6B2280) and the 0x3272 swap's slot order (765260).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";

const exchange = await import( "../../src/engine/foundation/gameplay/exchange.ts" );
const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);

// ITEM_ETC_HP_POTION_01 (etc band, one u16 count).
const POTION = 3630;
const refs = new Map( [ [ POTION, 0x60 | 0x0c ] ] );

/**
 * @param {number} opcode
 * @param {number[]} bytes
 */
const frame = ( opcode, bytes ) => ({ opcode, payload: Uint8Array.from( bytes ) });
const u32 = ( /** @type {number} */ v ) => [ v & 255, v >> 8 & 255, v >> 16 & 255, v >>> 24 ];

test("the window opens, fills both sides and swaps in slot order", () => {
	let state = exchange.emptyExchange();
	state = defined( exchange.exchangeFrame( state, frame( 0xb237, [ 1, ...u32( 0x30d41 ) ] ), refs ) ).state;
	assert.equal( state.open, true );
	assert.equal( state.partner, 0x30d41 );
	// Own list: [owner][count][bag slot][exchange slot][CSOItem: ref, u16 count].
	// The reader is the local player 0x30d40 (75B690 reads a list by its
	// owner against the local gid, not against the remembered partner).
	const own = frame( 0x3569, [ ...u32( 0x30d40 ), 1, 20, 0, ...u32( POTION ), 5, 0 ] );
	state = defined( exchange.exchangeFrame( state, own, refs, new Map(), 0x30d40 ) ).state;
	assert.deepEqual( state.own.map( r => [ r.slot, r.bagSlot, r.item.quantity ] ), [ [ 0, 20, 5 ] ] );
	const theirs = frame( 0x3569, [ ...u32( 0x30d41 ), 2, 3, ...u32( POTION ), 2, 0, 1, ...u32( POTION ), 7, 0 ] );
	state = defined( exchange.exchangeFrame( state, theirs, refs, new Map(), 0x30d40 ) ).state;
	assert.deepEqual( state.theirs.map( r => r.slot ), [ 3, 1 ] );
	state = defined( exchange.exchangeFrame( state, frame( 0x30bb, [ 2, ...u32( 1000 ) ] ), refs ) ).state;
	assert.equal( state.theirGold, 1000 );

	assert.equal( exchange.exchangeRequest( state, { kind: "exchange-confirm" } ).opcode, 0x7095 );
	state = defined( exchange.exchangeFrame( state, frame( 0xb095, [ 1 ] ), refs ) ).state;
	assert.throws( () => exchange.exchangeRequest( state, { kind: "exchange-confirm" } ) );
	state = defined( exchange.exchangeFrame( state, frame( 0x37cf, [] ), refs ) ).state;
	assert.equal( exchange.exchangeRequest( state, { kind: "exchange-confirm" } ).opcode, 0x734a );
	assert.throws( () => exchange.exchangeRequest( state, { kind: "exchange-put", slot: 21 } ) );

	const swapped = defined( exchange.exchangeFrame( state, frame( 0x3272, [] ), refs ) );
	assert.equal( swapped.state.open, false );
	assert.deepEqual( swapped.message, {
		key: "UIIT_MSG_STGRERR_ITEM_EXCHANGE_SUCCEED",
		value: 0,
		notificationBanner: true,
		bannerOnly: true
	} );
	const bag = new Map( [ [ 13, { slot: 13 } ], [ 20, { slot: 20 } ] ] );
	const next = exchange.applyExchangeSwap( /** @type {any} */ (bag), defined( swapped.swap ), 13, 45 );
	// Slot 1's item lands first (slot 14), slot 3's next (15), then 20 empties.
	assert.deepEqual( [ ...next.keys() ].sort( ( a, b ) => a - b ), [ 13, 14, 15 ] );
	assert.equal( next.get( 14 )?.quantity, 7 );
	assert.equal( next.get( 15 )?.quantity, 2 );
});

test("both captured 0x3569 payloads decode against the local gid (#4113)", () => {
	// The two live captures of #4113: character 897 (gid 100897) offers
	// one item. Keyed on the remembered partner, the old reader ate the
	// slot byte (0) as a bag slot and refused the item's RefObjID low
	// byte (0x0f, then 0x10) as an exchange slot, ending the session.
	// Keyed on the local gid as native (75B690), both carry slot 0.
	// 6927 is an attribute stone (3.3.11.2); 4112 a spear (3.1.6.4).
	const captured = new Map( [ ...refs, [ 6927, 0x15ec ], [ 4112, 0x232c ] ] );
	const viewer = 0x30d99;
	const first = frame( 0x3569, [
		0xe1,
		0x8a,
		0x01,
		0x00,
		0x01,
		0x00,
		0x0f,
		0x1b,
		0x00,
		0x00,
		0xc7,
		0x00,
		0x00
	] );
	const folded = defined( exchange.exchangeFrame( exchange.emptyExchange(), first, captured, new Map(), viewer ) );
	assert.deepEqual(
		folded.state.theirs.map( r => [ r.slot, r.item.refObjId, r.item.quantity ] ),
		[ [ 0, 6927, 199 ] ]
	);
	// The second capture is elided in the issue after the spear's
	// durability: the fold passes the slot byte and reaches the item
	// body, failing only on the bytes the issue does not carry.
	const second = frame( 0x3569, [
		0xe1,
		0x8a,
		0x01,
		0x00,
		0x01,
		0x00,
		0x10,
		0x10,
		0x00,
		0x00,
		0x0c,
		0x17,
		0x9e,
		0x94,
		0x66,
		0x02,
		0x00,
		0x00,
		0x00,
		0xe8,
		0x00,
		0x00,
		0x00
	] );
	assert.throws(
		() => exchange.exchangeFrame( exchange.emptyExchange(), second, captured, new Map(), viewer ),
		/Truncated inventory item/
	);
});

test("a successful exchange raises its line once, through the inventory owner (765260)", () => {
	const inventory = createInventory( () => {} );
	inventory.bootstrap( {} );
	assert.equal( inventory.exchangeReceive( frame( 0x3272, [] ) ), 0 );
	assert.deepEqual( inventory.takeExchangeNotice(), {
		key: "UIIT_MSG_STGRERR_ITEM_EXCHANGE_SUCCEED",
		value: 0,
		notificationBanner: true,
		bannerOnly: true
	} );
	assert.equal( inventory.takeExchangeNotice(), null );
});

test("an own offer the server names differently heals that bag slot and files a degraded incident (#6278)", () => {
	// Etc rows: a u32 reference then a u16 count.
	const ARROW = 1, STONE = 2, ETC_FLAGS = 0xa6c, local = 0x30d40;
	const inventory = createInventory( () => {} );
	inventory.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refItemSnapshot: [ ARROW, STONE ].map( refObjId => ({
			refObjId,
			typeFlags: ETC_FLAGS,
			nativeFields: { maxStack: 250 }
		}) ),
		equipItems: [ { slot: 20, refObjId: ARROW, body: [ ARROW, 0, 0, 0, 5, 0 ] } ]
	} );
	inventory.exchangeReceive( frame( 0xb237, [ 1, ...u32( 0x30d41 ) ] ), local );
	// The server echoes the offered row from its own bag: slot 20 holds a
	// stone there, while this bag shows arrows (the live case: a staff shown
	// where the server held an untradeable stone).
	const echo = frame( 0x3569, [ ...u32( local ), 1, 20, 0, ...u32( STONE ), 3, 0 ] );
	inventory.exchangeReceive( echo, local );
	const row = inventory.state().inventory.find( r => r.slot === 20 );
	assert.deepEqual( [ row?.refObjId, row?.quantity ], [ STONE, 3 ], "the server's row replaces the stale one" );
	assert.deepEqual( inventory.takeDegradations().map( d => d.code ), [ "exchange-offer-bag-mismatch" ] );
	// An echo that agrees with the bag changes nothing and files nothing.
	inventory.exchangeReceive( echo, local );
	assert.deepEqual( inventory.takeDegradations(), [] );
});

test("refusals and failures carry their category-1 codes", () => {
	const closed = exchange.emptyExchange();
	assert.equal( exchange.exchangeFrame( closed, frame( 0xb237, [ 2, 0x28 ] ), refs )?.notice, 0x28 );
	const open = { ...closed, open: true, partner: 9 };
	const failed = defined( exchange.exchangeFrame( open, frame( 0x3457, [ 0x2c ] ), refs ) );
	assert.equal( failed.notice, 0x2c );
	assert.equal( failed.state.open, false );
	assert.equal( exchange.exchangeFrame( closed, frame( 0xb095, [ 1 ] ), refs ), null );
	const request = exchange.exchangeRequest( closed, { kind: "exchange-request", gid: 0x30d41 } );
	assert.deepEqual( [ request.opcode, ...request.payload ], [ 0x7237, ...u32( 0x30d41 ) ] );
	const gold = exchange.exchangeRequest( open, { kind: "exchange-gold", amount: 1000 } );
	assert.deepEqual( [ ...gold.payload ], [ 0x0d, ...u32( 1000 ) ] );
});

test("trade gold past the u32 range travels wide only on a SRO_WIDE_TRADE_GOLD shard (#4264)", () => {
	const open = { ...exchange.emptyExchange(), open: true, partner: 9 };
	const u64 = ( /** @type {number} */ v ) => {
		const bytes = new Uint8Array( 8 );
		new DataView( bytes.buffer ).setBigUint64( 0, BigInt( v ), true );
		return [ ...bytes ];
	};
	// Off (the native default): the bound fits, and anything past it is refused.
	const bound = exchange.exchangeRequest( open, { kind: "exchange-gold", amount: 0xffffffff } );
	assert.deepEqual( [ ...bound.payload ], [ 0x0d, ...u32( 0xffffffff ) ] );
	assert.throws( () => exchange.exchangeRequest( open, { kind: "exchange-gold", amount: 5000000000 } ) );
	// On: a wide amount is nine bytes, a narrow one stays five.
	const wide = exchange.exchangeRequest( open, { kind: "exchange-gold", amount: 5000000000 }, true );
	assert.deepEqual( [ ...wide.payload ], [ 0x0d, ...u64( 5000000000 ) ] );
	const narrow = exchange.exchangeRequest( open, { kind: "exchange-gold", amount: 1000 }, true );
	assert.deepEqual( [ ...narrow.payload ], [ 0x0d, ...u32( 1000 ) ] );
	// The partner's 0x30BB and our own 0x0D echo read either width.
	const theirs = defined( exchange.exchangeFrame( open, frame( 0x30bb, [ 2, ...u64( 5000000000 ) ] ), refs ) );
	assert.equal( theirs.state.theirGold, 5000000000 );
	const ours = defined( exchange.exchangeFrame( open, frame( 0xb06d, [ 1, 0x0d, ...u64( 5000000000 ) ] ), refs ) );
	assert.equal( ours.state.ownGold, 5000000000 );
	assert.equal( exchange.exchangeFrame( open, frame( 0x30bb, [ 2, 1, 2, 3 ] ), refs ), null );
	assert.throws( () => exchange.exchangeFrame( open, frame( 0xb06d, [ 1, 0x0d, 1, 2, 3 ] ), refs ) );
});

test("the exchange window's opening is reported once, to open the inventory tab (69FBB0)", async () => {
	const { createExchangeHud } = await import( "../../src/engine/runtime/ui/hud/exchange-hud.ts" );
	const hud = createExchangeHud();
	assert.deepEqual( [
		hud.opened( false ),
		hud.opened( true ),
		hud.opened( true ),
		hud.opened( false ),
		hud.opened( true )
	], [
		false,
		true,
		false,
		false,
		true
	] );
});

test("an opening warns only for a partner outside the friend, guild and union lists (v1.696 afb980)", () => {
	const circle = {
		partnerName: "Stranger",
		partnerGuild: "Wolves",
		friends: [ "Ally" ],
		guildMembers: [ "Mate" ],
		unionGuilds: [ "Bears" ]
	};
	assert.deepEqual( exchange.exchangeOpenWarning( circle ), {
		key: "UIIT_MSG_EXCHANGE_DECEPTION_COMPARE",
		value: 0
	} );
	assert.equal( exchange.exchangeOpenWarning( { ...circle, partnerName: "Ally" } ), null, "a friend" );
	assert.equal( exchange.exchangeOpenWarning( { ...circle, partnerName: "Mate" } ), null, "a guild member" );
	assert.equal( exchange.exchangeOpenWarning( { ...circle, partnerGuild: "Bears" } ), null, "a union guild" );
	// A guildless partner never matches the union by an empty name.
	assert.notEqual(
		exchange.exchangeOpenWarning( { ...circle, partnerGuild: "", unionGuilds: [ "" ] } ),
		null
	);
});

test("the first Confirm reaffirms once, before the partner locks (v1.696 afbb00)", () => {
	const inventory = createInventory( () => {} );
	inventory.bootstrap( {} );
	const reaffirm = { key: "UIIT_MSG_EXCHANGE_DECEPTION_REAFFIRM", value: 0 };
	const open = () => inventory.exchangeReceive( frame( 0x3219, u32( 0x30d41 ) ) );
	open();
	inventory.exchangeCommand( { kind: "exchange-confirm" } );
	assert.deepEqual( inventory.takeExchangeNotice(), reaffirm );
	// A second press before the lock answer prints nothing more.
	inventory.exchangeCommand( { kind: "exchange-confirm" } );
	assert.equal( inventory.takeExchangeNotice(), null );
	// A new window clears the flag; the partner locked first: no line.
	inventory.exchangeReceive( frame( 0x3457, [ 1 ] ) );
	open();
	inventory.exchangeReceive( frame( 0x37cf, [] ) );
	inventory.exchangeCommand( { kind: "exchange-confirm" } );
	assert.equal( inventory.takeExchangeNotice(), null );
	// The next window warns again.
	inventory.exchangeReceive( frame( 0x3457, [ 1 ] ) );
	open();
	inventory.exchangeCommand( { kind: "exchange-confirm" } );
	assert.deepEqual( inventory.takeExchangeNotice(), reaffirm );
});

test("both sides acknowledge the last transfer and only a successful swap binds the prize", () => {
	const open = { ...exchange.emptyExchange(), open: true, ownLocked: true, theirLocked: true };
	const item = {
		slot: 20,
		refObjId: POTION,
		quantity: 1,
		typeFlags: 108,
		plus: 0,
		durability: 0,
		variance: "0",
		magic: [],
		binding: /** @type {const} */ ("resale")
	};
	const offer = { slot: 0, bagSlot: 20, item };
	const confirm = /** @type {const} */ ({ kind: "exchange-confirm" });
	assert.deepEqual( [ ...exchange.exchangeRequest( open, confirm ).payload ], [] );
	for ( const side of [ { own: [ offer ] }, { theirs: [ offer ] } ] ) {
		const state = { ...open, ...side };
		assert.deepEqual( [ ...exchange.exchangeRequest( state, confirm ).payload ], [ 1 ] );
		const done = defined( exchange.exchangeFrame( state, frame( 0x3272, [] ), refs ) );
		if ( side.theirs ) assert.equal( done.swap?.receive[0]?.binding, "account" );
		assert.equal( item.binding, "resale" );
	}
});
