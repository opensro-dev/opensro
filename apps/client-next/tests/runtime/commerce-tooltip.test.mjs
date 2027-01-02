/*
===========================================================================

commerce-tooltip.test.mjs - transaction prices remain attached to offers

Exercise package, buyback and replacement catalog contexts without deriving
gold from an item's reference fields or losing precision through Number.

===========================================================================
*/

import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { commerceTooltip, mallTitle, mallTooltipRows } = await import(
	"../../src/engine/foundation/ui/commerce-tooltip.ts"
);

// Independent translated labels catch accidental raw-symbol output.
/** @type {Record<string, string>} */
const MALL_WORDS = {
	UIIT_STT_ROLL_OF_CLOTH: "ROLL",
	UIIT_STT_SILKMALL_SILK: "SILK",
	UIIT_CTL_SILK_INQUIRY_GET_SILK: "GIFT",
	UIIT_STT_TC_HONOR_POINT: "HONOR",
	UIIT_STT_SILKMALL_P_POINT: "P",
	UIIT_STT_PRICE: "PRICE",
	UIIT_STT_GOLD: "GOLD"
};
/** @param {string} key */
const mallCopy = key => MALL_WORDS[key] ?? key;

/**
 * @param {object} [fields]
 * @returns {any}
 */
function mallOffer( fields = {} ) {
	return { currencyMask: 0, silk: 0, giftSilk: 0, ...fields };
}

// Independent translated labels catch accidental raw-symbol output.
const copy = {
	price: "Price",
	gold: "Gold",
	honor: "Honor point",
	point: " point(s)",
	guildPoint: "Guild point (GP)",
	guildPointUnit: "GP",
	held: "You hold"
};

/*
================
fixture

Only transaction metadata is relevant; item details are a separate owner.
================
*/
function fixture() {
	return {
		localGid: 1,
		inventory: [],
		vitals: [],
		target: 2,
		shop: {
			npc: 2,
			name: "Merchant",
			offers: [ { tab: 0, slot: 0, refObjId: 10, name: "Package", maxStack: 5, price: "9007199254740993" } ],
			buyback: [ { index: 0, id: 3, refObjId: 10, name: "Returned stack", quantity: 50, plus: 0, price: "250" } ]
		}
	};
}

test("package price is exact and occurs once", () => {
	const game = fixture();
	const rows = commerceTooltip( { id: "shop-offer:0" }, game, copy );
	assert.deepEqual( rows.filter( row => row.value.trim() ), [
		{ value: "Price : 9007199254740993 Gold", color: 0xffffffff }
	] );
});

test("buyback uses the whole-entry quote without multiplying its stack", () => {
	assert.equal( commerceTooltip( { id: "shop-buyback:0" }, fixture(), copy ).at( -1 )?.value, "Price : 250 Gold" );
});

test("new offer price replaces the previous context, including free offers", () => {
	const game = fixture();
	assert.match( commerceTooltip( { id: "shop-offer:0" }, game, copy ).at( -1 )?.value ?? "", /9007199254740993/ );
	game.shop = { ...game.shop, offers: [ { ...game.shop.offers[0], price: "0" } ] };
	assert.equal( commerceTooltip( { id: "shop-offer:0" }, game, copy ).at( -1 )?.value, "Price : 0 Gold" );
});

test("unrelated, missing and failed contexts do not invent prices", () => {
	const game = fixture();
	for ( const id of [ "slot:13", "hotbar:0", "shop-offer:99", "shop-buyback:99" ] ) {
		assert.deepEqual( commerceTooltip( { id }, game, copy ), [] );
	}
	assert.deepEqual( commerceTooltip( { id: "shop-offer:0" }, { ...game, shop: undefined }, copy ), [] );
	assert.deepEqual(
		commerceTooltip( { id: "shop-offer:0" }, { ...game, shop: { ...game.shop, error: "Closed" } }, copy ),
		[]
	);
});

test("an honor package prints its points in the native honor row", () => {
	const game = fixture();
	game.shop = { ...game.shop, offers: [ { ...game.shop.offers[0], price: "1500", currency: 32 } ] };
	assert.equal(
		commerceTooltip( { id: "shop-offer:0" }, game, copy ).at( -1 )?.value,
		"Honor point : 1500 point(s)"
	);
});

