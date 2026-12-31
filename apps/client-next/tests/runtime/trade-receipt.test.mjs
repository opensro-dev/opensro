/*
===========================================================================

trade-receipt.test.mjs - the trade tax card's words and sums

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { cargoSaleReceipt, compactReceipt, goodsSaleReceipt, purchaseReceipt, TRADE_RECEIPT_COPY } = await import(
	"../../src/engine/foundation/ui/trade-receipt.ts"
);
const { shopCatalog } = await import( "../../src/engine/foundation/gameplay/commerce.ts" );

const TRANSPORT = 42;
const JANGAN = 1, HOTAN = 3;
const TOWNS = { [JANGAN]: "Jangan Fortress", [HOTAN]: "Hotan Fortress" };
// The stack the shop quotes, bought at 800 a unit.
const STACK = { slot: 0, refObjId: 2151, quantity: 2, price: 800 };
const TAX = "Jangan Fortress tax, 20%";

/*
================
words
================
*/
function words( here = JANGAN ) {
	return {
		copy: key => TRADE_RECEIPT_COPY[key] ?? "",
		town: fortress => TOWNS[fortress] ?? "",
		here
	};
}

/*
================
shop

A taxed Jangan specialty shop with one quote for two goods, in the frame the
server sends.
================
*/
function shop( quote = {}, rest = {} ) {
	const answer = {
		version: 1,
		npc: 17,
		name: "Trader",
		offers: [],
		cosGid: TRANSPORT,
		townTaxes: [ { fortressId: JANGAN, rate: 20 } ],
		saleQuotes: [ {
			cosGid: TRANSPORT,
			slot: 0,
			refObjId: 2151,
			quantity: 2,
			price: "880",
			noBuyback: true,
			totals: [ "880", "1760" ],
			prices: [ "1100", "2200" ],
			taxes: [ "220", "440" ],
			...quote
		} ],
		...rest
	};
	return shopCatalog( new TextEncoder().encode( JSON.stringify( answer ) ) );
}

const pairs = rows => rows.map( ( { label, value } ) => [ label, value ] );

test("a sale shows its price, the tax and the gold, for the amount typed", () => {
	const receipt = defined( goodsSaleReceipt( shop(), STACK, 2, words() ) );
	assert.deepEqual( pairs( receipt.rows ), [ [ "Sale price", "2,200" ], [ TAX, "-440" ] ] );
	assert.deepEqual( pairs( receipt.result ), [ [ "You get", "1,760" ] ] );
	assert.deepEqual( receipt.notes, [ TRADE_RECEIPT_COPY.UIIT_PORT_TRADE_RECEIPT_HOLDER ] );
	assert.equal( defined( goodsSaleReceipt( shop(), STACK, 1, words() ) ).rows[0].value, "1,100" );
	assert.equal( goodsSaleReceipt( shop(), STACK, 3, words() ), null, "no quote for the amount" );
	for ( const changed of [ { slot: 1 }, { refObjId: 2152 }, { quantity: 1 } ] ) {
		assert.equal( goodsSaleReceipt( shop(), { ...STACK, ...changed }, 1, words() ), null, "another stack" );
	}
});

test("a sale below what the goods cost names the loss", () => {
	const receipt = defined( goodsSaleReceipt( shop(), { ...STACK, price: 1000 }, 2, words() ) );
	assert.deepEqual( pairs( receipt.result ), [ [ "You get", "1,760" ], [ "Loss on this sale", "-240" ] ] );
	assert.equal( receipt.result[1].tone, "bad" );
});

test("what a party shares or adds has its own line, so the card adds up", () => {
	const shared = defined( goodsSaleReceipt( shop( { totals: [ "800", "1600" ] } ), STACK, 2, words() ) );
	assert.deepEqual( pairs( shared.rows )[2], [ "Party share", "-160" ] );
	const added = defined( goodsSaleReceipt( shop( { totals: [ "890", "1780" ] } ), STACK, 2, words() ) );
	assert.deepEqual( pairs( added.rows )[2], [ "Party share", "+20" ] );
});

test("a rate below zero reads as a bonus and names no payee", () => {
	const receipt = defined( goodsSaleReceipt(
		shop( { taxes: [ "-220", "-440" ], totals: [ "1320", "2640" ] }, {
			townTaxes: [ { fortressId: JANGAN, rate: -20 } ]
		} ),
		STACK,
		2,
		words()
	) );
	assert.deepEqual( pairs( receipt.rows )[1], [ "Jangan Fortress bonus, 20%", "+440" ] );
	assert.deepEqual( receipt.notes, [] );
});

