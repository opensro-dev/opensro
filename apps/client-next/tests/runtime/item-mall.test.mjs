/*
===========================================================================

item-mall.test.mjs - mall browsing, stale quotes and purchase confirmation

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { OFF } from "../helpers/experimental-off.mjs";
import { classicUiFixture } from "../helpers/ui-fixture.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createItemMall } = await import( "../../src/engine/runtime/ui/hud/item-mall.ts" );
const {
	mallCurrencyRows,
	mallPurchaseTradable,
	mallPageLayout,
	mallPageNumberPresentation,
	compactMallBagLayout,
	compactMallShopLayout,
	compactMallTabRects,
	mallQuestionLayout,
	mallCategories,
	mallCategoriesLater,
	mallHotTabBadge,
	mallTabCaptionLater,
	mallBadgeMark,
	mallDescription
} = await import(
	"../../src/engine/foundation/ui/item-mall-layout.ts"
);
const { mallProjection } = await import( "../../src/engine/foundation/gameplay/item-mall-catalog.ts" );

/*
================
catalogue
================
*/
function catalogue() {
	const offers = Array.from( { length: 8 }, ( _, slot ) => ({
		group: 852,
		shop: 2,
		tab: 0,
		slot,
		packageId: 20000 + slot,
		name: "Package " + slot,
		description: "Description",
		icon: "item/example.ddj",
		silk: 20,
		giftSilk: 0,
		currencyMask: 22,
		allowsPoints: true,
		purchaseLimit: 5,
		itemIds: [ 100 + slot ]
	}) );
	return {
		tabs: [ { shop: 2, tab: 0, category: "MALL_CONSUME", label: "Consumables" } ],
		offers,
		silk: 100,
		earnedSilk: 0,
		earnedTradable: false,
		giftSilk: 0,
		points: 15,
		pending: false,
		revision: 0
	};
}

test("mall category order preserves the independent wire shop address and six-row pages", () => {
	const mall = createItemMall(), state = catalogue();
	mall.open();
	mall.browse( 0 );
	assert.equal( mall.read( state ).offers.length, 6 );
	assert.equal( mall.read( state ).tabs[0]?.shop, 2 );
	mall.paginate( 1, state.offers.length );
	assert.deepEqual( mall.read( state ).offers.map( row => row.slot ), [ 6, 7 ] );
	mall.browse( 1 );
	assert.equal( mall.read( state ).offers.length, 0 );
	assert.equal( mall.read( state ).page, 0 );
	mall.close();
	assert.equal( mall.read().visible, false );
});

test("isOpen answers what read().visible does through open, close and reset", () => {
	const mall = createItemMall();
	const agree = expected => {
		assert.equal( mall.isOpen(), expected );
		assert.equal( mall.read().visible, expected );
	};
	agree( false );
	mall.open();
	agree( true );
	mall.close();
	agree( false );
	mall.open();
	mall.reset();
	agree( false );
});

test("each rail is one shared table, so reading it allocates nothing", () => {
	// The frame reads a rail every step (the mall model's categories).
	assert.equal( mallCategories(), mallCategories() );
	assert.equal( mallCategoriesLater(), mallCategoriesLater() );
	// The browse rail is the later one, always (#3916).
	const mall = createItemMall();
	assert.equal( mall.read().categories, mallCategoriesLater() );
});

test("compact pages keep action indices and purchase identity aligned through rotation", () => {
	const mall = createItemMall(), state = catalogue();
	mall.open();
	mall.browse( 0 );
	mall.setPageSize( 2 );
	mall.paginate( 2, state.offers.length );
	assert.deepEqual( mall.read( state ).offers.map( row => row.slot ), [ 4, 5 ] );
	mall.choose( mall.read( state ).offers[1] );
	const purchase = mall.purchase( state );
	mall.setPageSize( 3 );
	assert.deepEqual( mall.read( state ).offers.map( row => row.slot ), [ 3, 4, 5 ] );
	assert.deepEqual( mall.purchase( state ), purchase );
	mall.setPageSize( 6 );
	assert.deepEqual( mall.read( state ).offers.map( row => row.slot ), [ 0, 1, 2, 3, 4, 5 ] );
	mall.paginate( 999, state.offers.length );
	assert.deepEqual( mall.read( state ).offers.map( row => row.slot ), [ 6, 7 ] );
	mall.setPageSize( 0 );
	assert.equal( mall.read( state ).pageSize, 6 );
	mall.setPageSize( 2 );
	mall.reset();
	assert.equal( mall.read( state ).pageSize, 6 );
});

