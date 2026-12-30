/*
===========================================================================

item-mall-inventory.test.mjs - native purchase receipts and inventory isolation

===========================================================================
*/
import test from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);

/*
================
json
================
*/
function json( value ) {
	return new TextEncoder().encode( JSON.stringify( value ) );
}

/*
================
catalog
================
*/
function catalog() {
	return {
		version: 1,
		silk: 100,
		earnedSilk: 0,
		giftSilk: 20,
		points: 10,
		tabs: [ { shop: 2, tab: 3, category: "MALL_CONSUME", label: "SN_TAB" } ],
		offers: [ {
			group: 852,
			shop: 2,
			tab: 3,
			slot: 4,
			packageId: 100,
			name: "SN_PACKAGE",
			description: "SN_DESC",
			icon: "item/etc/hp.ddj",
			silk: 30,
			giftSilk: 2,
			currencyMask: 22,
			allowsPoints: true,
			purchaseLimit: 5,
			itemIds: [ 3630 ]
		} ]
	};
}

/*
================
fixture
================
*/
function fixture() {
	const sent = [], owner = createInventory( frame => sent.push( frame ) );
	owner.bootstrap( { inventorySlotCount: 109, equipmentSlotCount: 13 } );
	owner.openMall( 0 );
	owner.receive( 15, json( catalog() ) );
	return { owner, sent, request: { group: 852, shop: 2, tab: 3, slot: 4, packageId: 100, quantity: 2, points: 5 } };
}

/*
================
delivery
================
*/
function delivery() {
	return {
		...catalog(),
		silk: 45,
		earnedSilk: 0,
		giftSilk: 16,
		points: 5,
		items: [ { slot: 13, refObjId: 3630, typeFlags: 0x8ec, name: "Potion", body: [ 46, 14, 0, 0, 20, 0 ] } ]
	};
}

test("mall commits currency and items only after matching native receipt", () => {
	const { owner, sent, request } = fixture();
	owner.purchaseMall( request, 1 );
	assert.deepEqual( [ ...sent.at( -1 ).payload ], [ 24, 84, 3, 2, 3, 4, 2, 0, 5, 0, 0, 0, 100, 0, 0, 0 ] );
	assert.throws( () => owner.openShop( 17, 2 ), /unavailable/i );
	owner.receive( 15, json( delivery() ) );
	assert.equal( owner.state().inventory.length, 0 );
	assert.equal( owner.state().itemMall?.silk, 100 );
	assert.equal( owner.state().inventoryPending, true );
	owner.receive( 0xb06d, Uint8Array.of( 1, 24, 84, 3, 2, 3, 4, 1, 13, 2, 0 ) );
	assert.equal( owner.state().inventory[0].quantity, 20 );
	assert.equal( owner.state().itemMall?.silk, 45 );
	assert.equal( owner.state().inventoryPending, false );
});

/*
================
vitals
================
*/
function vitals( hp ) {
	const payload = new Uint8Array( 11 ), view = new DataView( payload.buffer );
	view.setUint32( 0, 1, true );
	payload[6] = 1;
	view.setUint32( 7, hp, true );
	return { opcode: 0x33a6, payload };
}
/*
================
potionFixture

A character with automatic potions on and the mall catalogue open.
================
*/
function potionFixture() {
	const sent = [], g = createGameplay( frame => sent.push( frame ) );
	/** @type {any} */
	const local = {
		gid: 1,
		countryByte9c: 0,
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	g.bootstrap( {
		inventorySlotCount: 109,
		equipmentSlotCount: 13,
		character: {
			hp: 40,
			mp: 100,
			maxHp: 100,
			maxMp: 100,
			autoPotion: { hp: 0xb211, mp: 0x3212, cure: 0x13, timing: 0x8a },
			quickSlots: [ { slot: 1, kind: 0x46, payload: 0 } ]
		},
		refItemSnapshot: [ { refObjId: 1, typeFlags: 0xec, nativeFields: { useCooldownDuration528: 1500 } } ],
		equipItems: [ { slot: 13, refObjId: 1, body: [ 1, 0, 0, 0, 10, 0 ] } ]
	} );
	g.worldReady();
	g.seed( local );
	g.command( { kind: "mall-open" }, 0, undefined );
	g.receive( { opcode: 15, payload: json( catalog() ) }, 0 );
	const take = () => {
		const view = g.take();
		assert.ok( view, "the gameplay published a view" );
		return view;
	};
	return { g, take, sent };
}

test("automatic potions keep going out while the Item Mall is open, and a purchase does not wait for one", () => {
	const { g, take, sent } = potionFixture();
	g.receive( vitals( 40 ), 1 );
	const potion = sent.at( -1 );
	assert.equal( potion.opcode, 0x75bd, "the potion goes out with the mall open" );
	assert.deepEqual( [ ...potion.payload ], [ 13, 0xec, 0 ] );
	const waiting = take();
	assert.equal( waiting.inventoryPending, true );
	assert.equal( waiting.mallBusy, false, "the mall's buttons stay live" );
	const request = { group: 852, shop: 2, tab: 3, slot: 4, packageId: 100, quantity: 2, points: 5 };
	g.command( { kind: "mall-buy", request }, 2, undefined );
	assert.equal( sent.at( -1 ).payload[0], 24, "the purchase went out behind the use" );
	assert.equal( take().mallBusy, true, "one purchase at a time" );
	assert.throws( () => g.command( { kind: "mall-buy", request }, 3, undefined ), /unavailable/i );
	const used = [ 13, 9, 0, 0xec, 0 ];
	g.receive( { opcode: 0xb5bd, payload: Uint8Array.of( 1, ...used ) }, 4 );
	assert.equal( take().inventory[0].quantity, 9 );
	const bought = delivery();
	bought.items = [ { slot: 13, refObjId: 1, typeFlags: 0xec, name: "Potion", body: [ 1, 0, 0, 0, 11, 0 ] } ];
	g.receive( { opcode: 15, payload: json( bought ) }, 5 );
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 24, 84, 3, 2, 3, 4, 1, 13, 2, 0 ) }, 5 );
	const settled = take();
	assert.equal( settled.inventory[0].quantity, 11 );
	assert.equal( settled.itemMall?.silk, 45 );
	assert.equal( settled.inventoryPending, false );
	assert.equal( settled.mallBusy, false );
	g.dispose();
});