/*
================
packages priced twice

Issue #593: an honor or guild store good costs gold and honor, or gold and
guild points. 559AF6 walks the payment indexes 0..5 and prints one line for
each the package has: gold (0), guild points (3), honor (5).
================
*/
test("a package priced in two currencies prints every price row in payment order", () => {
	const game = fixture(), base = game.shop.offers[0];
	game.shop = {
		...game.shop,
		offers: [
			{
				...base,
				price: "2700000",
				currency: 1,
				prices: [ { currency: 1, amount: "2700000" }, { currency: 32, amount: "1000" } ]
			},
			{
				...base,
				slot: 1,
				price: "1000000",
				currency: 1,
				prices: [ { currency: 1, amount: "1000000" }, { currency: 8, amount: "20000" } ]
			}
		]
	};
	assert.deepEqual(
		commerceTooltip( { id: "shop-offer:0" }, game, copy ).filter( row => row.value.trim() ).map( row => row.value ),
		[
			"Price : 2700000 Gold",
			"Honor point : 1000 point(s)"
		]
	);
	assert.deepEqual(
		commerceTooltip( { id: "shop-offer:1" }, game, copy ).filter( row => row.value.trim() ).map( row => row.value ),
		[
			"Price : 1000000 Gold",
			"Guild point (GP) : 20000GP"
		]
	);
});

/*
================
mallTooltipRows

The item-mall leg of 5592B0 (pane 0xf): the package price object's
charged-silk and received-silk rows print where their currency bits
are authored; the object's other native rows cannot occur in the
mall catalogue (mask bits 2/4/16 only).
================
*/

test("charged silk prints under the cloth caption", () => {
	assert.deepEqual( mallTooltipRows( mallOffer( { currencyMask: 2, silk: 100 } ), mallCopy ), [
		{ value: " ", color: 0 },
		{ value: "ROLL : 100SILK", color: 0xffffffff }
	] );
});

test("received gift silk prints second, in native order", () => {
	assert.deepEqual(
		mallTooltipRows( mallOffer( { currencyMask: 6, silk: 100, giftSilk: 5 } ), mallCopy ).map( row => row.value ),
		[ " ", "ROLL : 100SILK", "ROLL : 5GIFT" ]
	);
});

test("gift silk alone prints without a charged row", () => {
	assert.deepEqual(
		mallTooltipRows( mallOffer( { currencyMask: 4, giftSilk: 5 } ), mallCopy ).map( row => row.value ),
		[ " ", "ROLL : 5GIFT" ]
	);
});

test("an authored bit prints at zero; points author no price row", () => {
	assert.deepEqual(
		mallTooltipRows( mallOffer( { currencyMask: 2, silk: 0 } ), mallCopy ).map( row => row.value ),
		[ " ", "ROLL : 0SILK" ]
	);
	assert.deepEqual( mallTooltipRows( mallOffer( { currencyMask: 16 } ), mallCopy ), [] );
	assert.deepEqual( mallTooltipRows( mallOffer(), mallCopy ), [] );
});

test("an Honor Shop good prints the shop's gold and honor rows, never silk (owner 2026-12-11)", () => {
	// Gold carries thousands separators as every mall gold price does (owner, 2026-12-12).
	assert.deepEqual(
		mallTooltipRows( mallOffer( { honor: 30, gold: 50000 } ), mallCopy ).map( row => row.value ),
		[ " ", "PRICE : 50,000 GOLD", "HONOR : 30P" ]
	);
	assert.deepEqual(
		mallTooltipRows( mallOffer( { honor: 8, gold: 0 } ), mallCopy ).map( row => row.value ),
		[ " ", "HONOR : 8P" ]
	);
});

test("a Devil's Spirit offer prints its honor price (the #5860 fold)", () => {
	const game = fixture();
	game.shop = { ...game.shop, offers: [ { ...game.shop.offers[0], price: "60", currency: 32 } ] };
	assert.deepEqual(
		commerceTooltip( { id: "shop-offer:0" }, game, copy ).filter( row => row.value.trim() ).map( row => row.value ),
		[ "Honor point : 60 point(s)" ]
	);
});

test("an honor offer prints the Activity Honor balance only when the shop sent one", () => {
	const game = fixture();
	const offer = {
		...game.shop.offers[0],
		price: "400",
		currency: 1,
		prices: [ { currency: 1, amount: "400" }, { currency: 32, amount: "70" } ]
	};
	game.shop = { ...game.shop, offers: [ offer ] };
	const lines = () =>
		commerceTooltip( { id: "shop-offer:0" }, game, copy ).filter( row => row.value.trim() ).map( row => row.value );
	assert.equal( lines().some( line => line.startsWith( "You hold" ) ), false, "natively no balance line" );
	game.shop = { ...game.shop, honorPoints: 120 };
	assert.equal( lines().at( -1 ), "You hold : 120 point(s)" );
});

test("a pack's title names the count it delivers; a single's title is its name", () => {
	assert.equal( mallTitle( "10% damage increase scroll", { count: 11 } ), "10% damage increase scroll (x11)" );
	assert.equal( mallTitle( "10% damage increase scroll", {} ), "10% damage increase scroll" );
});