test("compact populated pages select Buy, Wear and Basket by displayed index without early dispatch", () => {
	for ( const pageSize of [ 1, 2, 3, 4, 6 ] ) {
		const mall = createItemMall(), initial = catalogue();
		const state = {
			...initial,
			tabs: [ { shop: 2, tab: 1, category: "MALL_AVATAR", label: "Dress" } ],
			offers: initial.offers.map( offer => ({ ...offer, tab: 1 }) )
		};
		mall.open();
		mall.browse( 1 );
		mall.setPageSize( pageSize );
		mall.previewState( { gid: 99, wearable: state.offers.flatMap( offer => offer.itemIds ) } );
		const seen = [];
		for ( let page = 0; page < Math.ceil( state.offers.length / pageSize ); page++ ) {
			mall.paginate( page, state.offers.length );
			const displayed = mall.read( state ).offers;
			for ( let index = 0; index < displayed.length; index++ ) {
				const offer = mall.read( state ).offers[index];
				seen.push( offer.packageId );
				mall.choose( offer );
				assert.equal( mall.read( state ).selected?.packageId, displayed[index].packageId );
				assert.equal( mall.purchase( state )?.slot, displayed[index].slot );
				assert.equal( mall.takeNextPurchase( state ), null, "opening a quote must not queue a purchase" );
				mall.cancel();
				assert.equal( mall.purchase( state ), null );
				assert.equal( mall.takeNextPurchase( state ), null, "cancel must not dispatch" );
				mall.wear( offer, state );
				assert.deepEqual( mall.previewRequest(), displayed[index].itemIds );
				assert.equal( mall.read( state ).worn[0].packageId, displayed[index].packageId );
				mall.askReserve( offer );
				assert.equal( mall.read( state ).question?.offers[0].packageId, displayed[index].packageId );
				assert.equal( mall.takeNextPurchase( state ), null );
				mall.confirmQuestion( state );
				assert.equal( mall.takeNextPurchase( state ), null, "basket confirmation is not a purchase" );
			}
		}
		assert.deepEqual( seen, state.offers.map( offer => offer.packageId ) );
		mall.browse( 6 );
		assert.equal( mall.read( state ).count, state.offers.length );
		mall.askBatch( "worn", state );
		assert.equal( mall.takeNextPurchase( state ), null );
		mall.cancelQuestion();
		assert.equal( mall.takeNextPurchase( state ), null );
		mall.askBatch( "worn", state );
		mall.confirmQuestion( state );
		assert.equal(
			mall.takeNextPurchase( state )?.slot,
			7,
			"only explicit confirmation admits the selected worn offer"
		);
		assert.equal( mall.takeNextPurchase( state ), null, "confirmation dispatches once" );
	}
});

test("compact bag pages keep native cells inside small windows and expose every inventory slot", () => {
	for ( const [width, height] of [ [ 375, 375 ], [ 320, 568 ], [ 667, 375 ], [ 280, 375 ] ] ) {
		const seen = [];
		const options = { width, height, total: 109, equipment: 13, requestedPage: 0 };
		const first = compactMallBagLayout( options );
		for ( let page = 0; page < first.pages; page++ ) {
			const bag = compactMallBagLayout( { ...options, requestedPage: page } );
			for ( const cell of bag.slots ) {
				const [x, y, w, h] = cell.rect;
				assert.deepEqual( [ w, h ], [ 32, 32 ] );
				assert.ok( x >= 0 && x + w <= width );
				assert.ok( y >= 124 && y + h <= height - 56, `${width}x${height} ${cell.rect}` );
				if ( cell.enabled ) seen.push( cell.slot );
			}
		}
		assert.deepEqual( seen, Array.from( { length: 96 }, ( _, i ) => 13 + i ) );
		assert.equal( compactMallBagLayout( { ...options, requestedPage: 999 } ).page, first.pages - 1 );
	}
});

test("secondary compact views preserve catalogue and purchase state and reset on close", () => {
	const mall = createItemMall(), state = catalogue();
	mall.open();
	mall.browse( 0 );
	mall.setPageSize( 2 );
	mall.paginate( 2, state.offers.length );
	const offers = mall.read( state ).offers;
	assert.equal( mall.compactAction( "item-mall-view:bag" ), true );
	assert.equal( mall.read( state ).compactView, "bag" );
	mall.compactAction( "item-mall-bag-slice:2" );
	assert.equal( mall.read( state ).compactBagPage, 2 );
	mall.compactAction( "item-mall-view:preview" );
	assert.equal( mall.read( state ).compactView, "preview" );
	assert.deepEqual( mall.read( state ).offers, offers );
	assert.equal( mall.takeNextPurchase( state ), null );
	assert.equal( mall.compactAction( "item-mall-purchase" ), false );
	mall.close();
	assert.equal( mall.read( state ).compactView, "shop" );
	mall.reset();
	assert.equal( mall.read( state ).compactBagPage, 0 );
});

test("confirmation caps packages and points without changing authoritative balances", () => {
	const mall = createItemMall(), state = catalogue();
	mall.choose( state.offers[0] );
	mall.edit( 50, 100, state );
	assert.equal( mall.read().quantity, 5 );
	assert.equal( mall.read().points, 15 );
	const request = mall.purchase( state );
	assert.equal( request?.quantity, 5 );
	assert.equal( request?.points, 15 );
	assert.equal( state.silk, 100 );
	assert.equal( state.points, 15 );
	assert.equal( mall.purchase( { ...state, pending: true } ), null );
	assert.equal( mall.purchase( { ...state, silk: 84 } ), null );
	assert.equal( mall.purchase( { ...state, points: 14 } ), null );
	assert.equal( mall.purchase( { ...state, offers: [ { ...state.offers[0], silk: 21 } ] } ), null );
	assert.equal( mall.purchase( { ...state, offers: [ { ...state.offers[0], slot: 1 } ] } ), null );
	assert.equal( mall.purchase( { ...state, offers: [ { ...state.offers[0], allowsPoints: false } ] } ), null );
	assert.equal( mall.purchase( { ...state, offers: state.offers.map( row => ({ ...row }) ) } )?.points, 15 );
	mall.cancel();
	assert.equal( mall.purchase( state ), null );
});

test("completion and session reset clear confirmation without retrying it", () => {
	const mall = createItemMall(), state = catalogue();
	mall.open();
	mall.choose( state.offers[0] );
	mall.reserve( state.offers[0] );
	assert.equal( mall.observe( { ...state, revision: 1, pending: true } ), true );
	assert.ok( mall.read().selected );
	assert.equal( mall.observe( { ...state, revision: 2 } ), true );
	assert.equal( mall.read().selected, null );
	mall.browse( 6 );
	assert.equal( mall.read( state ).offers.length, 1 );
	mall.reset();
	mall.browse( 6 );
	assert.equal( mall.read( state ).offers.length, 0 );
	assert.equal( mall.read().visible, false );
});

