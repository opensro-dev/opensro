/*
===========================================================================

mall-honor.test.mjs - the Honor Shop's goods back in the Item Mall

Owner 2026-12-11: the goods the storage keepers' Honor Shops sold go back
to the F10 mall at the shop's price, Activity Honor and gold, with the
honor balance under Bonus Silk in a taller window. These cases pin the
catalogue's honor list, every place the mall prints such an offer's price
or outcome, and the wallet row the window grows for.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { defined } from "../helpers/defined.mjs";
import { offers, renewalMall, state, view } from "../helpers/renewal-mall-fixture.mjs";
const { mallProjection } = await import( "../../src/engine/foundation/gameplay/item-mall-catalog.ts" );
const { mallCurrencyRows, mallPurchaseOutcomeText } = await import(
	"../../src/engine/foundation/ui/item-mall-layout.ts"
);
const {
	mallCompactPrice,
	mallHonorBalanceText,
	mallPriceAmount,
	mallPriceUnitKey
} = await import( "../../src/engine/foundation/ui/mall-honor.ts" );
const { HONOR_WALLET_HELP } = await import( "../../src/engine/foundation/ui/mall-wallet.ts" );
const { renewalMallHeight } = await import( "../../src/engine/foundation/ui/renewal-mall-wallet.ts" );
const { inventoryNotice } = await import( "../../src/engine/foundation/gameplay/inventory-notices.ts" );

// The client's words the honor prices print (the Honor Shop's).
/** @type {Record<string, string>} */
const WORDS = {
	UIIT_STT_TC_HONOR_POINT: "Honor Point",
	UIIT_STT_SILKMALL_P_POINT: "P",
	UIIT_STT_GOLD: "Gold",
	UIIT_STT_SILKMALL_SILK: "Silk"
};
/** @param {string} key */
const copy = key => WORDS[key] ?? key;
// One band of the wallet box's art (mall_charac_textbox's separators at
// 21, 42 and 63 of its 88 rows): the box grows by one for the honor row,
// and the rows then sit a band apart. The fixture's box and buttons.
const BAND = 21;
// An honor card's gold line: from the name's left (x 60) to the count
// line's right (x 190) in ifnewitemmallshopitemslot.
const GOLD_LINE_WIDTH = 130;
const ART_SEPARATORS = [ 21, 42, 63 ];
const INFO_Y = 449;
const BOX = { y: 0, height: 88 };
const BUTTON_Y = 92;
// The server's refusal bytes for a mall purchase (wire opcodes.go): the
// honor or the gold short, and the bare invalid request that once
// answered every honor good (a snapshot's balance read).
const NOT_ENOUGH_HONOR = 0xd4, NOT_ENOUGH_GOLD = 0x0f, INVALID_REQUEST = 0x02;
const ITEM_MOVE_RESPONSE = 0xb06d, REFUSED = 2, COUNTRY = 0;

/*
================
boxSlices

The wallet box's pictures, top to bottom.
================
*/
/** @param {readonly any[]} ops */
function boxSlices( ops ) {
	return ops.filter( op => op.kind === "image" && op.path.endsWith( "mall_charac_textbox.texture" ) );
}

/*
================
boxSeparators

Where the box's drawn art puts its separator lines on screen: each art
separator through the slice that shows it.
================
*/
/** @param {readonly any[]} ops */
function boxSeparators( ops ) {
	return boxSlices( ops ).flatMap( op => {
		const uv = op.uv ?? [ 0, 0, 1, 1 ];
		const first = uv[1] * BOX.height, rows = uv[3] * BOX.height;
		return ART_SEPARATORS.filter( row => row >= first && row < first + rows )
			.map( row => op.rect[1] + (row - first) * op.rect[3] / rows );
	} );
}

/*
================
honorOffer

A pet the Honor Shop sold for 30 Activity Honor and 50000 gold, as the
server lists it in the mall: no silk currency, no points.
================
*/
/** @returns {import("../../src/engine/contracts/item-mall.ts").MallOffer} */
function honorOffer() {
	return {
		...defined( offers( 1 )[0] ),
		name: "Wolf",
		silk: 0,
		currencyMask: 0,
		allowsPoints: false,
		honor: 30,
		gold: 50000
	};
}

