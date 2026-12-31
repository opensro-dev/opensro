/*
===========================================================================

merchant.test.mjs - tests for merchant.ts, merchant-branches.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

const {
	merchantSelection,
	merchantQuote,
	merchantPriceRows,
	merchantPriceLabel,
	merchantPage,
	merchantCommand,
	merchantSaleQuantity,
	merchantDropRefusal,
	MERCHANT_NOTICE_CATEGORY
} = await import( sourceFileUrl( "src/engine/foundation/ui/merchant.ts" ).href );
const { constantNativeNotice } = await import(
	sourceFileUrl( "src/engine/foundation/gameplay/native-notice.ts" ).href
);
const offer = ( tab, slot, price = "60" ) => ({ tab, slot, refObjId: 100 + slot, name: "Item", price, maxStack: 50 });
const inventory = [ {
	slot: 13,
	refObjId: 102,
	name: "Item",
	quantity: 4,
	plus: 0,
	durability: 0,
	variance: "0",
	magic: [],
	typeFlags: 0x8ec
} ];
const fixture = () => ({
	npc: 17,
	name: "Merchant",
	tabs: [ { index: 0, labelSymbol: "A" }, { index: 1, labelSymbol: "B" }, { index: 2, labelSymbol: "Empty" } ],
	offers: [ offer( 0, 2 ), offer( 0, 31 ), offer( 1, 0 ) ],
	saleQuotes: [ { slot: 13, refObjId: 102, quantity: 4, price: "20" } ],
	buyback: [ { id: 7, index: 0, refObjId: 102, quantity: 4, plus: 0, name: "Item", price: "80" }, {
		id: 8,
		index: 1,
		refObjId: 103,
		quantity: 1,
		plus: 0,
		name: "Other",
		price: "15"
	} ]
});
test("merchant preserves authored sparse slots and empty tabs through repeated paging", () => {
	const shop = fixture();
	assert.deepEqual( merchantPage( shop, 0, 0 ).tabs, [ 0, 1, 2 ] );
	assert.equal( merchantPage( shop, 0, 1 ).slots[1].item.slot, 31 );
	assert.equal( merchantPage( shop, 0, 0 ).slots[0], undefined );
	assert.equal( merchantPage( shop, 2, 5 ).pages, 1 );
	assert.ok( merchantPage( shop, 2, 5 ).slots.every( s => !s ) );
	fc.assert(
		fc.property(
			fc.array( fc.tuple( fc.integer( { min: 0, max: 3 } ), fc.integer( { min: -20, max: 20 } ) ), {
				maxLength: 100
			} ),
			events => {
				let page = 0;
				for ( const [tab, delta] of events ) {
					const p = merchantPage( shop, tab, page + delta );
					assert.ok( p.page >= 0 && p.page < p.pages );
					for ( const [index, row] of p.slots.entries() ) {
						if ( row ) {
							assert.equal( row.item.slot, p.page * 30 + index );
							assert.equal( row.item.tab, p.tab );
						}
					}
					page = p.page;
				}
			}
		),
		{ seed: 706, numRuns: 200 }
	);
});
test("merchant quantity and decimal gold checks preserve precision and zero-price offers", () => {
	const shop = fixture(), selection = merchantSelection( "buy", 0, shop, inventory );
	for ( const quantity of [ "0", "51", "65536", "-1", "1.5", "1e1", "NaN", "" ] ) {
		assert.equal( merchantQuote( selection, shop, inventory, quantity, "99999" ).valid, false, quantity );
	}
	assert.equal( merchantQuote( selection, shop, inventory, "50", "3000" ).valid, true );
	assert.equal( merchantQuote( selection, shop, inventory, "50", "2999" ).valid, false );
	shop.offers[0].price = "9007199254740993";
	const precise = merchantSelection( "buy", 0, shop, inventory );
	assert.equal( merchantQuote( precise, shop, inventory, "1", "9007199254740993" ).total, 9007199254740993n );
	shop.offers[0].price = "0";
	assert.equal(
		merchantQuote( merchantSelection( "buy", 0, shop, inventory ), shop, inventory, "1", "0" ).valid,
		true
	);
});
test("sale requires the authoritative quote and cannot confirm a replaced inventory item", () => {
	const shop = fixture(), selection = merchantSelection( "sell", 13, shop, inventory );
	assert.equal(
		merchantQuote( selection, shop, inventory, "3", "0" ).valid,
		false,
		"opening a modal must not reuse an earlier quote"
	);
	shop.saleQuotes = [ ...shop.saleQuotes ];
	assert.equal( merchantQuote( selection, shop, inventory, "3", "0" ).total, 60n );
	assert.equal( merchantQuote( selection, shop, inventory, "5", "0" ).valid, false );
	assert.equal( merchantQuote( selection, { ...shop, saleQuotes: [] }, inventory, "1", "0" ).valid, false );
	for (
		const item of [ { ...inventory[0], quantity: 3 }, { ...inventory[0], refObjId: 103 }, {
			...inventory[0],
			magic: [ "123" ]
		} ]
	) assert.equal( merchantQuote( selection, shop, [ item ], "1", "0" ), null );
});
test("empty Magic Cube sells as bag stack 1 (quantity is StoredItemCount)", () => {
	// TID 3/2/3: InventoryItem.quantity is StoredItemCount; an empty cube
	// carries 0 there, but the server quotes and commits Quantity 1.
	const cube = {
		slot: 13,
		refObjId: 35568,
		name: "Magic Cube",
		quantity: 0,
		plus: 0,
		durability: 0,
		variance: "0",
		magic: [],
		typeFlags: 0x9cc
	};
	assert.equal( merchantSaleQuantity( cube ), 1 );
	assert.equal( merchantSaleQuantity( { ...cube, quantity: 7 } ), 0, "non-empty is not sellable" );
	assert.equal( merchantSaleQuantity( inventory[0] ), 4 );
	const shop = {
		...fixture(),
		saleQuotes: [ { slot: 13, refObjId: 35568, quantity: 1, price: "0" } ]
	};
	const selection = merchantSelection( "sell", 13, shop, [ cube ] );
	assert.ok( selection );
	shop.saleQuotes = [ ...shop.saleQuotes ];
	const quote = merchantQuote( selection, shop, [ cube ], "1", "0" );
	assert.equal( quote?.maximum, 1 );
	assert.equal( quote?.valid, true );
	assert.equal( quote?.total, 0n );
	assert.deepEqual( merchantCommand( selection, quote.quantity ), {
		kind: "shop-sell",
		slot: 13,
		quantity: 1
	} );
	const holding = merchantSelection( "sell", 13, shop, [ { ...cube, quantity: 3 } ] );
	shop.saleQuotes = [ ...shop.saleQuotes ];
	assert.equal( merchantQuote( holding, shop, [ { ...cube, quantity: 3 } ], "1", "0" )?.valid, false );
});
test("buyback identity survives ordinal shifts but rejects eviction, repricing and merchant replacement", () => {
	const shop = fixture(), selection = merchantSelection( "buyback", 1, shop, inventory );
	shop.buyback.shift();
	shop.buyback[0].index = 0;
	const q = merchantQuote( selection, shop, inventory, "999", "100" );
	assert.equal( q.valid, true );
	assert.equal( q.quantity, 1 );
	assert.equal( q.total, 15n );
	assert.equal( merchantQuote( selection, { ...shop, npc: 18 }, inventory, "1", "100" ), null );
	shop.buyback[0].price = "16";
	assert.equal( merchantQuote( selection, shop, inventory, "1", "100" ), null );
	shop.buyback = [];
	assert.equal( merchantQuote( selection, shop, inventory, "1", "100" ), null );
});

const { merchantBranches } = await import(
	sourceFileUrl( "src/engine/foundation/gameplay/merchant-branches.ts" ).href
);
test("merchant branches preserve every authored tab without the four-tab truncation", () => {
	const groups = [ {
			Tabs: Array.from(
				{ length: 12 },
				( _, i ) => ({
					GroupID: 850 + Math.floor( i / 3 ),
					GroupLabelSymbol: "SN_GROUP_" + Math.floor( i / 3 )
				})
			)
		} ],
		branches = merchantBranches( groups );
	assert.equal( branches.length, 4 );
	assert.deepEqual( branches.flatMap( b => b.tabs ), Array.from( { length: 12 }, ( _, i ) => i ) );
	const shop = {
		npc: 1,
		name: "Armor",
		tabs: Array.from( { length: 12 }, ( _, i ) => ({ index: i, labelSymbol: "Tab" }) ),
		offers: Array.from( { length: 12 }, ( _, i ) => offer( i, 0 ) )
	};
	for ( const branch of branches ) {
		const p = merchantPage( shop, branch.tabs[0], 0, branch.tabs );
		assert.deepEqual( p.tabs, branch.tabs );
		assert.equal( p.slots[0].item.tab, branch.tabs[0] );
	}
	assert.throws(
		() =>
			merchantBranches( [ {
				Tabs: Array.from( { length: 5 }, () => ({ GroupID: 1, GroupLabelSymbol: "A" }) )
			} ] ),
		/branch tabs/
	);
});

/*
================
cargoQuoteAndContainerIdentity
================
*/
test("cargo quotes use whole-quantity rounding and bind owner and transport", () => {
	const item = { ...inventory[0], slot: 0, quantity: 3, typeFlags: 0xc6c, label: "Victim" };
	const quote = {
		cosGid: 42,
		slot: 0,
		refObjId: item.refObjId,
		quantity: 3,
		price: "75",
		totals: [ "75", "151", "227" ]
	};
	const shop = { ...fixture(), cosGid: 42, saleQuotes: [ quote ] };
	const selection = merchantSelection( "sell", 0, shop, [ item ] );
	assert.ok( selection );
	assert.equal( merchantQuote( selection, shop, [ item ], "2", "0" ).valid, false );
	const refreshed = { ...shop, saleQuotes: [ { ...quote } ] };
	assert.equal( merchantQuote( selection, refreshed, [ item ], "2", "0" ).total, 151n );
	assert.equal( merchantQuote( selection, refreshed, [ item ], "3", "0" ).total, 227n );
	assert.equal( merchantQuote( selection, { ...refreshed, cosGid: 43 }, [ item ], "2", "0" ), null );
	assert.equal( merchantQuote( selection, refreshed, [ { ...item, label: "Other" } ], "2", "0" ), null );
	assert.deepEqual( merchantCommand( selection, 2 ), { kind: "cos-shop-sell", gid: 42, slot: 0, quantity: 2 } );
	const purchase = merchantSelection( "buy", 0, shop, [ item ] );
	assert.deepEqual( merchantCommand( purchase, 3 ), { kind: "cos-shop-buy", gid: 42, slot: 2, tab: 0, quantity: 3 } );
});