test("mall rejects malformed delivery and sets unsolicited delivery aside without publishing staged changes", () => {
	for (
		const kind of [
			"unsolicited",
			"equipment",
			"truncated",
			"wrong-slot",
			"wrong-quantity",
			"rejection-after-stage"
		]
	) {
		const { owner, request } = fixture();
		if ( kind === "unsolicited" ) {
			// A delivery for a request the client no longer holds (the
			// scene reset retired it, #2864) is set aside: never fatal,
			// and nothing it carries is published.
			owner.receive( 15, json( delivery() ) );
			assert.equal( owner.state().inventory.length, 0 );
			assert.equal( owner.state().itemMall?.silk, 100 );
			continue;
		}
		owner.purchaseMall( request, 1 );
		const next = delivery();
		if ( kind === "equipment" ) {
			next.items[0].slot = 0;
			assert.throws( () => owner.receive( 15, json( next ) ) );
			continue;
		}
		owner.receive( 15, json( next ) );
		const receipt = Uint8Array.of( 1, 24, 84, 3, 2, 3, 4, 1, 13, 2, 0 );
		if ( kind === "wrong-slot" ) receipt[8] = 14;
		if ( kind === "wrong-quantity" ) receipt[9] = 3;
		assert.throws( () =>
			owner.receive(
				0xb06d,
				kind === "rejection-after-stage" ?
					Uint8Array.of( 2, 7 ) :
					kind === "truncated" ?
					receipt.subarray( 0, 10 ) :
					receipt
			)
		);
		assert.equal( owner.state().inventory.length, 0 );
		assert.equal( owner.state().itemMall?.silk, 100 );
	}
});

test("mall rejects duplicate clicks, excessive points and late receipts after timeout", () => {
	const { owner, sent, request } = fixture();
	assert.throws( () => owner.purchaseMall( { ...request, points: 61 }, 1 ) );
	assert.throws( () => owner.purchaseMall( { ...request, quantity: 65535 }, 1 ) );
	assert.equal( sent.length, 1 );
	owner.purchaseMall( request, 1 );
	assert.throws( () => owner.purchaseMall( request, 2 ) );
	assert.throws( () => owner.step( 10001 ), /reconnect/ );
	assert.equal( owner.receive( 15, json( delivery() ) ), false );
	assert.equal( owner.receive( 0xb06d, Uint8Array.of( 1, 0x18 ) ), false );
	assert.throws( () => owner.step( 11000 ), /reconnect/ );
	assert.equal( owner.state().inventory.length, 0 );
	owner.clear();
	assert.equal( owner.state().itemMall, undefined );
});