/*
================
honorBalance
================
*/
function honorBalance() {
	return { silk: 700, earnedSilk: 25, giftSilk: 20, points: 5, earnedTradable: false, honor: 1234 };
}

/*
================
catalogueRow

One offer as the server's projection writes it.
================
*/
/** @param {Record<string, unknown>} fields */
function catalogueRow( fields ) {
	return {
		group: 852,
		shop: 0,
		tab: 0,
		slot: 0,
		currencyMask: 2,
		packageId: 91000,
		name: "Package",
		description: "",
		icon: "item/example.ddj",
		silk: 5,
		giftSilk: 0,
		allowsPoints: false,
		purchaseLimit: 5,
		itemIds: [ 42 ],
		...fields
	};
}

/*
================
projection
================
*/
/** @param {Record<string, unknown>} fields */
function projection( fields ) {
	return new TextEncoder().encode( JSON.stringify( {
		version: 1,
		tabs: [ { shop: 0, tab: 0, category: "MALL_PET", label: "Pets" } ],
		offers: [ catalogueRow( {} ) ],
		silk: 0,
		earnedSilk: 0,
		giftSilk: 0,
		points: 0,
		...fields
	} ) );
}

test("the catalogue reads the honor goods from their own list, with the buyer's honor", () => {
	const honor = catalogueRow( { slot: 1, packageId: 91001, currencyMask: 0, silk: 0, honor: 30, gold: 50000 } );
	const ticket = catalogueRow( { slot: 2, packageId: 91002, currencyMask: 0, silk: 0, honor: 8 } );
	const { state } = mallProjection( projection( { honorOffers: [ honor, ticket ], honor: 1234 } ) );
	assert.equal( state.honor, 1234 );
	assert.deepEqual( state.offers.map( offer => [ offer.slot, offer.honor, offer.gold ] ), [
		[ 0, undefined, undefined ],
		[ 1, 30, 50000 ],
		[ 2, 8, 0 ]
	] );
	// A server without the goods sends neither: no balance, no honor offer.
	const plain = mallProjection( projection( {} ) ).state;
	assert.equal( plain.honor, undefined );
	assert.equal( plain.offers.length, 1 );
});

test("the catalogue refuses an honor good that could be paid in silk, points or nothing", () => {
	const bad = [
		catalogueRow( { slot: 1, packageId: 91001, currencyMask: 2, silk: 0, honor: 30 } ),
		catalogueRow( { slot: 1, packageId: 91001, currencyMask: 0, silk: 5, honor: 30 } ),
		catalogueRow( { slot: 1, packageId: 91001, currencyMask: 0, silk: 0, allowsPoints: true, honor: 30 } ),
		catalogueRow( { slot: 1, packageId: 91001, currencyMask: 0, silk: 0, honor: 0 } ),
		// The address is the silk offer's own.
		catalogueRow( { slot: 0, currencyMask: 0, silk: 0, honor: 30 } )
	];
	for ( const row of bad ) {
		assert.throws( () => mallProjection( projection( { honorOffers: [ row ] } ) ), JSON.stringify( row ) );
	}
	// And a silk-list row with no currency is no silk offer.
	assert.throws( () => mallProjection( projection( { offers: [ catalogueRow( { currencyMask: 0, silk: 0 } ) ] } ) ) );
});

test("the confirm prints the gold and honor rows times the quantity, then the notice row", () => {
	const layout = mallCurrencyRows( honorOffer(), 2, 0 );
	assert.deepEqual( layout.rows.map( row => [ row.y, row.amount, row.label ] ), [
		[ 102, 100000, "UIIT_STT_GOLD" ],
		[ 124, 60, "UIIT_STT_TC_HONOR_POINT" ]
	] );
	assert.equal( layout.noticeY, 146 );
	assert.ok( layout.noticeY + 14 < layout.height - 40, "the notice clears the buttons" );
	const honorOnly = mallCurrencyRows( { ...honorOffer(), gold: 0 }, 1, 0 );
	assert.deepEqual( honorOnly.rows.map( row => [ row.amount, row.label ] ), [ [ 30, "UIIT_STT_TC_HONOR_POINT" ] ] );
});

