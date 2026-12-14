/*
===========================================================================

bound-disposal.test.mjs - merchant retirement, inventory locks and account supplies

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { decodeInventoryItem } = await import( "../../src/engine/foundation/gameplay/inventory-item.ts" );
const { merchantCommand, merchantSelection, merchantQuote } = await import(
	"../../src/engine/foundation/ui/merchant.ts"
);
const { disposalWarning, warningBox, warningInput, warningMatches } = await import(
	"../../src/engine/foundation/ui/disposal.ts"
);
const { mallHonorOutcomeText } = await import( "../../src/engine/foundation/ui/mall-honor.ts" );

/** @type {import("../../src/engine/contracts/gameplay.ts").InventoryItem} */
const item = {
	slot: 13,
	refObjId: 3819,
	typeFlags: 0x8ec,
	quantity: 1000,
	plus: 0,
	magic: [],
	durability: 0,
	variance: "0",
	binding: "character"
};
const shop = {
	name: "Merchant",
	npc: 17,
	offers: [],
	saleQuotes: [ {
		slot: 13,
		refObjId: 3819,
		quantity: 1000,
		price: "0",
		noBuyback: true,
		disposal: "18446744073709551615"
	} ]
};

test("a result ticket warns about losing the Gori prize and Enter cannot discard it", () => {
	const ticket = { ...item, typeFlags: 0x176c, quantity: 1 };
	const clerk = { ...shop, saleQuotes: shop.saleQuotes.map( q => ({ ...q, quantity: 1 }) ) };
	const selection = merchantSelection( "sell", 13, clerk, [ ticket ] );
	assert.ok( selection );
	const quote = merchantQuote( selection, { ...clerk, saleQuotes: [ ...clerk.saleQuotes ] }, [ ticket ], "1", "100" );
	assert.ok( quote?.disposal );
	const warning = disposalWarning( selection, quote );
	assert.match( warningBox( warning, false, "", "" ).lines.join( " " ), /Gori/ );
	assert.equal( warningInput( warning, { kind: "key", code: "Enter" }, false ), "consume" );
});

test("a fresh zero quote carries explicit consent only on the confirmed command", () => {
	const selection = merchantSelection( "sell", 13, shop, [ item ] );
	assert.ok( selection );
	assert.equal( merchantQuote( selection, shop, [ item ], "9", "100" )?.valid, false );
	const fresh = { ...shop, saleQuotes: [ ...shop.saleQuotes ] };
	const quote = merchantQuote( selection, fresh, [ item ], "9", "100" );
	assert.ok( quote?.disposal );
	assert.equal( quote.total, 0n );
	assert.equal( quote.valid, true );
	const ordinary = merchantCommand( selection, 9 );
	const confirmed = merchantCommand( selection, 9, quote.disposal );
	assert.equal( ordinary.kind, "shop-sell" );
	assert.equal( confirmed.kind, "shop-sell" );
	assert.equal( ordinary.disposal, undefined );
	assert.equal( confirmed.disposal, shop.saleQuotes[0].disposal );
	const pending = { selection, name: "Potion", quick: false, disposal: quote.disposal, quantity: 9 };
	assert.ok( warningMatches( pending, fresh, item ) );
	assert.ok( !warningMatches( pending, fresh, { ...item, quantity: 999 } ) );
	assert.ok( !warningMatches( pending, fresh, { ...item, binding: "account" } ) );
	assert.ok( !warningMatches( pending, { ...fresh, saleQuotes: [] }, item ) );
	assert.equal( warningInput( pending, { kind: "key", code: "Enter" }, false ), "consume" );
});

test("pet retirement requires typing and a separate affirmative click", () => {
	const selection = merchantSelection( "sell", 13, shop, [ item ] );
	assert.ok( selection );
	const pending = { selection, quick: false, name: "Night Fang", retire: true, disposal: "1", quantity: 1 };
	const yes = /** @type {const} */ ({ kind: "activate", id: "shop-warning-confirm" });
	assert.ok( warningBox( pending, false, "", "" ).yesDisabled );
	assert.equal( warningInput( pending, yes, false ), "consume" );
	for ( const c of "RETIRE" ) warningInput( pending, { kind: "key", code: "Key" + c }, false );
	assert.equal( warningBox( pending, false, "", "" ).yesDisabled, false );
	assert.equal( warningInput( pending, { kind: "key", code: "Enter" }, false ), "consume" );
	assert.equal( warningInput( pending, yes, false ), "accept" );
	assert.equal( warningInput( pending, { kind: "key", code: "Escape" }, false ), "cancel" );
});

test("the same item id carries independent bag and storage ownership", () => {
	/** @type {[number, string | undefined][]} */
	const examples = [
		[ 0, undefined ],
		[ 0x90000000, "resale" ],
		[ 0xb0000000, "foreign" ],
		[ 0x80000000, "character" ],
		[ 0xc0000000, "account" ],
		[
			0xa0000000,
			"foreign"
		]
	];
	for ( const [bits, binding] of examples ) {
		const buf = new Uint8Array( 6 ), v = new DataView( buf.buffer );
		v.setUint32( 0, bits + 3819, true );
		v.setUint16( 4, 1000, true );
		const result = decodeInventoryItem( buf, 0, new Map( [ [ 3819, 0x8ec ] ] ) );
		assert.ok( result.item );
		assert.equal( result.item.binding, binding );
		assert.equal( result.item.refObjId, 3819 );
		assert.equal( result.item.quantity, 1000 );
		assert.equal( result.next, 6 );
	}
});

test("account access follows the server grant mark, never the price alone", () => {
	const offer = {
		currencyMask: 0,
		group: 1,
		shop: 1,
		tab: 1,
		slot: 1,
		packageId: 1,
		name: "HP pack",
		description: "",
		icon: "",
		silk: 0,
		giftSilk: 0,
		allowsPoints: false,
		purchaseLimit: 1,
		itemIds: [ 3819 ],
		gold: 100,
		honor: 0,
		count: 1000
	};
	assert.match( mallHonorOutcomeText( [ { ...offer, accountSupply: true } ], false ) ?? "", /Account-bound/ );
	assert.doesNotMatch( mallHonorOutcomeText( [ offer ], false ) ?? "", /Account-bound/ );
});