test("native currency rows retain zero-priced currencies, their distinct window growth, and the notice row", () => {
	const offer = catalogue().offers[0];
	const layout = mallCurrencyRows( offer, 2, 7 );
	assert.equal( layout.height, 241 );
	assert.deepEqual( layout.rows.map( row => [ row.y, row.amount ] ), [ [ 102, 33 ], [ 124, 0 ], [ 146, 7 ] ] );
	assert.equal( mallCurrencyRows( { ...offer, currencyMask: 2 }, 1, 0 ).height, 199 );
	// The port-only outcome line (#4133) takes the row under the last
	// currency row, inside the window the layout grew for it, clear of
	// the buttons the native build sets at height - 40 (#4424).
	assert.equal( layout.noticeY, 168 );
	for ( const mask of [ 2, 4, 6, 16, 18, 20, 22 ] ) {
		const grown = mallCurrencyRows( { ...offer, currencyMask: mask }, 1, 0 );
		const last = grown.rows.at( -1 );
		assert.ok( grown.noticeY > (last?.y ?? 80), `mask ${mask}: the notice sits under the last row` );
		assert.ok( grown.noticeY + 14 < grown.height - 40, `mask ${mask}: the notice clears the buttons` );
	}
});

test("point editor cancels without applying and bounds applied contribution", () => {
	const mall = createItemMall(), state = catalogue();
	mall.choose( state.offers[0] );
	mall.showPoints();
	mall.editPointDraft( 100, state );
	assert.equal( mall.read().pointDraft, 15 );
	mall.closePoints();
	assert.equal( mall.read().points, 0 );
	mall.showPoints();
	assert.equal( mall.read().pointDraft, 0 );
	mall.editPointDraft( 12, state );
	mall.edit( mall.read().quantity, mall.read().pointDraft, state );
	mall.closePoints();
	assert.equal( mall.purchase( state )?.points, 12 );
});

test("reserved list clamps its page after removing the last item", () => {
	const mall = createItemMall(), state = catalogue();
	for ( const offer of state.offers ) mall.reserve( offer );
	mall.browse( 6 );
	mall.paginate( 1, state.offers.length );
	mall.reserve( state.offers[6] );
	mall.reserve( state.offers[7] );
	assert.equal( mall.read( state ).page, 0 );
	assert.equal( mall.read( state ).offers.length, 6 );
	assert.deepEqual( mallPageLayout( [ 15, 522, 385, 26 ], 4, 30 ), {
		first: 4,
		count: 1,
		pages: 5,
		x: 197,
		y: 528,
		width: 20,
		height: 14,
		left: 180,
		right: 234,
		previous: 0,
		next: 8
	} );
});

test("the current page number takes the highlight colour and styled face", () => {
	assert.deepEqual( mallPageNumberPresentation( 2, 2 ), {
		color: [ 1, 0x99 / 255, 0x51 / 255, 1 ],
		fontStyle: 2
	} );
	assert.deepEqual( mallPageNumberPresentation( 1, 2 ), { color: undefined, fontStyle: 0 } );
	assert.deepEqual( mallPageNumberPresentation( 3, 2 ), { color: undefined, fontStyle: 0 } );
});

test("reservation requires confirmation and batch purchases advance once per receipt", () => {
	const mall = createItemMall(), state = catalogue();
	mall.open();
	mall.askReserve( state.offers[0] );
	mall.cancelQuestion();
	mall.browse( 6 );
	assert.equal( mall.read( state ).count, 0 );
	for ( const offer of state.offers.slice( 0, 2 ) ) {
		mall.askReserve( offer );
		mall.confirmQuestion( state );
	}
	mall.askBatch( "basket", state );
	mall.showPoints();
	mall.editPointDraft( 15, state );
	mall.edit( 1, mall.read().pointDraft, state );
	mall.closePoints();
	mall.confirmQuestion( state );
	const first = mall.takeNextPurchase( state );
	assert.equal( first?.slot, 0 );
	assert.equal( first?.points, 15 );
	assert.equal( mall.takeNextPurchase( state ), null );
	mall.askBatch( "basket", state );
	assert.equal( mall.read().question, null );
	mall.choose( state.offers[4] );
	assert.equal( mall.purchase( state ), null );
	mall.observe( { ...state, revision: 1, pending: true } );
	assert.equal( mall.takeNextPurchase( state ), null );
	const receipt = { ...state, revision: 2, silk: 95, points: 0 };
	mall.observe( receipt );
	assert.equal( mall.read( receipt ).count, 1 );
	const second = mall.takeNextPurchase( receipt );
	assert.equal( second?.slot, 1 );
	assert.equal( second?.points, 0 );
	mall.observe( receipt );
	assert.equal( mall.takeNextPurchase( receipt ), null );
	mall.observe( { ...receipt, revision: 3, silk: 75 } );
	assert.equal( mall.read( state ).count, 0 );
	assert.equal( mall.read().batchPending, false );
	assert.equal( mall.takeNextPurchase( state ), null );
});

test("batch preflight rejects insufficient funds and stale quotes before any request", () => {
	const mall = createItemMall(), state = catalogue();
	mall.open();
	for ( const offer of state.offers ) mall.reserve( offer );
	mall.askBatch( "basket", state );
	assert.equal( mall.questionReady( state ), false );
	mall.confirmQuestion( state );
	assert.equal( mall.takeNextPurchase( state ), null );
	mall.cancelQuestion();
	for ( const offer of state.offers.slice( 2 ) ) mall.reserve( offer );
	mall.askBatch( "basket", state );
	assert.equal( mall.questionReady( state ), true );
	const changed = { ...state, offers: state.offers.map( offer => ({ ...offer, silk: 21 }) ) };
	assert.equal( mall.questionReady( changed ), false );
	mall.confirmQuestion( changed );
	assert.equal( mall.takeNextPurchase( changed ), null );
});