test("an honor good's outcome is bound to this character, never account-bound or tradable", () => {
	const mall = { ...state(), earnedSilk: 500, earnedTradable: true };
	const silk = defined( offers( 1 )[0] );
	assert.equal(
		mallPurchaseOutcomeText( mall, [ honorOffer() ], 1, 0, false ),
		"This item will be bound to this character"
	);
	assert.equal(
		mallPurchaseOutcomeText( mall, [ honorOffer(), honorOffer() ], 1, 0, true ),
		"These items will be bound to this character"
	);
	assert.equal(
		mallPurchaseOutcomeText( mall, [ honorOffer(), silk ], 1, 0, true ),
		"Activity Honor goods will be bound to this character"
	);
	// The silk outcome is unchanged: earned silk covers 130, tradable.
	assert.equal(
		mallPurchaseOutcomeText( mall, [ silk ], 1, 0, false ),
		"Paid with Earned Silk: this item will be tradable"
	);
	assert.equal( mallPurchaseOutcomeText( mall, [ silk ], 4, 0, false ), "This item will be account-bound" );
});

test("the classic and compact windows print an honor price, never 0 Silk", () => {
	const silk = defined( offers( 1 )[0] );
	assert.deepEqual( [ mallPriceAmount( honorOffer() ), mallPriceUnitKey( honorOffer() ) ], [
		30,
		"UIIT_STT_SILKMALL_P_POINT"
	] );
	assert.deepEqual( [ mallPriceAmount( silk ), mallPriceUnitKey( silk ) ], [ 130, "UIIT_STT_SILKMALL_SILK" ] );
	assert.equal( mallCompactPrice( honorOffer(), copy ), "Honor Point 30P   50,000 Gold" );
	assert.equal( mallCompactPrice( { ...honorOffer(), gold: 0 }, copy ), "Honor Point 30P" );
	assert.equal( mallCompactPrice( silk, copy ), "Silk 130   Gift 0" );
	assert.equal( mallHonorBalanceText( { honor: 1234 } ), "   Activity Honor 1234" );
	assert.equal( mallHonorBalanceText( {} ), "" );
});

test("the renewal window grows one row under Bonus Silk for the Activity Honor balance", () => {
	assert.equal( renewalMallHeight( undefined ), 600 );
	assert.equal( renewalMallHeight( honorBalance() ), 600 + BAND );
	const mall = renewalMall();
	const plain = view( mall, { strings: WORDS } );
	const tall = view( mall, { strings: WORDS, balance: honorBalance() } );
	const outer = ( ops ) => ops.find( op => op.kind === "frame" && op.rect[0] === 0 && op.rect[1] === 0 ).rect;
	assert.equal( outer( plain )[3], 600 );
	assert.equal( outer( tall )[3], 600 + BAND );
	// The box grows by a band; the buttons under it move as far.
	const box = ( ops ) => {
		const slices = boxSlices( ops ), last = defined( slices.at( -1 ) );
		return {
			rect: [
				slices[0].rect[0],
				slices[0].rect[1],
				slices[0].rect[2],
				last.rect[1] + last.rect[3] - slices[0].rect[1]
			]
		};
	};
	assert.equal( box( plain ).rect[3], BOX.height );
	assert.equal( box( tall ).rect[3], BOX.height + BAND );
	const buySilk = ( ops ) => ops.find( op => op.kind === "button" && op.id.startsWith( "item-mall-renewal-" ) );
	assert.equal( buySilk( plain ).rect[1], INFO_Y + BUTTON_Y );
	assert.equal( buySilk( tall ).rect[1], INFO_Y + BUTTON_Y + BAND );
	// The honor row sits one band under Bonus Silk, its "P" after it, with
	// its own help; no row is drawn without the balance.
	const row = ( ops, value ) => ops.find( op => op.kind === "text" && op.value === value );
	const bonus = defined( row( tall, "20" ) ), honor = defined( row( tall, "1234" ) );
	assert.equal( honor.rect[1] - bonus.rect[1], BAND );
	assert.ok( row( tall, "Activity Honor" ) && row( tall, "P" ) );
	assert.equal( row( plain, "Activity Honor" ), undefined );
	const live = view( mall, { strings: WORDS, balance: { ...honorBalance(), dailyProgress: [ 46, 4, 2 ] } } );
	assert.ok( row( live, "Job +4" ) && row( live, "PvP +2" ) );
	assert.ok( live.some( op => op.kind === "help" && op.text.includes( "Today +46" ) ) );
	const help = tall.find( op => op.kind === "help" && op.id === "item-mall-renewal-wallet-honor" );
	assert.equal( help?.kind === "help" ? help.text : undefined, HONOR_WALLET_HELP );
	assert.match( HONOR_WALLET_HELP, /Activity Honor.*balance.*Job Honor Rank/ );
	// /HONOR is GM tooling: the help never sends a player to it.
	assert.doesNotMatch( HONOR_WALLET_HELP, /\/honor/i );
	assert.ok( honor.rect[1] + honor.rect[3] <= box( tall ).rect[1] + box( tall ).rect[3], "the row stays on the box" );
});