/*
================
packages priced twice

Issue #593: the client holds gold, not honor or the guild's points, so a
package priced in gold and another currency is admitted on its gold row
alone; the server refuses a short honor or guild point balance. Gold is the
lowest payment bit, so it is the list's first row and the offer's own price.
================
*/
test("a package priced in gold and honor or guild points checks only its gold row", () => {
	const shop = fixture();
	shop.offers[0] = {
		...shop.offers[0],
		price: "100",
		currency: 1,
		prices: [ { currency: 1, amount: "100" }, { currency: 8, amount: "1000000" } ]
	};
	const selection = merchantSelection( "buy", 0, shop, inventory );
	const quote = merchantQuote( selection, shop, inventory, "2", "200" );
	assert.equal( quote.total, 200n, "the total is the gold row times the quantity" );
	assert.equal( quote.valid, true, "a million guild points are not the client's to check" );
	assert.equal( merchantQuote( selection, shop, inventory, "2", "199" ).valid, false, "gold short" );
});

/*
================
honor offers

The Devil's Spirit goods price in honor since the #5860 fold (they were
token offers, #3456 step 3b): honor is not a balance this client holds,
so the quote never checks gold; the server refuses a short honor
balance itself.
================
*/
test("an honor offer never checks a client-held balance", () => {
	const shop = fixture();
	shop.offers[0] = { ...shop.offers[0], price: "60", currency: 32 };
	const selection = merchantSelection( "buy", 0, shop, inventory );
	assert.equal( merchantQuote( selection, shop, inventory, "1", "0" ).valid, true, "no gold held" );
	assert.equal( merchantQuote( selection, shop, inventory, "1", "1000000" ).valid, true, "gold is not the price" );
	assert.equal( merchantQuote( selection, shop, inventory, "0", "0" ).valid, false, "no quantity" );
});