test("rejection and closing cancel unsent purchases without retrying the in-flight item", () => {
	for ( const close of [ false, true ] ) {
		const mall = createItemMall(), state = catalogue();
		mall.open();
		for ( const offer of state.offers.slice( 0, 2 ) ) mall.reserve( offer );
		mall.askBatch( "basket", state );
		mall.confirmQuestion( state );
		assert.ok( mall.takeNextPurchase( state ) );
		if ( close ) {
			mall.close();
			mall.open();
		}
		assert.equal( mall.takeNextPurchase( state ), null );
		mall.observe( { ...state, revision: 1, error: close ? undefined : "Rejected" } );
		assert.equal( mall.takeNextPurchase( state ), null );
		assert.equal( mall.read().batchPending, false );
	}
});

/*
================
laterCatalogue

The SRO_MALL_CATEGORIES catalogue's shape (issue #3257, #6102): Alchemy
with its Others tab, the premium tickets marked hot and recommended,
and the HOT shop's three native flag-filter tabs (New item, Best item,
Recommend).
================
*/
function laterCatalogue() {
	const offer = ( shop, tab, slot, packageId, name, badge ) => ({
		group: 852,
		shop,
		tab,
		slot,
		packageId,
		name,
		description: "Description",
		icon: "item/example.ddj",
		silk: 5,
		giftSilk: 0,
		currencyMask: 2,
		allowsPoints: false,
		purchaseLimit: 5,
		itemIds: [ 100 + packageId % 10 ],
		...(badge ? { badge } : {})
	});
	return {
		tabs: [
			{ shop: 0, tab: 0, category: "MALL_ARCHEMY", label: "UIIT_STT_SILKMALL_ARCHEMY_ASTRAL" },
			{ shop: 0, tab: 2, category: "MALL_ARCHEMY", label: "UIIT_STT_SILKMALL_ETC" },
			{ shop: 1, tab: 1, category: "MALL_AVATAR", label: "UIIT_STT_SILKMALL_AVATA_DRESS" },
			{ shop: 4, tab: 0, category: "MALL_PREMIUM", label: "UIIT_STT_SILKMALL_PREMIUM_PREMIUM" },
			{ shop: 4, tab: 1, category: "MALL_PREMIUM", label: "UIIT_STT_SILKMALL_ETC" },
			{ shop: 5, tab: 0, category: "MALL_HOT", label: "UIIT_STT_SILKMALL_UPDATE_ITEM" },
			{ shop: 5, tab: 1, category: "MALL_HOT", label: "UIIT_STT_SILKMALL_BESTSELLER_ITEM" },
			{ shop: 5, tab: 2, category: "MALL_HOT", label: "UILM_STT_DIVISION_RECOMMENDATION" }
		],
		offers: [
			offer( 0, 0, 0, 90002, "Astral Stone" ),
			offer( 0, 2, 0, 90001, "Destruction Rondo", "new" ),
			offer( 1, 1, 0, 90005, "Halloween Attach" ),
			offer( 4, 0, 0, 90003, "Premium Goldtime", "hot" ),
			offer( 4, 1, 0, 90004, "Premium Goldtime Plus", "recommended" )
		],
		silk: 100,
		earnedSilk: 0,
		earnedTradable: false,
		giftSilk: 0,
		points: 0,
		pending: false,
		revision: 0
	};
}

test("the later rail orders Expendables first and the HOT shop before the basket; the native rail table stands for the server opt-out", () => {
	assert.deepEqual(
		mallCategoriesLater().map( category => category.key ),
		[ "MALL_CONSUME", "MALL_AVATAR", "MALL_PET", "MALL_PREMIUM", "MALL_ARCHEMY", "MALL_HOT", "basket" ]
	);
	assert.deepEqual(
		mallCategories().map( category => category.key ),
		[ "hot", "MALL_CONSUME", "MALL_AVATAR", "MALL_PET", "package", "MALL_PREMIUM", "MALL_ARCHEMY", "basket" ]
	);
	// The later captions and the N/H/R marks the offer rows draw.
	assert.equal(
		mallTabCaptionLater( { category: "MALL_HOT", label: "UIIT_STT_SILKMALL_UPDATE_ITEM" }, 0 ),
		"New item"
	);
	assert.equal(
		mallTabCaptionLater( { category: "MALL_HOT", label: "UIIT_STT_SILKMALL_BESTSELLER_ITEM" }, 1 ),
		"Best item"
	);
	assert.equal(
		mallTabCaptionLater( { category: "MALL_HOT", label: "UILM_STT_DIVISION_RECOMMENDATION" }, 2 ),
		"Recommend"
	);
	assert.equal( mallTabCaptionLater( { category: "MALL_HOT", label: "UIIT_STT_SILKMALL_FAVORITE" }, 0 ), undefined );
	assert.equal( mallHotTabBadge( "MALL_HOT", "UIIT_STT_SILKMALL_UPDATE_ITEM" ), "new" );
	assert.equal( mallHotTabBadge( "MALL_HOT", "UIIT_STT_SILKMALL_BESTSELLER_ITEM" ), "hot" );
	assert.equal( mallHotTabBadge( "MALL_HOT", "UILM_STT_DIVISION_RECOMMENDATION" ), "recommended" );
	assert.equal( mallHotTabBadge( "MALL_ARCHEMY", "UIIT_STT_SILKMALL_UPDATE_ITEM" ), undefined );
	assert.equal( mallTabCaptionLater( { category: "MALL_PREMIUM", label: "" }, 0 ), undefined );
	assert.equal( mallTabCaptionLater( { category: "MALL_PREMIUM", label: "" }, 1 ), undefined );
	assert.equal( mallTabCaptionLater( { category: "MALL_PREMIUM", label: "" }, 2 ), undefined );
	assert.equal( mallTabCaptionLater( { category: "MALL_ARCHEMY", label: "" }, 2 ), "Others" );
	assert.equal( mallBadgeMark( "new" )?.letter, "N" );
	assert.equal( mallBadgeMark( "hot" )?.letter, "H" );
	assert.equal( mallBadgeMark( "recommended" )?.letter, "R" );
	assert.equal( mallBadgeMark( undefined ), undefined );
	// Alchemy's subtitle names tabs 0 and 1 as before; tab 2 has none.
	assert.equal( mallDescription( "MALL_ARCHEMY", 0 ), "UIIT_STT_SILKMALL_MAIN_SUB_ARCHEMY_ASTRAL" );
	assert.equal( mallDescription( "MALL_ARCHEMY", 1 ), "UIIT_STT_SILKMALL_MAIN_SUB_ARCHEMY_ATHANASIA" );
	assert.equal( mallDescription( "MALL_ARCHEMY", 2 ), "" );
});

