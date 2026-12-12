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
const { warningBox, warningInput, warningMatches } = await import( "../../src/engine/foundation/ui/disposal.ts" );
const { mallHonorOutcomeText } = await import( "../../src/engine/foundation/ui/mall-honor.ts" );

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

test("a fresh zero quote carries explicit consent only on the confirmed command", () => {
	const selection = merchantSelection( "sell", 13, shop, [ item ] );
	assert.equal( merchantQuote( selection, shop, [ item ], "9", "100" ).valid, false );
	const fresh = { ...shop, saleQuotes: [ ...shop.saleQuotes ] };
	const quote = merchantQuote( selection, fresh, [ item ], "9", "100" );
	assert.equal( quote.total, 0n );
	assert.equal( quote.valid, true );
	assert.equal( merchantCommand( selection, 9 ).disposal, undefined );
	assert.equal( merchantCommand( selection, 9, quote.disposal ).disposal, shop.saleQuotes[0].disposal );
	const pending = { selection, disposal: quote.disposal, quantity: 9 };
	assert.ok( warningMatches( pending, fresh, item ) );
	assert.ok( !warningMatches( pending, fresh, { ...item, quantity: 999 } ) );
	assert.ok( !warningMatches( pending, fresh, { ...item, binding: "account" } ) );
	assert.ok( !warningMatches( pending, { ...fresh, saleQuotes: [] }, item ) );
	assert.equal( warningInput( pending, { kind: "key", code: "Enter" }, false ), "consume" );
});

test("pet retirement requires typing and a separate affirmative click", () => {
	const pending = { name: "Night Fang", retire: true, disposal: "1", quantity: 1 };
	const yes = { kind: "activate", id: "shop-warning-confirm" };
	assert.ok( warningBox( pending, false, "", "" ).yesDisabled );
	assert.equal( warningInput( pending, yes, false ), "consume" );
	for ( const c of "RETIRE" ) warningInput( pending, { kind: "key", code: "Key" + c }, false );
	assert.equal( warningBox( pending, false, "", "" ).yesDisabled, false );
	assert.equal( warningInput( pending, { kind: "key", code: "Enter" }, false ), "consume" );
	assert.equal( warningInput( pending, yes, false ), "accept" );
	assert.equal( warningInput( pending, { kind: "key", code: "Escape" }, false ), "cancel" );
});

test("the same item id carries independent bag and storage ownership", () => {
	for (
		const [bits, binding] of [ [ 0, undefined ], [ 0x80000000, "character" ], [ 0xc0000000, "account" ], [
			0xa0000000,
			"foreign"
		] ]
	) {
		const buf = new Uint8Array( 6 ), v = new DataView( buf.buffer );
		v.setUint32( 0, bits + 3819, true );
		v.setUint16( 4, 1000, true );
		const result = decodeInventoryItem( buf, 0, new Map( [ [ 3819, 0x8ec ] ] ) );
		assert.equal( result.item.binding, binding );
		assert.equal( result.item.refObjId, 3819 );
		assert.equal( result.item.quantity, 1000 );
		assert.equal( result.next, 6 );
	}
});

test("account access follows the server grant mark, never the price alone", () => {
	const offer = { gold: 100, honor: 0, count: 1000 };
	assert.match( mallHonorOutcomeText( [ { ...offer, accountSupply: true } ], false ), /Account-bound/ );
	assert.doesNotMatch( mallHonorOutcomeText( [ offer ], false ), /Account-bound/ );
});
