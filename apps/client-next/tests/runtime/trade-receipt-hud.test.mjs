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
import { coverQuestion, enableMovableWindows } from "../helpers/covered-question.mjs";
const { TRADE_RECEIPT_COPY } = await import( "../../src/engine/foundation/ui/trade-receipt.ts" );

// The touch layout reads the pointer when the UI is created.
let touchScreen = false;
globalThis.matchMedia = /** @type {typeof globalThis.matchMedia} */ (
	/** @type {unknown} */ (() => ({ matches: touchScreen, media: "(pointer: coarse)" }))
);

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
	magic: [],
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
// The card's own colour (trade-receipt-card.ts FILL).
const CARD_BLUE = 0.118, CARD_ALPHA = 0.95;
const SALE = TRADE_RECEIPT_COPY.UIIT_PORT_TRADE_RECEIPT_SALE;
const AHEAD = TRADE_RECEIPT_COPY.UIIT_PORT_TRADE_RECEIPT_AHEAD;

/*
================
trader

The open specialty shop with taxed goods on the transport.
================
*/
function trader( shop = {}, [width, height] = [ 1600, 900 ] ) {
	/** @type {any[]} */
	const sent = [];
	const f = uiFixture( command => {
		sent.push( command );
	} );
	Object.assign( f.state, { width, height } );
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
		answer( quote = {} ) {
			f.state.gameplay.shop = { ...f.state.gameplay.shop, saleQuotes: [ { ...QUOTE, ...quote } ] };
			f.state.gameplay.shopCompletionRevision = (f.state.gameplay.shopCompletionRevision ?? 0) + 1;
			step();
		},
		// The card's fill, or undefined while no card is drawn.
		card() {
			const quads = [ ...f.scenes ].reverse().find( scene => scene?.quads )?.quads ?? [];
			const parts = quads.filter( q => q.color?.[3] === CARD_ALPHA && q.color[2] === CARD_BLUE ).map( q =>
				q.rect
			);
			if ( !parts.length ) return undefined;
			const left = Math.min( ...parts.map( r => r[0] ) ), top = Math.min( ...parts.map( r => r[1] ) );
			const right = Math.max( ...parts.map( r => r[0] + r[2] ) ),
				bottom = Math.max( ...parts.map( r => r[1] + r[3] ) );
			return [ left, top, right - left, bottom - top ];
		},
		controls: () => seen?.controls ?? [],
		sold: () => sent.filter( ( { command } ) => command?.kind === "cos-shop-sell" ).length,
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

test("Sell All waits for the fresh prices before it can be confirmed", () => {
	const t = trader();
	t.act( "cos-allsell" );
	assert.equal( t.asked(), 1 );
	assert.equal( t.control( "cos-allsell-yes" )?.disabled, true );
	assert.ok( !t.f.hasText( SALE ), "no amount from before" );
	t.f.ui.event( { kind: "key", code: "Enter" } );
	t.act( "cos-allsell-yes" );
	assert.ok( t.control( "cos-allsell-yes" ), "an early Yes or Enter leaves the question open" );
	assert.equal( t.sold(), 0 );
	t.answer( { totals: [ "800", "1600" ], prices: [ "1000", "2000" ], taxes: [ "200", "400" ] } );
	assert.ok( t.f.hasText( "-400" ), "the new price" );
	assert.ok( !t.control( "cos-allsell-yes" )?.disabled );
	t.act( "cos-allsell-yes" );
	assert.equal( t.sold(), 1 );
	t.f.dispose();
});

test("Sell All can be left while it waits, and goes on when the prices fail", () => {
	const t = trader();
	t.act( "cos-allsell" );
	t.act( "cos-allsell-no" );
	assert.equal( t.control( "cos-allsell-yes" ), undefined );
	t.act( "cos-allsell" );
	t.f.state.gameplay.shopCompletionRevision = 7;
	t.step();
	assert.ok( !t.control( "cos-allsell-yes" )?.disabled );
	t.f.dispose();
});

/*
================
overlaps
================
*/
function overlaps( a, b ) {
	return a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
}

/*
================
checkTrades

Buys, sells and sells all on one screen: the card is on the screen, on no
button of its window, and the window lies over the transport's bag.
================
*/
function checkTrades( screen ) {
	const [width, height] = screen;
	const free = ( t, prefix ) => {
		const controls = t.controls(), own = controls.filter( row => row.id.startsWith( prefix ) );
		assert.ok( own.length );
		const bag = controls.findIndex( row => row.id === "cos-slot:0" );
		assert.ok( controls.indexOf( own[0] ) > bag, "over the transport's bag" );
		const card = t.card();
		if ( width === NO_ROOM && prefix === "specialty-deal-" ) return assert.equal( card, undefined );
		assert.ok( card, prefix );
		for ( const row of own ) {
			// A finger's larger target around the close button may reach past the window.
			if ( touchScreen && row.id.endsWith( "-close" ) ) continue;
			assert.ok( !overlaps( row.rect, card ), row.id );
		}
		assert.ok( card[0] >= 0 && card[1] >= 0 && card[0] + card[2] <= width && card[1] + card[3] <= height );
	};
	const buy = trader( {}, screen );
	buy.act( "shop-offer:0" );
	free( buy, "specialty-deal-" );
	buy.f.dispose();
	const sale = trader( {}, screen );
	sale.sell();
	sale.answer();
	free( sale, "specialty-deal-" );
	sale.f.dispose();
	const all = trader( {}, screen );
	all.act( "cos-allsell" );
	all.answer();
	free( all, "cos-allsell-" );
	all.f.dispose();
}

// Phones on their side and upright, small windows and desktops. The smallest has
// no room beside the trade goods window: no card is drawn on it there.
const NO_ROOM = 480;
const SCREENS = [
	[ 480, 320 ],
	[ 568, 320 ],
	[ 640, 390 ],
	[ 667, 375 ],
	[ 844, 390 ],
	[ 390, 844 ],
	[ 800, 600 ],
	[ 1600, 900 ]
];
for ( const [width, height] of SCREENS ) {
	for ( const touch of [ false, true ] ) {
		test(`the card never covers a button of its own trade at ${width}x${height}, touch ${touch}`, () => {
			touchScreen = touch;
			try {
				checkTrades( [ width, height ] );
			} finally {
				touchScreen = false;
			}
		});
	}
}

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
	assert.equal( off.asked(), 0, "the original question asks nothing" );
	assert.ok( !off.control( "cos-allsell-yes" )?.disabled );
	assert.ok( !off.f.hasText( SALE ) );
	off.f.dispose();
});