test("the mall browses the HOT shop's native flag-filter tabs and searches across tabs", () => {
	const mall = createItemMall(), state = laterCatalogue();
	mall.open();
	assert.deepEqual(
		mall.read( state ).categories.map( category => category.key ),
		mallCategoriesLater().map( category => category.key )
	);
	// The HOT shop is rail index 5: one server tab per mark, each
	// listing the offers carrying that mark from every shop (#6102).
	mall.browse( 5 );
	const hot = mall.read( state );
	assert.equal( hot.tabs.length, 3 );
	assert.deepEqual( hot.offers.map( offer => offer.name ), [ "Destruction Rondo" ] );
	mall.browse( 5, 1 );
	assert.deepEqual( mall.read( state ).offers.map( offer => offer.name ), [ "Premium Goldtime" ] );
	mall.browse( 5, 2 );
	assert.deepEqual( mall.read( state ).offers.map( offer => offer.name ), [ "Premium Goldtime Plus" ] );
	// Alchemy is rail index 4; the Rondo stands badged in its Others tab.
	mall.browse( 4 );
	assert.deepEqual( mall.read( state ).offers.map( offer => offer.name ), [ "Astral Stone" ] );
	mall.browse( 4, 1 );
	const rondo = mall.read( state ).offers;
	assert.deepEqual( rondo.map( offer => offer.name ), [ "Destruction Rondo" ] );
	assert.equal( rondo[0]?.badge, "new" );
	// The search looks across the whole catalogue, case folded.
	mall.setSearch( "halloween" );
	assert.deepEqual(
		mall.read( state ).offers.map( offer => offer.name ),
		[ "Halloween Attach" ]
	);
	mall.setSearch( "" );
	assert.deepEqual( mall.read( state ).offers.map( offer => offer.name ), [ "Destruction Rondo" ] );
	// The basket is the rail's last entry and still reads.
	mall.browse( 6 );
	mall.reserve( state.offers[0] );
	assert.deepEqual( mall.read( state ).offers.map( offer => offer.name ), [ "Astral Stone" ] );
});

test("the catalogue decoder keeps a known badge and drops an unknown one", () => {
	const offer = ( slot, badge ) => ({
		group: 852,
		shop: 0,
		tab: 0,
		slot,
		currencyMask: 2,
		packageId: 90000 + slot,
		name: "Package " + slot,
		description: "Description",
		icon: "item/example.ddj",
		silk: 5,
		giftSilk: 0,
		allowsPoints: false,
		purchaseLimit: 5,
		itemIds: [ 42 ],
		...(badge === null ? {} : { badge })
	});
	const payload = new TextEncoder().encode( JSON.stringify( {
		version: 1,
		tabs: [ { shop: 0, tab: 0, category: "MALL_ARCHEMY", label: "Astral" } ],
		offers: [ offer( 0, "new" ), offer( 1, "bogus" ), offer( 2, null ) ],
		silk: 0,
		earnedSilk: 0,
		giftSilk: 0,
		points: 0
	} ) );
	const { state } = mallProjection( payload );
	assert.equal( state.offers[0]?.badge, "new" );
	assert.equal( state.offers[1]?.badge, undefined );
	assert.equal( state.offers[2]?.badge, undefined );
});

test("the catalogue decoder keeps a known package gender and drops an unknown one (#4480)", () => {
	const offer = ( slot, gender ) => ({
		group: 852,
		shop: 0,
		tab: 0,
		slot,
		currencyMask: 2,
		packageId: 90000 + slot,
		name: "Package " + slot,
		description: "Description",
		icon: "item/example.ddj",
		silk: 5,
		giftSilk: 0,
		allowsPoints: false,
		purchaseLimit: 5,
		itemIds: [ 42 ],
		...(gender === null ? {} : { gender })
	});
	const payload = new TextEncoder().encode( JSON.stringify( {
		version: 1,
		tabs: [ { shop: 0, tab: 0, category: "MALL_ARCHEMY", label: "Astral" } ],
		offers: [ offer( 0, "male" ), offer( 1, "female" ), offer( 2, "bogus" ), offer( 3, null ) ],
		silk: 0,
		earnedSilk: 0,
		giftSilk: 0,
		points: 0
	} ) );
	const { state } = mallProjection( payload );
	assert.equal( state.offers[0]?.gender, "male" );
	assert.equal( state.offers[1]?.gender, "female" );
	assert.equal( state.offers[2]?.gender, undefined );
	assert.equal( state.offers[3]?.gender, undefined );
});