test("a rental's title names the days it lends; a kept good's title is its name", () => {
	assert.equal( mallTitle( "Arabian dress", { rentDays: 1 } ), "Arabian dress (1 day)" );
	assert.equal( mallTitle( "Arabian dress", { rentDays: 28 } ), "Arabian dress (28 days)" );
	assert.equal( mallTitle( "Arabian dress", {} ), "Arabian dress" );
});

// Type words of the rows below: a Chinese weapon, a ring and a potion.
const SWORD = (3 << 2) | (1 << 5) | (6 << 7) | (2 << 11), RING = (3 << 2) | (1 << 5) | (5 << 7) | (3 << 11);
const POTION = (3 << 2) | (3 << 5) | (1 << 7) | (1 << 11);
// Ten of the sword's 100 points are gone, at 5000 / 100 gold a point.
const SWORD_MAXIMUM = 100, SWORD_LEFT = 90, SWORD_REPAIR = 5000, SWORD_COST = 500;

/*
================
ownItem
================
*/
/**
 * @param {object} [fields]
 * @returns {any}
 */
function ownItem( fields = {} ) {
	return { slot: 13, refObjId: 102, typeFlags: POTION, quantity: 4, magic: [], ...fields };
}

/*
================
ownLine

What the tooltip adds under an own item, or null for nothing.
================
*/
/**
 * @param {object} hover
 * @param {object[]} [saleQuotes]
 */
function ownLine( hover, saleQuotes = [] ) {
	const game = fixture(), shop = /** @type {any} */ ({ ...game.shop, saleQuotes });
	const rows = commerceTooltip(
		/** @type {any} */ ({ id: "slot:13", item: ownItem(), ...hover }),
		{ shop },
		{ ...copy, repair: "Repair" }
	);
	return rows.at( -1 )?.value ?? null;
}

test("an own stack shows what the open shop pays for what is left of it", () => {
	const quote = { slot: 13, refObjId: 102, quantity: 10, price: "9007199254740993" };
	assert.equal( ownLine( {}, [ quote ] ), "Price 36028797018963972" );
	assert.equal( ownLine( { id: "cos-player:13" }, [ quote ] ), "Price 36028797018963972" );
	assert.equal( ownLine( {}, [ { ...quote, price: "0" } ] ), "Price 0" );
});

test("trade goods read the quote of their whole amount", () => {
	const quote = { slot: 13, refObjId: 102, quantity: 4, cosGid: 7, price: "10", totals: [ "10", "19", "28", "36" ] };
	assert.equal( ownLine( { id: "cos-slot:13", cosGid: 7 }, [ quote ] ), "Price 36" );
	assert.equal( ownLine( { id: "cos-slot:13", cosGid: 7, item: ownItem( { quantity: 5 } ) }, [ quote ] ), null );
});

test("an own item without its own quote shows no price", () => {
	const quote = { slot: 13, refObjId: 102, quantity: 4, price: "10" };
	assert.equal( ownLine( {} ), null );
	assert.equal( ownLine( {}, [ { ...quote, refObjId: 103 } ] ), null );
	assert.equal( ownLine( {}, [ { ...quote, slot: 14 } ] ), null );
	assert.equal( ownLine( {}, [ { ...quote, cosGid: 7 } ] ), null );
	assert.equal( ownLine( { id: "cos-slot:13", cosGid: 7 }, [ quote ] ), null );
	assert.equal( ownLine( { id: "storage-slot:13" }, [ quote ] ), null );
});

test("the hammer shows a repair cost where it may repair, else the sale price", () => {
	const quote = { slot: 13, refObjId: 102, quantity: 1, price: "10" };
	const sword = ownItem( {
		typeFlags: SWORD,
		quantity: 1,
		durability: SWORD_LEFT,
		variance: "0",
		tooltip: {
			fields: {
				repairCostB4: SWORD_REPAIR,
				varianceIntMin1c0: SWORD_MAXIMUM,
				varianceIntMax1c4: SWORD_MAXIMUM
			}
		}
	} );
	assert.equal( ownLine( { item: sword, repairing: true }, [ quote ] ), `Repair ${SWORD_COST}` );
	const whole = { ...sword, slot: 6, durability: SWORD_MAXIMUM };
	assert.equal( ownLine( { id: "slot:6", item: whole, repairing: true } ), "Repair 0" );
	assert.equal( ownLine( { item: sword }, [ quote ] ), "Price 10" );
	const ring = ownItem( { typeFlags: RING, quantity: 1 } );
	assert.equal( ownLine( { item: ring, repairing: true }, [ quote ] ), "Price 10" );
	assert.equal( ownLine( { repairing: true }, [ { ...quote, quantity: 4 } ] ), "Price 40" );
});