test("a costly order yields the invitation buttons without closing the shop", t => {
	const shop = trader();
	t.after( () => shop.f.dispose() );
	enableMovableWindows( shop.f );
	const game = shop.f.state.gameplay;
	game.progression.gold = "2000000000";
	Object.assign( game.shop.offers[0], { price: "100000000", resale: "100" } );
	shop.step();
	shop.act( "shop-offer:0" );
	shop.act( "specialty-deal-ok" );
	coverQuestion( shop.f, shop.step, "shop-warning-confirm" );
	assert.deepEqual( shop.sent.map( c => c.command.kind ), [ "social-consent" ] );
	shop.f.ui.event( { kind: "key", code: "Escape" } );
	shop.step();
	assert.ok( !shop.control( "shop-warning-confirm" ) );
	assert.ok( shop.control( "shop-offer:0" ) );
});

test("hovering the cargo shows what the whole stack sells for", () => {
	const t = trader();
	t.f.ui.event( { kind: "hover", id: "cos-slot:0" } );
	t.step();
	assert.ok( t.f.hasText( "Price 1760" ), "the two goods' total after tax" );
	t.f.ui.event( { kind: "hover", id: null } );
	t.step();
	assert.ok( !t.f.hasText( "Price 1760" ) );
	t.f.dispose();
});

test("an own item shows its sale price only while the shop is open", () => {
	const herb = {
		slot: 13,
		refObjId: 102,
		quantity: 4,
		typeFlags: 0xec,
		plus: 0,
		durability: 0,
		variance: "0",
		magic: [],
		name: "Herb"
	};
	const t = trader( { cosGid: undefined, saleQuotes: [ { slot: 13, refObjId: 102, quantity: 4, price: "12" } ] } );
	t.f.state.gameplay.inventory = [ herb ];
	const hover = () => {
		t.f.ui.event( { kind: "hover", id: null } );
		t.step();
		t.f.ui.event( { kind: "hover", id: "slot:13" } );
		t.step();
	};
	hover();
	assert.ok( t.f.hasText( "Price 48" ), "open" );
	t.act( "panel-close:Shop" );
	t.act( "open-window:Inventory" );
	assert.ok( t.control( "slot:13" ) && !t.control( "shop-offer:0" ), "the bag is open, the shop closed" );
	hover();
	assert.ok( t.f.state.gameplay.shop, "the catalog is retained" );
	assert.ok( !t.f.hasText( "Price 48" ), "closed" );
	t.f.dispose();
});