/*
================
honor offers

Port-only (SRO_ACTIVITY_HONOR): an offer with an honor row is checked
against the Activity Honor balance the shop sent; natively no balance is
sent and the server alone refuses a short one.
================
*/
test("an honor offer checks the shop's honor balance when one is sent", () => {
	const shop = fixture();
	shop.offers[0] = {
		...shop.offers[0],
		price: "100",
		currency: 1,
		prices: [ { currency: 1, amount: "100" }, { currency: 32, amount: "70" } ]
	};
	const selection = merchantSelection( "buy", 0, shop, inventory );
	assert.equal( merchantQuote( selection, shop, inventory, "2", "200" ).valid, true, "natively the server decides" );
	assert.equal( merchantQuote( selection, { ...shop, honorPoints: 140 }, inventory, "2", "200" ).valid, true );
	assert.equal(
		merchantQuote( selection, { ...shop, honorPoints: 139 }, inventory, "2", "200" ).valid,
		false,
		"honor short"
	);
	assert.equal(
		merchantQuote( selection, { ...shop, honorPoints: 140 }, inventory, "2", "199" ).valid,
		false,
		"gold short"
	);
});

test("an honor-only offer checks the same balance (the #5860 Devil's Spirit goods)", () => {
	const shop = fixture();
	shop.offers[0] = { ...shop.offers[0], price: "60", currency: 32, prices: undefined };
	const selection = merchantSelection( "buy", 0, shop, inventory );
	assert.equal( merchantQuote( selection, shop, inventory, "1", "0" ).valid, true, "natively the server decides" );
	assert.equal( merchantQuote( selection, { ...shop, honorPoints: 60 }, inventory, "1", "0" ).valid, true );
	assert.equal(
		merchantQuote( selection, { ...shop, honorPoints: 59 }, inventory, "1", "0" ).valid,
		false,
		"honor short"
	);
});

