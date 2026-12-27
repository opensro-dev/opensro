/*
===========================================================================

trade-receipt-hud.test.mjs - the trade tax card beside the trade windows

A Jangan trader under a 20% fortress tax: the card shows while goods are
bought, sold and sold all at once, and a sale asks the server for the price
its window waits for.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
const { TRADE_RECEIPT_COPY } = await import( "../../src/engine/foundation/ui/trade-receipt.ts" );

// A trader, the transport the goods sit on, the fortress over the trader's
// town, and a trade goods type word (specialty-deal.ts isTradeGoods).
const TRADER = 18;
const TRANSPORT = 7;
const JANGAN = 1;
const TRADE_GOODS_TYPE = 0x46c;
const HELD = 2;
const UNIT_COST = 1000;
const GOODS = {
	slot: 0,
	refObjId: 2001,
	quantity: HELD,
	typeFlags: TRADE_GOODS_TYPE,
	name: "Trade goods",
	tooltip: { fields: { price: UNIT_COST, maxStack: 10 } }
};
const QUOTE = {
	cosGid: TRANSPORT,
	slot: 0,
	refObjId: GOODS.refObjId,
	quantity: HELD,
	price: "880",
	noBuyback: true,
	totals: [ "880", "1760" ],
	prices: [ "1100", "2200" ],
	taxes: [ "220", "440" ]
};
const SALE = TRADE_RECEIPT_COPY.UIIT_PORT_TRADE_RECEIPT_SALE;
const AHEAD = TRADE_RECEIPT_COPY.UIIT_PORT_TRADE_RECEIPT_AHEAD;

/*
================
trader

The open specialty shop with taxed goods on the transport.
================
*/
function trader( shop = {} ) {
	/** @type {any[]} */
	const sent = [];
	const f = uiFixture( command => {
		sent.push( command );
	} );
	let now = 0;
	/** @type {any} */
	let seen = null;
	const step = () => {
		for ( let i = 0; i < 16; i++ ) seen = f.ui.step( f.state, now += 100 ) ?? seen;
	};
	const act = ( id, more = {} ) => {
		f.ui.event( { kind: "activate", id, ...more } );
		step();
	};
	f.state.entities.push( { ...f.state.entities[0], gid: TRADER, refObjId: 2011, kind: "npc", name: "Trader" } );
	Object.assign( f.state.gameplay, {
		target: TRADER,
		targetTaxFortress: JANGAN,
		progression: { level: 40, gold: "10000000" },
		cosRecords: [
			{ gid: TRANSPORT, refObjId: 100, band: 2, hp: 100, mp: 0, status: 28, dead: false, inventory: [ GOODS ] }
		],
		shop: {
			npc: TRADER,
			name: "Trader",
			cosGid: TRANSPORT,
			townTaxes: [ { fortressId: JANGAN, rate: 20 } ],
			offers: [ {
				tab: 0,
				slot: 0,
				refObjId: GOODS.refObjId,
				name: GOODS.name,
				price: "100",
				maxStack: 10,
				items: [ { refObjId: GOODS.refObjId, typeFlags: TRADE_GOODS_TYPE, quantity: 10, name: GOODS.name } ]
			} ],
			saleQuotes: [ QUOTE ],
			...shop
		}
	} );
	step();
	act( "open-window:Shop" );
	const control = id => seen?.controls.find( row => row.id === id );
	return {
		f,
		sent,
		step,
		act,
		control,
		// The goods dropped on the shop's shelf, past the no-buyback warning.
		sell() {
			const [x, y] = control( "shop-offer:0" ).rect;
			f.ui.event( { kind: "drag-end", id: "cos-slot:0", x: x + 4, y: y + 4 } );
			step();
			if ( control( "shop-warning-confirm" ) ) act( "shop-warning-confirm" );
		},
		// The server's answer to a price request: a new quote list.
		answer() {
			f.state.gameplay.shop = { ...f.state.gameplay.shop, saleQuotes: [ { ...QUOTE } ] };
			step();
		},
		asked: () => sent.filter( ( { command } ) => command?.kind === "shop-open" && command.gid === TRADER ).length
	};
}

test("buying trade goods shows the tax that waits at the sale", () => {
	const t = trader();
	assert.ok( !t.f.hasText( AHEAD ) );
	t.act( "shop-offer:0" );
	assert.ok( t.control( "specialty-deal-ok" ) );
	assert.ok( t.f.hasText( AHEAD ) );
	t.f.dispose();
});

test("a sale asks for its price, then shows the sum and the tax", () => {
	const t = trader();
	t.sell();
	assert.ok( t.control( "specialty-deal-ok" ), "the trade window is open" );
	assert.equal( t.asked(), 1 );
	assert.ok( !t.f.hasText( SALE ), "no card from the old price" );
	t.answer();
	assert.ok( t.f.hasText( SALE ) );
	assert.ok( t.f.hasText( "1,760" ), "the window's selling amount" );
	assert.ok( t.f.hasText( "-440" ), "the tax" );
	assert.ok( t.f.hasText( "-240" ), "the loss" );
	t.f.dispose();
});

test("the Sell All question asks for the prices and shows the whole load", () => {
	const t = trader();
	t.act( "cos-allsell" );
	assert.ok( t.control( "cos-allsell-yes" ) );
	assert.equal( t.asked(), 1 );
	assert.ok( t.f.hasText( SALE ) );
	t.act( "cos-allsell-no" );
	assert.ok( !t.f.hasText( SALE ) );
	t.f.dispose();
});

test("no card without a tax, or with the row off", () => {
	const plain = trader( { townTaxes: undefined, saleQuotes: [ { ...QUOTE, prices: undefined, taxes: undefined } ] } );
	plain.act( "cos-allsell" );
	assert.ok( plain.control( "cos-allsell-yes" ) );
	assert.ok( !plain.f.hasText( SALE ) );
	plain.f.dispose();
	const off = trader();
	off.f.ui.event( { kind: "experimental-preferences", value: /** @type {any} */ ({ tradeTaxCard: false }) } );
	off.step();
	off.act( "cos-allsell" );
	assert.ok( off.control( "cos-allsell-yes" ) );
	assert.ok( !off.f.hasText( SALE ) );
	off.f.dispose();
});