test("the short card keeps the tax, the gold and the loss, or the towns", () => {
	const sale = compactReceipt( defined( goodsSaleReceipt( shop(), { ...STACK, price: 1000 }, 2, words() ) ) );
	assert.deepEqual( pairs( sale.rows ), [ [ "Tax, 20%", "-440" ] ] );
	assert.deepEqual( pairs( sale.result ), [ [ "You get", "1,760" ], [ "Loss", "-240" ] ] );
	assert.deepEqual( [ sale.title, sale.notes ], [ "", [] ] );
	const buy = defined( purchaseReceipt( shop(), words() ) ), short = compactReceipt( buy );
	assert.deepEqual( [ short.title, short.rows, short.notes ], [ buy.title, buy.rows, [] ] );
});

test("without a tax neither trade shows a card", () => {
	const plain = shop( { prices: undefined, taxes: undefined }, { townTaxes: undefined } );
	assert.equal( goodsSaleReceipt( plain, STACK, 2, words() ), null );
	assert.equal( purchaseReceipt( plain, words() ), null );
	const none = shop( { taxes: [ "0", "0" ], totals: [ "1100", "2200" ] } );
	assert.equal(
		goodsSaleReceipt( none, STACK, 2, words() ),
		null,
		"a sale without profit"
	);
});

test("Sell All adds every row up, and waits while one has no quote", () => {
	const row = defined( shop().saleQuotes )[0], open = { ...shop(), saleQuotes: [ row, { ...row, slot: 5 } ] };
	const cargo = [
		{ ...STACK, price: 1000 },
		{ ...STACK, slot: 2, quantity: 0 },
		{ ...STACK, slot: 5, price: 1000 }
	];
	const receipt = defined( cargoSaleReceipt( open, cargo, words() ) );
	assert.deepEqual( pairs( receipt.rows ), [ [ "Sale price", "4,400" ], [ TAX, "-880" ] ] );
	assert.deepEqual( pairs( receipt.result ), [ [ "You get", "3,520" ], [ "Loss on this sale", "-480" ] ] );
	// Goods without profit owe nothing under the profit-only rule and name their zero.
	const free = { ...row, slot: 5, totals: [ "900", "1800" ], prices: [ "900", "1800" ], taxes: [ "0", "0" ] };
	const mixed = defined( cargoSaleReceipt( { ...open, saleQuotes: [ row, free ] }, cargo, words() ) );
	assert.deepEqual( pairs( mixed.rows ), [ [ "Sale price", "4,000" ], [ TAX, "-440" ] ] );
	assert.equal( cargoSaleReceipt( shop(), cargo, words() ), null );
	assert.equal( cargoSaleReceipt( open, [], words() ), null );
});

test("buying names every town that taxes the sale, and the tax already paid here", () => {
	const townTaxes = [ { fortressId: JANGAN, rate: 20 }, { fortressId: HOTAN, rate: -5 } ];
	const elsewhere = defined( purchaseReceipt( shop( {}, { townTaxes } ), words( 2 ) ) );
	assert.deepEqual( pairs( elsewhere.rows ), [ [ "Jangan Fortress", "20%" ], [ "Hotan Fortress", "+5%" ] ] );
	assert.equal( elsewhere.notes.length, 2 );
	const here = defined( purchaseReceipt( shop( {}, { townTaxes } ), words( JANGAN ) ) );
	assert.equal( here.notes.at( -1 ), "This price includes 20% tax." );
	const profit = defined( purchaseReceipt( shop( {}, { townTaxes, taxOnProfit: true } ), words( JANGAN ) ) );
	assert.deepEqual( profit.notes, [ TRADE_RECEIPT_COPY.UIIT_PORT_TRADE_RECEIPT_PROFIT ] );
});

test("a shop answer with a broken tax is refused", () => {
	for (
		const quote of [
			{ taxes: undefined },
			{ prices: [ "1100" ] },
			{ taxes: [ "220", "x" ] },
			{ prices: [ "1100", "-1" ] },
			{ totals: undefined }
		]
	) assert.throws( () => shop( quote ), /Invalid sale tax/ );
	for ( const townTaxes of [ {}, [ null ], [ { fortressId: 0, rate: 5 } ], [ { fortressId: 1, rate: 21 } ] ] ) {
		assert.throws( () => shop( {}, { townTaxes } ) );
	}
	const twice = [ { fortressId: 1, rate: 5 }, { fortressId: 1, rate: 5 } ];
	assert.throws( () => shop( {}, { townTaxes: twice } ), /Duplicate town tax/ );
	assert.throws( () => shop( {}, { taxOnProfit: false } ), /Invalid tax rule/ );
});