test("the grown wallet box draws a separator between each two of its five lines, its art unstretched", () => {
	const mall = renewalMall();
	const tall = view( mall, { strings: WORDS, balance: honorBalance() } );
	// The name band, then Silk, Earned Silk, Bonus Silk and Activity Honor.
	const centre = ( value ) => {
		const r = defined( tall.find( op => op.kind === "text" && op.value === value ) ).rect;
		return r[1] + r[3] / 2;
	};
	const top = boxSlices( tall )[0].rect[1];
	const lines = [ top, ...[ "700", "25", "20", "1234" ].map( centre ) ];
	const separators = boxSeparators( tall );
	assert.equal( separators.length, lines.length - 1, JSON.stringify( separators ) );
	separators.forEach( ( y, i ) =>
		assert.ok( lines[i] < y && y < lines[i + 1], `line ${y} between ${lines[i]} and ${lines[i + 1]}` )
	);
	for ( const op of boxSlices( tall ) ) {
		assert.equal( op.rect[3], defined( op.uv )[3] * BOX.height, "a slice at the art's scale" );
	}
});

test("the frames and backgrounds that reach the wallet box stretch with it, the rest stay", () => {
	const mall = renewalMall();
	const plain = view( mall, { strings: WORDS } );
	const tall = view( mall, { strings: WORDS, balance: honorBalance() } );
	const walletBottom = INFO_Y + BOX.y + BOX.height;
	const notBox = ( op ) => !(op.kind === "image" && op.path.endsWith( "mall_charac_textbox.texture" ));
	const pictures = ( ops ) =>
		ops.filter( op => (op.kind === "frame" || op.kind === "tile" || op.kind === "image") && notBox( op ) );
	const before = pictures( plain ), after = pictures( tall );
	assert.equal( before.length, after.length );
	let stretched = 0;
	for ( let i = 0; i < before.length; i++ ) {
		const grows = before[i].rect[1] + before[i].rect[3] >= walletBottom;
		stretched += grows ? 1 : 0;
		assert.equal( after[i].rect[3] - before[i].rect[3], grows ? BAND : 0, JSON.stringify( before[i] ) );
	}
	assert.ok( stretched > 1, "the window's frames grow" );
});