test("the catalogue decoder keeps a pack's count and drops a single's or a malformed one", () => {
	const offer = ( slot, count ) => ({
		group: 852,
		shop: 0,
		tab: 0,
		slot,
		currencyMask: 2,
		packageId: 90100 + slot,
		name: "Scroll " + slot,
		description: "Description",
		icon: "item/example.ddj",
		silk: 15,
		giftSilk: 0,
		allowsPoints: false,
		purchaseLimit: 5,
		itemIds: [ 42 ],
		...(count === null ? {} : { count })
	});
	const payload = new TextEncoder().encode( JSON.stringify( {
		version: 1,
		tabs: [ { shop: 0, tab: 0, category: "MALL_CONSUME_SCROLL", label: "Scroll" } ],
		offers: [ offer( 0, 11 ), offer( 1, 1 ), offer( 2, "11" ), offer( 3, null ), offer( 4, 2.5 ) ],
		silk: 0,
		earnedSilk: 0,
		giftSilk: 0,
		points: 0
	} ) );
	const { state } = mallProjection( payload );
	assert.deepEqual( state.offers.map( offer => offer.count ), [ 11, undefined, undefined, undefined, undefined ] );
});

test("the lump-buy boxes caption their total row with the total-price line", () => {
	// 528920 sets the total control's text on both boxes that draw a
	// total row: UIIT_MSG_QUESTION_SILKMALL_ZZIM_LUMP_BUY_TOTAL
	// ("Total price"), at 529846 for the worn box and 529BE7 for the
	// basket, on the rect the layouts already draw.
	const basket = mallQuestionLayout( "basket", 3 );
	assert.equal( basket.totalCaption, "UIIT_MSG_QUESTION_SILKMALL_ZZIM_LUMP_BUY_TOTAL" );
	assert.equal( basket.totalY, 74 );
	const worn = mallQuestionLayout( "worn", 3 );
	assert.equal( worn.totalCaption, "UIIT_MSG_QUESTION_SILKMALL_ZZIM_LUMP_BUY_TOTAL" );
	assert.equal( worn.totalY, 152 );
	// The reservation and removal boxes draw no total row.
	assert.equal( mallQuestionLayout( "reserve", 1 ).totalCaption, undefined );
	assert.equal( mallQuestionLayout( "remove", 1 ).totalCaption, undefined );
});

test("the lump-buy boxes grow one band for the outcome line, the other boxes do not (#4424)", () => {
	for ( const kind of /** @type {const} */ ([ "basket", "worn" ]) ) {
		const layout = mallQuestionLayout( kind, 3 );
		assert.equal( layout.noticeY, layout.pointY + 22, `${kind}: the notice takes the row under the points row` );
		assert.ok( layout.noticeY + 14 < layout.buttonY, `${kind}: the notice clears the buttons` );
		assert.ok( layout.buttonY + 22 <= layout.height, `${kind}: the buttons stay inside the window` );
	}
	// No outcome line prints on the reservation and removal boxes; their
	// native heights stand.
	assert.equal( mallQuestionLayout( "reserve", 1 ).height, 203 );
	assert.equal( mallQuestionLayout( "remove", 1 ).height, 183 );
	assert.equal( mallQuestionLayout( "reserve", 1 ).noticeY, 0 );
	assert.equal( mallQuestionLayout( "remove", 1 ).noticeY, 0 );
});

test("Empty clears the reserved list and drops its open buy-all question (#3916)", () => {
	const mall = createItemMall(), state = catalogue();
	mall.open();
	mall.reserve( state.offers[0] );
	mall.reserve( state.offers[1] );
	// The basket is the later rail's last entry.
	mall.browse( 6 );
	assert.equal( mall.read( state ).count, 2 );
	mall.askBatch( "basket", state );
	assert.equal( mall.read( state ).question?.kind, "basket" );
	// The native basket window's second footer button: the list goes,
	// and the question that quoted it goes with it.
	mall.emptyBasket();
	const after = mall.read( state );
	assert.equal( after.count, 0 );
	assert.deepEqual( after.offers, [] );
	assert.equal( after.question, null );
	// Emptying an empty basket is a no-op, and reserving still works.
	mall.emptyBasket();
	mall.reserve( state.offers[0] );
	assert.equal( mall.read( state ).count, 1 );
});

test("the purchase outcome follows what pays (#4133)", () => {
	const state = { ...catalogue(), earnedSilk: 100, earnedTradable: true };
	// Silk only, earned covers it: tradable.
	assert.equal( mallPurchaseTradable( state, 60, 0, 0 ), true );
	// Past the earned balance the granted half pays too: bound.
	assert.equal( mallPurchaseTradable( state, 160, 0, 0 ), false );
	// Gift silk or points in the price: bound.
	assert.equal( mallPurchaseTradable( state, 60, 5, 0 ), false );
	assert.equal( mallPurchaseTradable( state, 60, 0, 5 ), false );
	// A free package has no earned payment behind it: bound.
	assert.equal( mallPurchaseTradable( state, 0, 0, 0 ), false );
	// The shard rule off: everything bound, as native.
	assert.equal( mallPurchaseTradable( { ...state, earnedTradable: false }, 60, 0, 0 ), false );
});

test("Wear works on every avatar tab but the booth, and on any dressable offer (owner 2026-12-11)", () => {
	const mall = createItemMall();
	const DRESS = 23295, BOOTH = 3848;
	mall.previewState( { wearable: [ DRESS ] } );
	const state = {
		...catalogue(),
		tabs: [
			{ shop: 1, tab: 0, category: "MALL_AVATAR", label: "UIIT_STT_SILKMALL_BOOTH" },
			{ shop: 1, tab: 4, category: "MALL_AVATAR", label: "UIIT_STT_SILKMALL_AVATAR_BOARD_CU" },
			{ shop: 5, tab: 1, category: "MALL_HOT", label: "UIIT_STT_SILKMALL_BESTSELLER_ITEM" }
		]
	};
	/** @type {( shop: number, tab: number, itemIds: number[] ) => import("../../src/engine/contracts/item-mall.ts").MallOffer} */
	const offer = ( shop, tab, itemIds ) => ({
		currencyMask: 0,
		group: 0,
		shop,
		tab,
		slot: 0,
		packageId: 0,
		name: "",
		description: "",
		icon: "",
		silk: 0,
		giftSilk: 0,
		allowsPoints: false,
		purchaseLimit: 0,
		itemIds
	});
	assert.equal( mall.wearEnabled( offer( 1, 0, [ BOOTH ] ), state ), false, "the booth tab" );
	assert.equal( mall.wearEnabled( offer( 1, 4, [ BOOTH ] ), state ), true, "a board tab" );
	assert.equal( mall.canWear( offer( 1, 4, [ DRESS ] ), state ), true, "a board dress" );
	assert.equal( mall.canWear( offer( 5, 1, [ DRESS ] ), state ), true, "a HOT Best item dress" );
	assert.equal( mall.wearEnabled( offer( 5, 1, [ BOOTH ] ), state ), false, "a HOT good that is no garment" );
});