/*
================
merchantDropRefusalLines

5B2630: a worn item is refused with {1, 0x3F} at any store; a bag item is
refused with {1, 0x3B} only while the store trades a transport's goods;
a COS bag row (not the player's inventory) is never judged here.
================
*/
test("the store refuses a worn item, and a bag item during a transport trade", () => {
	const line = drop => {
		const code = merchantDropRefusal( drop );
		return code === null ? null : constantNativeNotice( MERCHANT_NOTICE_CATEGORY, code )?.key;
	};
	for ( const transportTrade of [ false, true ] ) {
		for ( const slot of [ 0, 6, 12 ] ) {
			assert.equal(
				line( { fromInventory: true, slot, transportTrade } ),
				"UIIT_MSG_STRGERR_CANT_SELL_EQUIPED_ITEM",
				`worn ${slot}`
			);
		}
		assert.equal(
			line( { fromInventory: true, slot: 13, transportTrade } ),
			transportTrade ? "UIIT_MSG_STRGERR_CANNOT_DEAL_AT_SHOP" : null
		);
		assert.equal( line( { fromInventory: false, slot: 3, transportTrade } ), null, "COS bag row" );
	}
});

test("a gold-and-honor package prices one confirm row per currency; a single price keeps one row", () => {
	const dual = {
		tab: 0,
		slot: 0,
		refObjId: 1,
		name: "Seal",
		price: "27000000",
		currency: 1,
		prices: [ { currency: 1, amount: "27000000" }, { currency: 32, amount: "1000" } ],
		maxStack: 5
	};
	assert.deepEqual( merchantPriceRows( dual, 2, 54000000n, true ), [
		{ currency: 1, amount: 54000000n },
		{ currency: 32, amount: 2000n }
	] );
	assert.deepEqual( merchantPriceRows( { ...dual, prices: undefined }, 1, 27000000n, true ), [ {
		currency: 1,
		amount: 27000000n
	} ] );
	assert.deepEqual( merchantPriceRows( { ...dual, currency: 32, prices: undefined }, 3, 3000n, true ), [
		{ currency: 32, amount: 3000n }
	] );
	assert.deepEqual( merchantPriceRows( dual, 1, null, true ), [] );
	// Activity Honor off: the native confirm, one row of the quoted total in gold.
	assert.deepEqual( merchantPriceRows( dual, 2, 54000000n, false ), [ { currency: 1, amount: 54000000n } ] );
	assert.deepEqual( merchantPriceRows( { ...dual, currency: 32, prices: undefined }, 3, 3000n, false ), [
		{ currency: 1, amount: 3000n }
	] );
	assert.deepEqual( merchantPriceRows( dual, 1, null, false ), [] );
	assert.equal( merchantPriceLabel( 1, "Gold" ), "Gold" );
	assert.equal( merchantPriceLabel( 32, "Gold" ), "HP" );
});