test("an honor good's card prints its honor, the P mark and its gold, and no silk coin", () => {
	const mall = renewalMall();
	const goods = [ { ...honorOffer(), badge: "new" }, ...offers( 3 ).slice( 1 ) ];
	const ops = view( mall, { strings: WORDS, state: { ...state(), offers: goods }, balance: honorBalance() } );
	const text = ops.filter( op => op.kind === "text" ).map( op => op.value );
	assert.ok( text.includes( "30" ) && text.includes( "50,000 Gold" ), text.join( "|" ) );
	// Owner 2026-12-12: the count line's 83 px cut "42000000 Gold" to
	// "42000000 G"; the gold line reaches left to the name's edge.
	const gold = ops.find( op => op.kind === "text" && op.value === "50,000 Gold" );
	assert.ok( gold && gold.kind === "text" && gold.rect[2] >= GOLD_LINE_WIDTH, `the gold line ${gold?.rect}` );
	assert.ok( !text.includes( "0" ), "no 0 silk price" );
	// One silk coin for the silk card (the second, badged hot), none for
	// the honor card, beside the wallet's own three (Silk, Earned, Bonus).
	const coins = ops.filter( op => op.kind === "image" && op.path.endsWith( "mall_silk_icon.texture" ) );
	assert.equal( coins.length, 1 + 3 );
});

test("a mall purchase the honor or the gold cannot pay prints the client's own refusal", () => {
	/** @param {number} code */
	const refusal = code => inventoryNotice( ITEM_MOVE_RESPONSE, Uint8Array.of( REFUSED, code ), COUNTRY, true );
	assert.equal( refusal( NOT_ENOUGH_HONOR )?.key, "UIIT_MSG_TC_LACK_HONOR_POINT" );
	assert.equal( refusal( NOT_ENOUGH_GOLD )?.key, "UIIT_MSG_STRGERR_NOT_ENOUGH_GOLD" );
	// Do not claim a balance shortage when the reason is unspecified.
	assert.match( defined( refusal( INVALID_REQUEST )?.text ), /Purchase refused/ );
});

test("access offers keep a single currency, character interval and bound outcome", () => {
	const gold = catalogueRow( { slot: 1, currencyMask: 0, silk: 0, gold: 3801000, allowsPoints: false } );
	const silk = catalogueRow( { slot: 2, silk: 50, earnedDays: 7, purchaseLimit: 1, allowsPoints: false } );
	const monkey = { ...silk, slot: 3, starterSilk: true, silk: 100, earnedDays: 28 };
	const { state } = mallProjection( projection( { accessOffers: [ gold, silk, monkey ] } ) );
	assert.equal( defined( state.offers[3] ).starterSilk, true );
	const ammo = defined( state.offers[1] );
	assert.equal( mallPriceAmount( ammo ), 3801000 );
	assert.equal( defined( state.offers[2] ).earnedDays, 7 );
	for (
		const bad of [
			{ ...gold, starterSilk: true },
			{ ...monkey, starterSilk: 1 },
			{ ...gold, gold: 0 },
			{ ...gold, silk: 4 },
			{ ...silk, allowsPoints: true },
			{
				...silk,
				purchaseLimit: 2
			},
			{ ...silk, gold: 1 }
		]
	) {
		assert.throws( () => mallProjection( projection( { accessOffers: [ bad ] } ) ) );
	}
});

test("a pet's silk copy is account-bound even when earned silk covers it", () => {
	const row = catalogueRow( {
		slot: 1,
		packageId: 91001,
		silk: 500,
		currencyMask: 2,
		allowsPoints: false,
		styleBound: true,
		accountBound: true
	} );
	const { state: read } = mallProjection( projection( { offers: [ catalogueRow( {} ), row ] } ) );
	const pet = defined( read.offers[1] );
	assert.equal( pet.accountBound, true );
	assert.equal( pet.styleBound, undefined );
	assert.equal( pet.silk, 500 );
	const mall = { ...state(), earnedSilk: 1000, earnedTradable: true };
	assert.equal(
		mallPurchaseOutcomeText( mall, [ pet ], 1, 0, false ),
		"Account-bound. Cannot be traded or resold."
	);
	assert.equal(
		mallPurchaseOutcomeText( mall, [ pet, defined( offers( 1 )[0] ) ], 1, 0, true ),
		"Some items are account-bound. Check each before buying."
	);
	assert.throws( () => mallProjection( projection( { offers: [ { ...row, accountBound: 1 } ] } ) ) );
	assert.throws( () => mallProjection( projection( { offers: [ { ...row, silk: 0 } ] } ) ) );
});