test("a board's pages under one label list as one tab selling every page's goods", () => {
	// The avatar import's custom board: three pages of one label, then a
	// tab of its own label (owner 2026-12-12: three "Custom avatars" tabs).
	const board = "UIIT_STT_SILKMALL_AVATAR_BOARD_CU";
	const page = ( tab, label = board ) => ({ shop: 2, tab, category: "MALL_AVATAR", label });
	const initial = catalogue();
	const state = {
		...initial,
		tabs: [ page( 1 ), page( 2 ), page( 3 ), page( 4, "UIIT_STT_SILKMALL_AVATAR_BOARD_EV" ) ],
		offers: initial.offers.map( offer => ({ ...offer, tab: 1 + offer.slot % 4 }) )
	};
	const mall = createItemMall();
	mall.open();
	mall.browse( 1 );
	const custom = mall.read( state );
	assert.deepEqual( custom.tabs.map( tab => tab.label ), [ board, "UIIT_STT_SILKMALL_AVATAR_BOARD_EV" ] );
	assert.deepEqual( custom.offers.map( offer => offer.tab ), [ 1, 2, 3, 1, 2, 3 ] );
	mall.browse( 1, 1 );
	assert.deepEqual( mall.read( state ).offers.map( offer => offer.slot ), [ 3, 7 ] );
});
test("flexible child: mall purchase and point dialogs move independently", t => {
	const f = classicUiFixture();
	t.after( () => f.dispose() );
	Object.assign( f.state.gameplay, { itemMall: catalogue() } );
	let now = 0;
	const step = () => {
		f.ui.step( f.state, now += 100 );
		return f.presented()?.controls ?? [];
	};
	const open = id => {
		f.ui.event( { kind: "activate", id } );
		step();
	};
	const find = id => {
		const c = step().find( c => c.id === id );
		assert.ok( c, id );
		return c;
	};
	f.ui.event( { kind: "experimental-preferences", value: { ...OFF, flexibleGameWindows: true } } );
	step();
	open( "item-mall" );
	const root = find( "item-mall-close" ).rect;
	open( "item-mall-category:0" );
	open( "item-mall-buy:0" );
	const x = find( "item-mall-purchase" ).rect[0];
	f.ui.event( { kind: "drag", id: find( "flex-title:mall-buy" ).id, dx: -23, dy: -12 } );
	assert.equal( find( "item-mall-purchase" ).rect[0], x - 23 );
	open( "item-mall-points" );
	const px = find( "item-mall-points-apply" ).rect[0];
	f.ui.event( { kind: "drag", id: find( "flex-title:mall-points" ).id, dx: 21, dy: -12 } );
	assert.equal( find( "item-mall-points-apply" ).rect[0], px + 21 );
	assert.equal( find( "item-mall-purchase" ).rect[0], x - 23 );
	assert.deepEqual( find( "item-mall-close" ).rect, root );
});

test("no mall click is lost while an item use is on its way", t => {
	/** @type {any[]} */
	const commands = [];
	const f = classicUiFixture( command => {
		if ( command.kind === "gameplay" ) commands.push( command.command );
	} );
	t.after( () => f.dispose() );
	// An automatic potion was sent and is not answered yet.
	Object.assign( f.state.gameplay, { itemMall: catalogue(), inventoryPending: true, mallBusy: false } );
	let now = 0;
	const click = id => {
		f.ui.event( { kind: "activate", id } );
		f.ui.step( f.state, now += 100 );
		return new Set( (f.presented()?.controls ?? []).map( control => control.id ) );
	};
	const sent = kind => commands.filter( command => command.kind === kind ).length;
	f.ui.step( f.state, now );
	click( "item-mall" );
	assert.equal( sent( "mall-open" ), 1 );
	click( "item-mall-category:0" );
	assert.ok( click( "item-mall-reserve:0" ).has( "item-mall-question-confirm" ), "Basket asks" );
	assert.ok(
		!click( "item-mall-question-confirm" ).has( "item-mall-question-confirm" ),
		"the question takes its answer"
	);
	assert.ok( click( "item-mall-buy:0" ).has( "item-mall-purchase" ), "Buy opens the purchase" );
	click( "item-mall-purchase" );
	assert.equal( sent( "mall-buy" ), 1 );
	click( "item-mall-silk-open" );
	click( "item-mall-silk-inquire" );
	assert.equal( sent( "mall-silk-inquire" ), 1 );
});

test("a timed offer without the starter exception still requires Earned Silk", () => {
	const mall = createItemMall(), base = catalogue();
	const offer = { ...base.offers[0], earnedDays: 28, silk: 100, allowsPoints: false, purchaseLimit: 1, giftSilk: 0 };
	const state = { ...base, offers: [ offer ], silk: 700, earnedSilk: 0 };
	mall.open();
	mall.choose( offer );
	assert.match( mall.outcome( state ), /0 \/ 100/ );
	assert.equal( mall.purchase( state, true ), null );
	assert.match( mall.problem(), /100 Earned Silk/ );
	assert.equal( mall.escapeAction(), "item-mall-error-close" );
	mall.dismissProblem();
	assert.ok( mall.purchase( { ...state, earnedSilk: 100 }, true ) );
	assert.equal(
		mall.purchase( { ...state, earnedSilk: 100, offers: [ { ...offer, earnedDays: undefined } ] }, true ),
		null
	);
	mall.close();
	assert.equal( mall.problem(), "" );
});