test("mall catalogue rejects numeric overflow, duplicate identities and escaped artwork paths", () => {
	for (
		const mutate of [
			value => value.silk = -1,
			value => value.points = 4294967296,
			value => value.offers.push( { ...value.offers[0] } ),
			value => value.offers[0].icon = "../../secret",
			value => value.offers[0].icon = "%2e%2e/secret.ddj",
			value => value.offers[0].icon = "item/icon.ddj?redirect=secret",
			value => value.offers[0].currencyMask = 16,
			value => value.offers[0].purchaseLimit = 0
		]
	) {
		const { owner } = fixture();
		owner.openMall( 1 );
		const value = catalog();
		mutate( value );
		assert.throws( () => owner.receive( 15, json( value ) ) );
		assert.equal( owner.state().itemMall?.silk, 100 );
	}
});

for (
	const [code, reason]
		of /** @type {const} */ ([ [ 7, "Make room in your inventory." ], [ 0xd4, "Not enough Activity Honor." ] ])
) {
	test( "mall refusal keeps red notice and dialog after clearing pending: " + reason, () => {
		const game = createGameplay( () => {} );
		game.bootstrap( { inventorySlotCount: 109, equipmentSlotCount: 13 } );
		game.seed( {
			gid: 1,
			refObjId: 1907,
			kind: "local-player",
			name: "Mall tester",
			regionId: 25000,
			x: 0,
			y: 0,
			z: 0,
			heading: 0
		} );
		game.command( { kind: "mall-open" }, 0, undefined );
		game.receive( { opcode: 15, payload: json( catalog() ) }, 1 );
		game.command(
			{
				kind: "mall-buy",
				request: { group: 852, shop: 2, tab: 3, slot: 4, packageId: 100, quantity: 1, points: 0 }
			},
			2,
			undefined
		);
		game.receive( { opcode: 0xb06d, payload: Uint8Array.of( 2, code ) }, 3 );
		const result = game.take();
		assert.equal( result?.itemMall?.pending, false );
		assert.equal( result?.itemMall?.silk, 100 );
		if ( code === 7 ) assert.equal( result?.notices?.at( -1 )?.banner, true );
		assert.equal( result?.notices?.at( -1 )?.colorArgb, 0xffff7070 );
		assert.equal( result?.itemMall?.error, reason );
		game.dispose();
	} );
}

test("a mall purchase confirmed behind a busy window prints the blocked line and sends nothing (6CB5C0)", () => {
	const sent = [];
	const game = createGameplay( frame => sent.push( frame ) );
	game.bootstrap( { inventorySlotCount: 109, equipmentSlotCount: 13 } );
	game.seed( {
		gid: 1,
		refObjId: 1907,
		kind: "local-player",
		name: "Mall tester",
		regionId: 25000,
		x: 0,
		y: 0,
		z: 0,
		heading: 0
	} );
	game.command( { kind: "mall-open" }, 0, undefined );
	game.receive( { opcode: 15, payload: json( catalog() ) }, 1 );
	const request = { group: 852, shop: 2, tab: 3, slot: 4, packageId: 100, quantity: 1, points: 0 };
	// The stall network is one of the windows 67D090 tests.
	game.command( { kind: "stall-network-open", open: true }, 2, undefined );
	game.take();
	const before = sent.length;
	assert.equal( game.command( { kind: "mall-buy", request }, 3, undefined ), null );
	assert.equal( sent.length, before );
	const blocked = game.take();
	assert.equal( blocked?.notices?.at( -1 )?.key, "UIIT_MSG_STRGERR_STORAGE_OPERATION_BLOCKED" );
	assert.notEqual( blocked?.itemMall?.pending, true );
	// Closed again, the same purchase goes out.
	game.command( { kind: "stall-network-open", open: false }, 4, undefined );
	game.command( { kind: "mall-buy", request }, 5, undefined );
	assert.equal( sent.length, before + 1 );
	game.dispose();
});

test("the worker allows the Monkey on starter Silk and refuses the renewal even if the request claims otherwise", () => {
	for ( const starterSilk of [ true, false ] ) {
		const sent = [], owner = createInventory( frame => sent.push( frame ) );
		owner.bootstrap( { inventorySlotCount: 109, equipmentSlotCount: 13 } );
		owner.openMall( 0 );
		const base = catalog();
		const offer = {
			...base.offers[0],
			silk: starterSilk ? 100 : 50,
			currencyMask: 2,
			allowsPoints: false,
			giftSilk: 0,
			purchaseLimit: 1,
			earnedDays: 28,
			starterSilk
		};
		owner.receive( 15, json( { ...base, offers: [], accessOffers: [ offer ] } ) );
		const request = { ...offer, starterSilk: true, quantity: 1, points: 0 };
		const count = sent.length;
		if ( starterSilk ) {
			owner.purchaseMall( request, 1 );
			assert.equal( sent.length, count + 1 );
			continue;
		}
		assert.throws( () => owner.purchaseMall( request, 1 ), /authority/ );
		assert.equal( sent.length, count );
	}
});