test("bulk gold warning covers exact thresholds, Ctrl-click, stale bills and multi-stack trade", async () => {
	const { purchaseWarning, purchaseCurrent, quickPurchase, warningBox, warningInput } = await import(
		"../../src/engine/foundation/ui/disposal.ts"
	);
	const shop = fixture(), item = Object.assign( shop.offers[0], { price: "2000000", resale: "400000" } );
	const state = gold => ({
		revision: 1,
		localGid: 1,
		pose: null,
		authoritativePose: null,
		pendingMoves: 0,
		acknowledgedMove: 0,
		targetPending: 0,
		inventoryPending: false,
		mallBusy: false,
		inventory,
		vitals: [],
		casts: [],
		error: null,
		shop,
		progression: { gold, masteries: [] },
		target: shop.npc
	});
	let game = state( "20000000" );
	const selection = merchantSelection( "buy", 0, shop, inventory );
	assert.equal( purchaseWarning( selection, 4, game ), null );
	const bill = purchaseWarning( selection, 5, game );
	assert.ok( bill );
	assert.equal( purchaseCurrent( bill, game, 5 ), true );
	assert.deepEqual( warningBox( bill, false, "", "" ).lines, [
		"Item x 5",
		"Cost: 10,000,000 gold",
		"Gold left: 10,000,000",
		"NPC resale: 2,000,000 gold"
	] );
	assert.equal( warningInput( bill, { kind: "key", code: "Enter" }, false ), "consume" );
	game = state( "1000000000" );
	assert.equal( purchaseCurrent( bill, game, 5 ), false );
	assert.equal( purchaseWarning( selection, 49, game ), null );
	const quick = quickPurchase( game, 0 );
	assert.ok( quick?.warning );
	assert.equal( quick.warning.quantity, 50 );
	assert.equal( quick.command, undefined );
	item.resale = "0";
	assert.equal( purchaseCurrent( quick.warning, game, 50 ), false );
	item.resale = "variable";
	const cargo = purchaseWarning( merchantSelection( "buy", 0, shop, inventory ), 100, game, true );
	assert.ok( cargo );
	assert.equal( purchaseCurrent( cargo, game, 100 ), true );
	assert.equal( purchaseCurrent( cargo, game, 99 ), false );
	Reflect.deleteProperty( item, "resale" );
	assert.ok( quickPurchase( game, 0 )?.command );
});