test("a server refusal opens one dismissible mall error", () => {
	const mall = createItemMall(), base = catalogue();
	mall.open();
	const rejected = { ...base, revision: 10, error: "Not enough Activity Honor." };
	mall.observe( rejected );
	assert.deepEqual( mall.errorBox().lines, [ rejected.error ] );
	mall.dismissProblem();
	mall.observe( rejected );
	assert.equal( mall.problem(), "" );
});

test("basic Monkey accepts starter and mixed wallets while enforcing the current offer", () => {
	const mall = createItemMall(), base = catalogue();
	const offer = {
		...base.offers[0],
		starterSilk: true,
		earnedDays: 28,
		silk: 100,
		allowsPoints: false,
		purchaseLimit: 1,
		giftSilk: 0
	};
	const state = { ...base, offers: [ offer ], silk: 700, earnedSilk: 0 };
	mall.open();
	mall.choose( offer );
	assert.match( mall.outcome( state ), /Character-bound.*Starter Silk.*28d/ );
	assert.ok( mall.purchase( state, true ) );
	assert.ok( mall.purchase( { ...state, silk: 60, earnedSilk: 40 } ) );
	assert.equal( mall.purchase( { ...state, silk: 99 } ), null );
	assert.equal( mall.purchase( { ...state, earnedSilk: 100, offers: [ { ...offer, starterSilk: false } ] } ), null );
	assert.equal( mall.purchase( { ...state, offers: [ { ...offer, availableAt: 4102444800 } ] } ), null );
});

test("a starter Monkey in the basket cannot spend the renewal's earned balance twice", () => {
	const base = catalogue(), mall = createItemMall();
	const timed = { earnedDays: 28, allowsPoints: false, purchaseLimit: 1, giftSilk: 0 };
	const monkey = { ...base.offers[0], ...timed, silk: 100, starterSilk: true };
	const clock = { ...base.offers[1], ...timed, silk: 50 };
	const state = { ...base, offers: [ monkey, clock ], silk: 700, earnedSilk: 50 };
	mall.open();
	mall.reserve( monkey );
	mall.reserve( clock );
	mall.askBatch( "basket", state );
	assert.equal( mall.questionReady( state ), false );
	assert.equal( mall.questionReady( { ...state, earnedSilk: 150 } ), true );
});

test("the phone mall keeps its cards off the pager and its search in reach on every screen", () => {
	const page = ( width, height, tabs = 5, pagerTaken = false ) =>
		compactMallShopLayout( { width, height, tabs, searchable: true, pagerTaken } );
	// Room for all: the search row and the wide tabs stay as they were.
	assert.deepEqual( page( 375, 667 ), {
		search: [ 8, 124, 359, 32 ],
		tabColumns: 2,
		browsingTop: 160,
		productTop: 244,
		columns: 1,
		pageSize: 3
	} );
	// Short: the search stands between the pager's buttons.
	assert.deepEqual( page( 667, 331 ).search, [ 104, 287, 511, 32 ] );
	const sizes = [ [ 320, 568 ], [ 375, 375 ], [ 375, 667 ], [ 667, 375 ], [ 667, 331 ], [ 568, 320 ], [ 480, 320 ], [
		320,
		320
	], [ 320, 308 ] ];
	for ( const [width, height] of sizes ) {
		for ( const tabs of [ 1, 3, 5 ] ) {
			const at = page( width, height, tabs ), name = `${width}x${height}, ${tabs} tabs`, pagerTop = height - 48;
			assert.ok( at.productTop + 108 <= pagerTop, `${name}: a card reaches the pager` );
			assert.ok( at.search, `${name}: no search` );
			const [x, y, w, h] = at.search;
			const inRow = y + h <= at.browsingTop, inPager = y >= pagerTop && x >= 100 && x + w <= width - 52;
			assert.ok( (inRow || inPager) && w >= 160 && y + h <= height, `${name}: search at ${at.search}` );
		}
		// The basket has no tabs, and its own buttons in the pager's row.
		const basket = page( width, height, 0, true );
		assert.ok( basket.productTop + 108 <= height - 48 && (!basket.search || basket.search[1] === 124) );
	}
});

test("the phone mall's tabs share a row by their captions where equal parts would cut one", () => {
	const captions = [ 41, 31, 35, 62, 37 ];
	const row = compactMallTabRects( captions, 320, { tabColumns: 5, browsingTop: 124 } );
	row.forEach( ( [x, y, w, h], i ) => {
		assert.ok( w - 8 >= captions[i], `tab ${i} cuts its caption` );
		assert.deepEqual( [ y, h ], [ 124, 28 ] );
		assert.ok( Math.abs( x + w + 4 - (row[i + 1]?.[0] ?? 316) ) < .001, `tab ${i} ends beside its neighbour` );
	} );
	// Room for all: equal parts, rows of two.
	assert.deepEqual( compactMallTabRects( captions, 320, { tabColumns: 2, browsingTop: 160 } ), [
		[ 8, 160, 150, 28 ],
		[ 162, 160, 150, 28 ],
		[ 8, 188, 150, 28 ],
		[ 162, 188, 150, 28 ],
		[ 8, 216, 150, 28 ]
	] );
	// Too little room even so: equal parts, and the captions end in dots.
	assert.deepEqual( compactMallTabRects( [ 90, 90 ], 160, { tabColumns: 2, browsingTop: 124 } ).map( r => r[2] ), [
		70,
		70
	] );
});
