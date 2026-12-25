/*
===========================================================================

renewal-mall.test.mjs - the later client's renewal Item Mall window

The renewal window (port-only, Experimental "Renewal Item Mall") is the
later client's CIFNewItemMall built from its published layouts. These
tests pin the catalogue decoder, the browsing state it adds to the mall
owner (the later rail, the badged main page, the card popup, the ten-card
page) and the view's draw operations: which action each control sends,
when a control is disabled, and that every repeated child stays inside
the authored parent it repeats in.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { defined } from "../helpers/defined.mjs";
import { LATER, control, catalogueFile, offers, state, view, renewalMall } from "../helpers/renewal-mall-fixture.mjs";
const { createItemMall } = await import( "../../src/engine/runtime/ui/hud/item-mall.ts" );
const { mallCategoriesLater } = await import( "../../src/engine/foundation/ui/item-mall-layout.ts" );
const { silkWalletHelp } = await import( "../../src/engine/foundation/ui/mall-wallet.ts" );
const {
	decodeRenewalMall,
	optionalRenewalMall,
	renewalGoodsCells,
	renewalGoodsRect,
	renewalMallOrigin,
	renewalNameLayout,
	renewalPopupRect,
	renewalRailRows,
	renewalRailSubTitle,
	renewalRailSubTitleFit,
	RENEWAL_GOODS_AREA,
	RENEWAL_GOODS_PER_PAGE,
	renewalPagerRects,
	RENEWAL_MALL_HEIGHT,
	RENEWAL_MALL_WIDTH
} = await import( "../../src/engine/foundation/ui/renewal-mall.ts" );
const { renewalMallPictures, renewalMallView } = await import( "../../src/engine/runtime/ui/hud/renewal-mall-view.ts" );

const buttons = ops => ops.filter( op => op.kind === "button" );
const button = ( ops, id ) => buttons( ops ).find( op => op.id === id );
const inside = ( outer, inner ) =>
	inner[0] >= outer[0] && inner[1] >= outer[1] &&
	inner[0] + inner[2] <= outer[0] + outer[2] && inner[1] + inner[3] <= outer[1] + outer[3];

test("a catalogue missing a control the view draws is refused by name, and the HUD keeps the classic mall", () => {
	// The import that shipped without the card's icon slot (its own
	// NewShopSlotIconForPackage section) failed the whole game load.
	const file = catalogueFile();
	file.sections.itemSlot = file.sections.itemSlot.filter( row => row.name !== "GDR_RENEWAL_SHOP_SLOT_ICON" );
	assert.throws(
		() => decodeRenewalMall( file ),
		/Incomplete renewal mall catalogue: no GDR_RENEWAL_SHOP_SLOT_ICON/
	);
	const warn = console.warn;
	const warned = [];
	console.warn = ( ...args ) => warned.push( args );
	try {
		assert.equal( optionalRenewalMall( file ), null );
		assert.equal( optionalRenewalMall( { format: "something-else" } ), null );
		assert.equal( optionalRenewalMall( null ), null );
	} finally {
		console.warn = warn;
	}
	assert.equal( warned.length, 2 );
	assert.notEqual( optionalRenewalMall( catalogueFile() ), null );
});

test("a card name keeps two lines in its 26-pixel box, the rest joined onto the second", () => {
	// The live build allowed one line: the font's full line (over 13 px)
	// fitted the 26 px box once, so "Magic stone of Astral(Lvl.1)" lost the
	// part that tells the stones apart.
	const two = renewalNameLayout( [ "Magic stone of", "Astral(Lvl.1)" ], 26 );
	assert.deepEqual( two.lines, [ "Magic stone of", "Astral(Lvl.1)" ] );
	assert.equal( two.pitch, 13 );
	assert.deepEqual( renewalNameLayout( [ "Cat Summon Scroll" ], 26 ).lines, [ "Cat Summon Scroll" ] );
	assert.deepEqual(
		renewalNameLayout( [ "A very long", "premium name", "that goes on" ], 26 ).lines,
		[ "A very long", "premium name that goes on" ]
	);
	assert.deepEqual( renewalNameLayout( [], 26 ).lines, [] );
});

test("an absent catalogue decodes to null, a foreign one throws", () => {
	assert.equal( decodeRenewalMall( null ), null );
	assert.equal( decodeRenewalMall( undefined ), null );
	assert.throws( () => decodeRenewalMall( { format: "something-else", sections: {} } ), /Invalid renewal mall/ );
	const file = catalogueFile();
	file.sections.window[1].texture = "https://example.invalid/x.texture";
	assert.throws( () => decodeRenewalMall( file ), /Foreign renewal mall texture/ );
	const missing = catalogueFile();
	delete /** @type {Record<string, unknown>} */ (missing.sections).myInfo;
	assert.throws( () => decodeRenewalMall( missing ), /Missing renewal mall section myInfo/ );
});

test("the decoder keys controls by name and keeps the later strings", () => {
	const data = defined( decodeRenewalMall( catalogueFile() ) );
	assert.deepEqual( data.window.GDR_RENEWAL_ITEM_MALL_MID_BG.rect, [ 137, 72, 424, 519 ] );
	assert.equal( data.window.GDR_RENEWAL_ITEM_MALL_LEFT_FRAME.frame, true );
	assert.equal( data.strings.UIIT_CTL_SILKMALL_INIT_ITEM, "Original" );
	assert.deepEqual( data.images, [ LATER + "mall/mall_item_wnd.texture" ] );
});

test("the window centres on the screen and never leaves its top-left", () => {
	assert.deepEqual( renewalMallOrigin( 1024, 768 ), [ 112, 84 ] );
	assert.deepEqual( renewalMallOrigin( 640, 480 ), [ 0, 0 ] );
});

/*
================
named

Offers with the given display names, in catalogue order.
================
*/
function named( names ) {
	return names.map( ( name, slot ) => ({
		...offers( 1 )[0],
		slot,
		packageId: 40000 + slot,
		name,
		badge: undefined
	}) );
}

test("a gendered pair shares one row, male left and female right, whatever the catalogue order", () => {
	assert.deepEqual(
		renewalGoodsCells( named( [ "Devil (M)", "Devil (F)", "Saint (F)", "Saint (M)" ] ) ),
		[ 0, 1, 3, 2 ]
	);
});

test("a missing partner leaves its cell empty, so no later row shifts", () => {
	// The drift on the later avatar pages: one outfit sold for one sex
	// moved every pair after it across the row boundary.
	const cells = renewalGoodsCells( named( [ "Knight (M)", "Fairy (M)", "Fairy (F)", "Pirate (M)", "Pirate (F)" ] ) );
	assert.deepEqual( cells, [ 0, -1, 1, 2, 3, 4 ] );
	for ( let row = 0; row < cells.length; row += 2 ) {
		const [left, right] = [ cells[row], cells[row + 1] ];
		if ( left >= 0 ) {
			assert.match(
				named( [ "Knight (M)", "Fairy (M)", "Fairy (F)", "Pirate (M)", "Pirate (F)" ] )[left].name,
				/\(M\)$/
			);
		}
		if ( right >= 0 ) {
			assert.match(
				named( [ "Knight (M)", "Fairy (M)", "Fairy (F)", "Pirate (M)", "Pirate (F)" ] )[right].name,
				/\(F\)$/
			);
		}
	}
});

test("a tab of one sex flows two to a row: no partner is listed to pair with (#5856)", () => {
	// The retail custom avatar shelf's second tab holds only female packages.
	assert.deepEqual(
		renewalGoodsCells( named( [ "Fox (F)", "Fur (F)", "Knight (F)", "Mummy (F)", "Angel (F)" ] ) ),
		[ 0, 1, 2, 3, 4, -1 ]
	);
	assert.deepEqual(
		renewalGoodsCells( [ "SN_A_W_FOX", "SN_A_W_FUR", "SN_A_W_KNIGHT" ].map( name => ({ name }) ) ),
		[ 0, 1, 2, -1 ]
	);
});

test("ungendered goods flow two to a row, and a repeated sex starts a new pair row", () => {
	assert.deepEqual( renewalGoodsCells( named( [ "Potion", "Scroll", "Stone" ] ) ), [ 0, 1, 2, -1 ] );
	assert.deepEqual( renewalGoodsCells( named( [ "Hat (M)", "Hat (M)", "Hat (F)" ] ) ), [ 0, 2, 1, -1 ] );
});

test("the renewal owner pages by grid cells, keeping every row a pair across pages", () => {
	const mall = renewalMall();
	mall.browse( 1, 1 );
	// Six pairs with one lone male outfit first: thirteen offers, fourteen
	// cells, two pages of five rows.
	const list = named( [
		"Lone (M)",
		...[ "A", "B", "C", "D", "E", "F" ].flatMap( base => [ base + " (M)", base + " (F)" ] )
	] );
	const catalogue = { ...state(), offers: list };
	const first = mall.read( catalogue );
	assert.equal( first.count, 14 );
	assert.deepEqual( first.grid, [ 0, -1, 1, 2, 3, 4, 5, 6, 7, 8 ] );
	assert.deepEqual( first.offers.map( offer => offer.name ).slice( 0, 3 ), [ "Lone (M)", "A (M)", "A (F)" ] );
	mall.paginate( 1, first.count );
	const second = mall.read( catalogue );
	assert.deepEqual( second.offers.map( offer => offer.name ), [ "E (M)", "E (F)", "F (M)", "F (F)" ] );
	assert.deepEqual( second.grid, [ 0, 1, 2, 3 ] );
	// The classic window keeps its plain list and draws no grid.
	const classic = createItemMall();
	classic.open();
	classic.browse( 0 );
	assert.equal( classic.read( catalogue ).grid, null );
});

test("the catalogue's own name keys pair by their _M_ / _W_ segment", () => {
	// Offer names are text keys; the live build's grid never paired on the
	// English "(M)" ending because it never saw the English.
	const cells = renewalGoodsCells( named( [
		"SN_ITEM_MALL_AVATAR_M_HALLOWEEN",
		"SN_ITEM_MALL_AVATAR_M_HALLOWEEN_HAT",
		"SN_ITEM_MALL_AVATAR_W_HALLOWEEN",
		"SN_ITEM_MALL_AVATAR_W_HALLOWEEN_HAT",
		"SN_ITEM_MALL_AVATAR_M_PIRATE"
	] ) );
	assert.deepEqual( cells, [ 0, 2, 1, 3, 4, -1 ] );
	// A key without a sex segment falls back to its English name.
	assert.deepEqual(
		renewalGoodsCells( named( [ "SN_BROOM_A", "SN_BROOM_B" ] ), {
			SN_BROOM_A: "Witch's Broomstick (F)",
			SN_BROOM_B: "Witch's Broomstick (M)"
		} ),
		[ 1, 0 ]
	);
});

/*
================
sexed

The Knight and Saint pairs with an ungendered scroll between them,
each offer carrying the gender the server read from its item.
================
*/
function sexed() {
	const sexes = [ "male", "female", undefined, "male", "female" ];
	return named( [ "Knight (M)", "Knight (F)", "Scroll", "Saint (M)", "Saint (F)" ] )
		.map( ( offer, index ) => ({ ...offer, gender: sexes[index] }) );
}

test("the gender filter keeps the chosen sex and every ungendered good (#4480)", () => {
	const mall = renewalMall();
	mall.browse( 1, 1 );
	const catalogue = { ...state(), offers: sexed() };
	let read = mall.read( catalogue );
	assert.equal( read.gender, "all" );
	assert.equal( read.gendered, true );
	assert.deepEqual(
		read.offers.map( offer => offer.name ),
		[ "Knight (M)", "Knight (F)", "Scroll", "Saint (M)", "Saint (F)" ]
	);
	// All keeps the pair rows: Knight, then the scroll alone, then Saint.
	assert.deepEqual( read.grid, [ 0, 1, 2, -1, 3, 4 ] );
	mall.setGender( "male" );
	read = mall.read( catalogue );
	assert.deepEqual( read.offers.map( offer => offer.name ), [ "Knight (M)", "Scroll", "Saint (M)" ] );
	// One sex flows two to a row: no empty partner cell (owner, 2026-11-28).
	assert.deepEqual( read.grid, [ 0, 1, 2 ] );
	mall.setGender( "female" );
	read = mall.read( catalogue );
	assert.deepEqual( read.offers.map( offer => offer.name ), [ "Knight (F)", "Scroll", "Saint (F)" ] );
	assert.deepEqual( read.grid, [ 0, 1, 2 ] );
	// A word that is not a sex changes nothing.
	mall.setGender( "bogus" );
	assert.equal( mall.read( catalogue ).gender, "female" );
	// The classic window's list is the filtered one too, but only the
	// renewal view draws the control; an ungendered list reports none.
	mall.setGender( "all" );
	assert.equal( mall.read( { ...state(), offers: named( [ "Potion", "Scroll" ] ) } ).gendered, false );
});

test("the view draws the gender segments only over gendered goods, the chosen one selected (#4480)", () => {
	const mall = renewalMall();
	mall.browse( 1, 1 );
	const catalogue = { ...state(), offers: sexed() };
	let ops = view( mall, { state: catalogue } );
	for ( const sex of [ "all", "male", "female" ] ) {
		assert.ok( button( ops, "item-mall-gender:" + sex ), sex );
	}
	assert.equal( button( ops, "item-mall-gender:all" )?.selected, true );
	// On the pager's row, left of its previous arrow, inside the goods area.
	const pager = renewalPagerRects();
	for ( const sex of [ "all", "male", "female" ] ) {
		const rect = defined( button( ops, "item-mall-gender:" + sex ) ).rect;
		assert.ok( rect[0] >= RENEWAL_GOODS_AREA[0] && rect[0] + rect[2] <= pager.prev[0], sex + " clears the pager" );
		assert.ok(
			rect[1] + rect[3] <= RENEWAL_GOODS_AREA[1] + RENEWAL_GOODS_AREA[3],
			sex + " stays in the goods area"
		);
	}
	mall.setGender( "female" );
	ops = view( mall, { state: catalogue } );
	assert.equal( button( ops, "item-mall-gender:female" )?.selected, true );
	assert.equal( button( ops, "item-mall-gender:all" )?.selected, false );
	// No gendered goods in the list: no segments.
	const plain = view( mall, { state: { ...state(), offers: named( [ "Potion", "Scroll" ] ) } } );
	assert.equal( button( plain, "item-mall-gender:all" ), undefined );
});

test("the search draft filters nothing until Search applies it, and matches the English name", () => {
	const mall = renewalMall();
	mall.setNames( { SN_DEVIL: "Devil Wing Armor (M)", SN_SAINT: "Saint Knight Armor (M)" } );
	const catalogue = {
		...state(),
		offers: named( [ "SN_DEVIL", "SN_SAINT" ] ).map( offer => ({ ...offer, badge: "new" }) )
	};
	mall.setSearchDraft( "saint" );
	let read = mall.read( catalogue );
	assert.equal( read.searchDraft, "saint" );
	assert.equal( read.search, "" );
	assert.equal( read.offers.length, 2 );
	mall.applySearch();
	read = mall.read( catalogue );
	assert.deepEqual( read.offers.map( offer => offer.name ), [ "SN_SAINT" ] );
	// The key itself is not what a player searches for.
	mall.setSearchDraft( "sn_" );
	mall.applySearch();
	assert.equal( mall.read( catalogue ).offers.length, 0 );
	// An empty draft clears the search; browsing clears both.
	mall.setSearchDraft( "  " );
	mall.applySearch();
	assert.equal( mall.read( catalogue ).search, "" );
	mall.setSearchDraft( "devil" );
	mall.browse( 1 );
	assert.equal( mall.read( catalogue ).searchDraft, "" );
});

test("Search is a live button, the field shows the draft, and only card names wrap", () => {
	const mall = renewalMall();
	mall.browse( 1, 1 );
	mall.setSearchDraft( "Dress" );
	// The offers' names are their own text keys here; translate them.
	const strings = Object.fromEntries( offers( 14 ).map( offer => [ offer.name, offer.name ] ) );
	const ops = view( mall, { strings } );
	assert.equal( button( ops, "item-mall-search-find" ).disabled, false );
	assert.equal( defined( ops.find( op => op.kind === "edit" ) ).value, "Dress" );
	const texts = ops.filter( op => op.kind === "text" );
	assert.ok( texts.some( op => op.value === "Dress" && !op.wrap ) );
	const wrapped = texts.filter( op => op.wrap ).map( op => op.value );
	assert.ok( wrapped.length > 0 );
	assert.ok( wrapped.every( value => /^Dress \d+$/.test( value ) ), "only offer names wrap: " + wrapped );
	// Single-line captions are centred vertically in their rect.
	assert.ok( texts.filter( op => !op.wrap ).every( op => op.vAlign === 1 ) );
});

test("the focused empty search field drops its prompt for the caret, and says where its text sits", () => {
	const mall = renewalMall();
	const prompt = "Write Item name";
	assert.ok( view( mall ).some( op => op.kind === "text" && op.value === prompt ) );
	const focused = view( mall, { searchFocused: true } );
	assert.ok( !focused.some( op => op.kind === "text" && op.value === prompt ) );
	const edit = defined( focused.find( op => op.kind === "edit" ) );
	assert.ok(
		inside( edit.rect, edit.textRect ) || edit.textRect[0] >= edit.rect[0],
		"the caret's line sits in the field"
	);
	// Typed text stays drawn whether or not the field has focus.
	mall.setSearchDraft( "devil" );
	assert.ok( view( mall, { searchFocused: true } ).some( op => op.kind === "text" && op.value === "devil" ) );
});

test("the view draws each card in its grid cell and leaves empty cells bare", () => {
	const mall = renewalMall();
	mall.browse( 1, 1 );
	const list = named( [ "Lone (M)", "A (M)", "A (F)" ] );
	const ops = view( mall, { state: { ...state(), offers: list } } );
	const cards = buttons( ops ).filter( op => op.id.startsWith( "item-mall-popup:" ) );
	assert.deepEqual( cards.map( op => op.id ), [ "item-mall-popup:0", "item-mall-popup:1", "item-mall-popup:2" ] );
	assert.deepEqual( cards.map( op => op.rect ), [
		renewalGoodsRect( 0 ),
		renewalGoodsRect( 2 ),
		renewalGoodsRect( 3 )
	] );
	// The popup of an offer opens beside its cell, not its list position.
	mall.openPopup( 1 );
	const popupOps = view( mall, { state: { ...state(), offers: list } } );
	const buy = button( popupOps, "item-mall-buy:1" );
	assert.ok( buy );
	assert.ok( inside( renewalPopupRect( 2 ), buy.rect ) );
});

test("the rail stacks its entries flush and stays in the left frame with any category open", () => {
	const data = defined( decodeRenewalMall( catalogueFile() ) );
	const left = data.window.GDR_RENEWAL_ITEM_MALL_LEFT_FRAME.rect;
	const count = mallCategoriesLater().length;
	// v1.150's largest categories hold five tabs (Expendables, Pet).
	for ( let open = -1; open < count; open++ ) {
		const rows = renewalRailRows( count, open, 5 );
		assert.equal( rows.length, count + (open >= 0 ? 5 : 0) );
		for ( const [index, row] of rows.entries() ) {
			assert.ok( inside( left, row.rect ), "rail row " + index + " with " + open + " open" );
			// 00B769B0: each entry starts at the previous one's bottom.
			if ( index > 0 ) {
				const above = rows[index - 1].rect;
				assert.equal( row.rect[1], above[1] + above[3] );
			}
		}
	}
	// The open category's subs follow it, 116x23, before the next category.
	const rows = renewalRailRows( count, 1, 2 );
	assert.deepEqual( rows.map( row => [ row.category, row.sub ] ).slice( 0, 5 ), [
		[ 0, -1 ],
		[ 1, -1 ],
		[ 1, 0 ],
		[ 1, 1 ],
		[ 2, -1 ]
	] );
	assert.deepEqual( rows[2].rect.slice( 2 ), [ 116, 23 ] );
	assert.deepEqual( rows[0].rect.slice( 2 ), [ 116, 32 ] );
	// 00B0D1E0: a sub's 93x15 title sits 43 pixels in, 5 down.
	assert.deepEqual( renewalRailSubTitle( [ 10, 20, 116, 23 ] ), [ 53, 25, 93, 15 ] );
});

test("a sub-category's title stays inside its slot: short ones at the native indent, long ones moved left", () => {
	/** @type {[number, number, number, number]} */
	const slot = [ 19, 100, 116, 23 ];
	const right = slot[0] + slot[2];
	const short = renewalRailSubTitleFit( slot, 30 );
	assert.equal( short[0], renewalRailSubTitle( slot )[0], "a short title keeps the native indent" );
	assert.ok( short[0] + short[2] <= right, "and ends inside the slot" );
	const long = renewalRailSubTitleFit( slot, 84 );
	assert.ok( long[0] < short[0] && long[2] >= 84, "a long title moves left until it fits" );
	assert.ok( long[0] + long[2] <= right && long[0] > slot[0] );
	const huge = renewalRailSubTitleFit( slot, 400 );
	assert.ok( huge[0] > slot[0] && huge[0] + huge[2] <= right, "one too long for the slot is cut inside it" );
});

test("the drawn rail never puts a sub-category's title past its slot (owner, 2026-12-11)", () => {
	const mall = renewalMall();
	mall.toggleRailCategory( 1 );
	mall.browse( 1, 1 );
	const long = "Custom Avatars and More";
	const ops = view( mall, { strings: { UIIT_STT_SILKMALL_DRESS: long } } );
	const tab = ops.find( op => op.kind === "button" && op.id === "item-mall-tab:1" );
	assert.ok( tab, "the avatar category's second tab is listed" );
	const title = ops.find( op => op.kind === "text" && op.value === long );
	assert.ok( title, "its title draws" );
	assert.ok( title.rect[0] >= tab.rect[0] && title.rect[0] + title.rect[2] <= tab.rect[0] + tab.rect[2] );
});

test("goods cards repeat inside the parents the layouts author", () => {
	const data = defined( decodeRenewalMall( catalogueFile() ) );
	const mid = data.window.GDR_RENEWAL_ITEM_MALL_MID_BG.rect;
	// The cards and pager stay on the textured part of the middle art,
	// never on its scroll-bar track (the live build's right column ran
	// 10 pixels onto it, a strip with no background).
	const area = RENEWAL_GOODS_AREA;
	assert.ok( inside( mid, area ), "the textured area lies in the middle background" );
	assert.equal( area[0] + area[2], mid[0] + 407, "the track starts at the art's column 407" );
	const pager = renewalPagerRects();
	for ( const rect of [ pager.prev, pager.next, pager.label ] ) assert.ok( inside( area, rect ), "pager" );
	for ( let index = 0; index < RENEWAL_GOODS_PER_PAGE; index++ ) {
		assert.ok( inside( area, renewalGoodsRect( index ) ), "card " + index );
		assert.ok(
			inside( [ 0, 0, RENEWAL_MALL_WIDTH, RENEWAL_MALL_HEIGHT ], renewalPopupRect( index ) ),
			"popup " + index
		);
	}
	// Cards never overlap.
	const [a, b] = [ renewalGoodsRect( 0 ), renewalGoodsRect( 1 ) ];
	assert.ok( a[0] + a[2] <= b[0] );
	assert.ok( a[1] + a[3] <= renewalGoodsRect( 2 )[1] );
});

test("the renewal window opens on its first category, open on the rail at its first tab", () => {
	const mall = createItemMall();
	mall.open();
	mall.browse( 2 );
	mall.setRenewal( true );
	const read = mall.read( state() );
	assert.equal( read.renewal, true );
	assert.equal( read.categories, mallCategoriesLater() );
	assert.equal( read.category, 0 );
	assert.equal( read.tab, 0 );
	assert.equal( read.railOpen, true );
	// Reopening the window starts there again, wherever it was left.
	mall.browse( 3, 1 );
	mall.close();
	mall.open();
	assert.deepEqual( [ mall.read( state() ).category, mall.read( state() ).tab ], [ 0, 0 ] );
	// The main page closes the rail.
	mall.browse( -1 );
	assert.equal( mall.read( state() ).railOpen, false );
	// The rail is one standing rail (#3916); browsing stays where it is.
	mall.browse( 1 );
	assert.equal( mall.read( state() ).category, 1 );
	mall.setRenewal( false );
	assert.equal( mall.read( state() ).renewal, false );
	assert.equal( mall.read( state() ).category, -1 );
});

test("the renewal main page lists the badged goods only, and a search lists matches from every tab", () => {
	const mall = renewalMall();
	assert.deepEqual( mall.read( state() ).offers.map( offer => offer.packageId ), [ 30000, 30001 ] );
	mall.setSearch( "dress 1" );
	assert.deepEqual(
		mall.read( state() ).offers.map( offer => offer.packageId ),
		[ 30001, 30010, 30011, 30012, 30013 ]
	);
	// The classic window keeps its empty front page.
	const classic = createItemMall();
	classic.open();
	assert.equal( classic.read( state() ).offers.length, 0 );
});

test("ten-card pages are accepted, more are not", () => {
	const mall = renewalMall();
	mall.browse( 1, 1 );
	assert.equal( mall.read( state() ).pageSize, 10 );
	assert.equal( mall.read( state() ).offers.length, 10 );
	mall.setPageSize( 11 );
	assert.equal( mall.read( state() ).pageSize, 10 );
});

test("a card popup toggles on its card and closes on any browse, page, search or choice", () => {
	const mall = renewalMall();
	mall.browse( 1, 1 );
	mall.openPopup( 3 );
	assert.equal( mall.read( state() ).popup, 3 );
	mall.openPopup( 3 );
	assert.equal( mall.read( state() ).popup, -1 );
	mall.openPopup( 10 );
	assert.equal( mall.read( state() ).popup, -1 );
	for (
		const close of [
			() => mall.browse( 1, 1 ),
			() => mall.paginate( 1, 14 ),
			() => mall.setSearch( "x" ),
			() => mall.choose( mall.read( state() ).offers[0] ),
			() => mall.closePopup(),
			() => mall.close()
		]
	) {
		mall.open();
		mall.setSearch( "" );
		mall.cancel();
		mall.openPopup( 1 );
		assert.equal( mall.read( state() ).popup, 1 );
		close();
		assert.equal( mall.read( state() ).popup, -1 );
	}
});

test("the rail, its sub-categories and the cards send their actions", () => {
	const mall = renewalMall();
	mall.toggleRailCategory( 1 );
	mall.browse( 1, 1 );
	const ops = view( mall );
	for ( let index = 0; index < mallCategoriesLater().length; index++ ) {
		assert.ok( button( ops, "item-mall-rail:" + index ), "category " + index );
	}
	assert.equal( button( ops, "item-mall-rail:1" ).selected, true );
	assert.equal( button( ops, "item-mall-rail:0" ).selected, false );
	// Each sub-category draws its caption from its title box, not only as
	// the hit area's label; none draws a picture, the selected one's title
	// is bold yellow.
	for ( const [index, caption] of /** @type {const} */ ([ [ 0, "Booth" ], [ 1, "Dress" ] ]) ) {
		const tab = button( ops, "item-mall-tab:" + index );
		assert.equal( tab.label, caption );
		const drawn = ops.find( op => op.kind === "text" && op.value === caption );
		assert.ok( drawn, caption + " is drawn" );
		// The stand-in font's width (renewal-mall-fixture.mjs): a short title
		// keeps the native indent, its box cut at the slot's edge.
		const fitted = renewalRailSubTitleFit( tab.rect, caption.length * 6 );
		assert.deepEqual( drawn.rect, fitted, caption + " sits in its title box" );
		assert.equal( drawn.rect[0], renewalRailSubTitle( tab.rect )[0], caption + " keeps the native indent" );
	}
	assert.equal( button( ops, "item-mall-tab:1" ).selected, true );
	assert.deepEqual( [ button( ops, "item-mall-tab:0" ).texture, button( ops, "item-mall-tab:1" ).texture ], [
		"",
		""
	] );
	const titleStyle = caption => {
		const op = defined( ops.find( op => op.kind === "text" && op.value === caption ) );
		return op.kind === "text" ? [ op.color, op.bold === true ] : undefined;
	};
	assert.deepEqual( titleStyle( "Dress" ), [ [ 1, 1, 0, 1 ], true ] );
	assert.deepEqual( titleStyle( "Booth" ), [ [ 1, 1, 1, 1 ], false ] );
	// Category titles are centred and white, open or not.
	const strings = Object.fromEntries(
		mallCategoriesLater().map( category => [ "UIIT_STT_SILKMALL_" + category.text, "Category " + category.text ] )
	);
	const titled = view( mall, { strings } );
	for ( const index of [ 0, 1 ] ) {
		const value = "Category " + mallCategoriesLater()[index].text;
		const title = defined( titled.find( op => op.kind === "text" && op.value === value ) );
		const slot = button( titled, "item-mall-rail:" + index ).rect;
		assert.ok( title.kind === "text" );
		assert.deepEqual( title.rect, [ slot[0] + 32, slot[1] + 8, 77, 16 ], value );
		assert.deepEqual( [ title.hAlign, title.color ], [ 1, [ 1, 1, 1, 1 ] ], value );
	}
	// The open category's subs sit between it and the next category.
	const avatar = button( ops, "item-mall-rail:1" ).rect, pet = button( ops, "item-mall-rail:2" ).rect;
	assert.equal( button( ops, "item-mall-tab:0" ).rect[1], avatar[1] + avatar[3] );
	const last = button( ops, "item-mall-tab:1" ).rect;
	assert.equal( pet[1], last[1] + last[3] );
	assert.ok( button( ops, "item-mall-home" ) );
	const cards = buttons( ops ).filter( op => op.id.startsWith( "item-mall-popup:" ) );
	assert.deepEqual( cards.map( op => op.id ), Array.from( { length: 10 }, ( _, i ) => "item-mall-popup:" + i ) );
	assert.deepEqual( cards[0].rect, renewalGoodsRect( 0 ) );
	const edit = defined( ops.find( op => op.kind === "edit" ) );
	assert.equal( edit.id, "item-mall-search" );
	assert.equal( edit.maxLength, 32 );
	// The pager steps one page each way; on page one the back arrow is off.
	assert.equal( button( ops, "item-mall-page:0" ).disabled, true );
	assert.equal( button( ops, "item-mall-page:1" ).disabled, false );
});

/*
================
petState

The v1.150 Pet category's five tabs (refshoptab 2287-2291).
================
*/
function petState() {
	return {
		...state(),
		tabs: [ "PET_GROWTH", "PET_SILK", "VEHICLE", "CART", "PET_STORES" ].map( ( name, tab ) => ({
			shop: 2,
			tab,
			category: "MALL_PET",
			label: "SN_TAB_" + name
		}) )
	};
}

test("the rail opens one category at a time, every tab listed, and a second click closes it", () => {
	const mall = renewalMall();
	const draw = () => view( mall, { state: petState() } );
	const tabIds = ops => buttons( ops ).filter( op => op.id.startsWith( "item-mall-tab:" ) ).map( op => op.id );
	// The main page lists no sub-category.
	assert.deepEqual( tabIds( draw() ), [] );
	// Opening Pet lists all five of its tabs (#4093's fifth included) and
	// selects the first.
	mall.toggleRailCategory( 2 );
	let ops = draw();
	assert.deepEqual( tabIds( ops ), [ 0, 1, 2, 3, 4 ].map( index => "item-mall-tab:" + index ) );
	assert.equal( button( ops, "item-mall-tab:0" ).selected, true );
	assert.equal( mall.read( petState() ).tab, 0 );
	mall.browse( 2, 4 );
	assert.equal( button( draw(), "item-mall-tab:4" ).selected, true );
	// A second click closes it; its goods stay listed.
	mall.toggleRailCategory( 2 );
	ops = draw();
	assert.deepEqual( tabIds( ops ), [] );
	assert.equal( button( ops, "item-mall-rail:2" ).selected, false );
	assert.deepEqual( [ mall.read( petState() ).category, mall.read( petState() ).tab ], [ 2, 4 ] );
	// Opening it again, or after another category, starts at its first tab.
	mall.toggleRailCategory( 2 );
	assert.equal( mall.read( petState() ).tab, 0 );
	mall.browse( 2, 3 );
	mall.toggleRailCategory( 0 );
	mall.toggleRailCategory( 2 );
	assert.deepEqual( [ mall.read( petState() ).category, mall.read( petState() ).tab ], [ 2, 0 ] );
	// A malformed click is ignored.
	mall.toggleRailCategory( -1 );
	mall.toggleRailCategory( 1.5 );
	mall.toggleRailCategory( 99 );
	assert.equal( mall.read( petState() ).category, 2 );
	// A search hides the open category's subs, as it lists every tab.
	mall.setSearch( "x" );
	assert.deepEqual( tabIds( draw() ), [] );
});

test("the native text wins and the later strings fill the keys v1.150 lacks", () => {
	const mall = renewalMall();
	const ops = view( mall );
	const texts = ops.filter( op => op.kind === "text" ).map( op => op.value );
	assert.ok( texts.includes( "Buy" ) );
	assert.ok( !texts.includes( "Buy (later)" ) );
	assert.ok( texts.includes( "Original" ) );
	assert.ok( texts.includes( "Write Item name" ) );
	assert.ok( texts.includes( "Hero" ) );
	assert.ok( texts.includes( "Lv. 42" ) );
	assert.ok( texts.includes( "700" ) );
	// Port-only (#4133): the earned balance shows beside the granted one.
	assert.ok( texts.includes( "Earned Silk" ) );
	assert.ok( texts.includes( "25" ) );
});

test("the wallet rows stack Silk, Earned Silk and Bonus Silk, and draw no Point row", () => {
	// #4133 follow-up: four rows crowded a box drawn for three. #4480: the
	// Point row is the English client's hidden one, so three Silk rows show.
	const ops = view( renewalMall() );
	const texts = ops.filter( op => op.kind === "text" );
	const silkValue = defined( texts.find( op => op.value === "700" ) ).rect;
	assert.ok( !texts.some( op => op.value === "5" && op.rect[0] === silkValue[0] ), "the Point balance is drawn" );
	// The balances (silk 700, earned 25, bonus 20) in the value column.
	const rows = [ "700", "25", "20" ].map( value =>
		defined( texts.find( op => op.value === value && op.rect[0] === silkValue[0] ), value ).rect
	);
	for ( let i = 1; i < rows.length; i++ ) {
		assert.ok(
			rows[i][1] - rows[i - 1][1] >= 14,
			`row ${i} at ${rows[i][1]} crowds row ${i - 1} at ${rows[i - 1][1]}`
		);
	}
	// The earned caption shares its value's row, under the Silk row.
	const earnedCaption = defined( texts.find( op => op.value === "Earned Silk" ) ).rect;
	assert.equal( earnedCaption[1], rows[1][1] );
	// The last row stays inside the box's background, above the buttons.
	const bg = defined(
		ops.find( op => op.kind === "image" && op.path.endsWith( "mall_charac_textbox.texture" ) ),
		"wallet background"
	).rect;
	const last = rows[rows.length - 1];
	assert.ok( last[1] + last[3] <= bg[1] + bg[3], `the last row ends at ${last[1] + last[3]}, past ${bg[1] + bg[3]}` );
});

test("each wallet row carries hover help over its caption, value and mark (#4480)", () => {
	const help = ops => ops.filter( op => op.kind === "help" );
	const texts = view( renewalMall() ).filter( op => op.kind === "text" );
	const rows = help( view( renewalMall() ) );
	assert.deepEqual( rows.map( op => op.id ), [
		"item-mall-renewal-wallet-silk",
		"item-mall-renewal-wallet-earned",
		"item-mall-renewal-wallet-bonus"
	] );
	assert.deepEqual(
		rows.map( op => op.text ),
		/** @type {const} */ ([ "silk", "earned", "bonus" ]).map( kind => silkWalletHelp( kind, false ) )
	);
	// Each region covers its own row's value and no other row's.
	for ( const [index, value] of [ "700", "25", "20" ].entries() ) {
		const at = defined( texts.find( op => op.value === value ), value ).rect;
		const inside = rect => at[1] >= rect[1] && at[1] + at[3] <= rect[1] + rect[3] && at[0] >= rect[0];
		assert.deepEqual( rows.map( op => inside( op.rect ) ), rows.map( ( _, i ) => i === index ), value );
	}
	// The earned help promises tradable goods only while the shard allows it.
	const tradable = help( view( renewalMall(), { earnedTradable: true } ) )[1].text;
	assert.equal( tradable, silkWalletHelp( "earned", true ) );
	assert.notEqual( tradable, rows[1].text );
});

test("a good for Bonus Silk alone prints that price, not zero Silk", () => {
	const mall = renewalMall(), all = state();
	const offers = all.offers.map( offer => ({ ...offer, silk: 0, giftSilk: 137, currencyMask: 4 }) );
	const texts = view( mall, { state: { ...all, offers } } ).filter( op => op.kind === "text" ).map( op => op.value );
	assert.ok( texts.includes( "137" ) && texts.includes( "Bonus Silk" ) );
	assert.ok( !texts.includes( "0" ) );
});

test("the popup buys, tries on and reserves the card it opened on", () => {
	const mall = renewalMall();
	mall.browse( 1, 1 );
	mall.openPopup( 4 );
	const wearable = Array.from( { length: 10 }, ( _, i ) => i !== 4 );
	const ops = view( mall, { wearable } );
	assert.equal( button( ops, "item-mall-buy:4" ).disabled, false );
	assert.equal( button( ops, "item-mall-wear:4" ).disabled, true );
	assert.equal( button( ops, "item-mall-reserve:4" ).disabled, false );
	// Every popup button carries a caption the client's table has.
	assert.deepEqual(
		[ "item-mall-buy:4", "item-mall-wear:4", "item-mall-reserve:4" ].map( id => button( ops, id ).label ),
		[ "Buy", "Wear Item", "Reserve" ]
	);
	assert.equal( button( ops, "item-mall-popup:4" ).selected, true );
	const busy = view( mall, { busy: true } );
	assert.equal( button( busy, "item-mall-buy:4" ).disabled, true );
	assert.equal( button( busy, "item-mall-popup:0" ).disabled, true );
});

test("Buy buys what is worn, or the whole basket while the basket is open", () => {
	const mall = renewalMall();
	mall.browse( 1, 1 );
	let ops = view( mall );
	assert.equal( button( ops, "item-mall-root:4" ).disabled, true );
	assert.equal( button( ops, "item-mall-root:5" ).disabled, true );
	mall.previewState( { wearable: offers( 14 ).flatMap( offer => offer.itemIds ) } );
	mall.wear( mall.read( state() ).offers[0], state() );
	ops = view( mall );
	assert.equal( button( ops, "item-mall-root:4" ).disabled, false );
	assert.equal( button( ops, "item-mall-root:5" ).disabled, false );
	mall.reserve( state().offers[2] );
	mall.browse( mallCategoriesLater().findIndex( entry => entry.key === "basket" ) );
	ops = view( mall );
	assert.equal( button( ops, "item-mall-buy-all" ).disabled, false );
	assert.equal( button( ops, "item-mall-root:4" ), undefined );
});

test("the two lists are live; buy silk and coupon stay disabled as the classic window's are", () => {
	const ops = view( renewalMall() );
	// BTN03 and BTN04 are this window's native list buttons (#3916).
	assert.equal( button( ops, "item-mall-silk-open" ).disabled, false );
	assert.equal( button( ops, "item-mall-silk-receive" ).disabled, false );
	for ( const id of [ "item-mall-renewal-211", "item-mall-renewal-212" ] ) {
		assert.equal( button( ops, id ).disabled, true, id );
	}
});

test("the Buying and Obtained lists open their sides of the one page (#3916)", () => {
	const mall = renewalMall();
	const ops = view( mall );
	assert.equal( button( ops, "item-mall-silk-open" ).disabled, false );
	assert.equal( button( ops, "item-mall-silk-receive" ).disabled, false );
	// The renewal buttons send the classic window's own open actions,
	// so the page state and its inquiry stay the mall owner's (#2269).
	mall.openSilk();
	assert.equal( mall.read( state() ).silk.list, "buy" );
	mall.openSilk( "receive" );
	assert.equal( mall.read( state() ).silk.list, "receive" );
	assert.equal( mall.read( state() ).silk.open, true );
});

test("the basket page carries Empty beside Buy All (#3916)", () => {
	const mall = renewalMall();
	mall.browse( mallCategoriesLater().findIndex( entry => entry.key === "basket" ) );
	let ops = view( mall );
	assert.equal( button( ops, "item-mall-basket-empty" ).disabled, true );
	assert.equal( ops.some( op => op.kind === "text" && op.value === "Empty" ), true );
	mall.reserve( state().offers[2] );
	ops = view( mall );
	assert.equal( button( ops, "item-mall-basket-empty" ).disabled, false );
	// Off the basket page there is no Empty.
	mall.browse( 0 );
	assert.equal( button( view( mall ), "item-mall-basket-empty" ), undefined );
});

test("an empty main page says so, and the admission lists every picture and frame part once", () => {
	const mall = renewalMall();
	const ops = view( mall, { state: { ...state(), offers: [] } } );
	assert.equal( buttons( ops ).some( op => op.id.startsWith( "item-mall-popup:" ) ), false );
	const parts = [ "left_up", "right_up", "right_down", "left_down", "left_side", "mid_up", "right_side", "mid_down" ];
	const pictures = renewalMallPictures( ops, parts );
	assert.equal( new Set( pictures ).size, pictures.length );
	assert.ok( pictures.includes( LATER + "frame/mall_wnd_left_up.texture" ) );
	assert.ok( pictures.includes( LATER + "mall/mall_back_wnd.texture" ) );
	assert.ok( pictures.includes( LATER + "mall/mall_item_tab_off.texture" ) );
	assert.ok( pictures.every( path => path.startsWith( LATER ) ) );
});

test("one sex chosen flows its offers two to a row, with no empty partner cells", () => {
	// The Male filter listed every outfit alone on its row: one column.
	const males = named( [ "Knight (M)", "Fairy (M)", "Pirate (M)", "Devil (M)", "Scarf" ] );
	assert.deepEqual( renewalGoodsCells( males, {}, false ), [ 0, 1, 2, 3, 4 ] );
	// All lists no partner for any of them either, so it flows them too (#5856).
	assert.deepEqual( renewalGoodsCells( males ), [ 0, 1, 2, 3, 4, -1 ], "no partner, no pair rows" );
});

test("every shelf lists Earned Silk before regular Silk and gold before Honor, preserving addresses", () => {
	const mall = renewalMall();
	mall.browse( 1, 1 );
	const rows = named( [ ...Array.from( { length: 11 }, ( _, i ) => "Honor " + i ), "Gold", "Silk", "Monkey" ] );
	const offers = rows.map( ( row, i ) => ({
		...row,
		silk: i >= 12 ? 100 : 0,
		giftSilk: 0,
		...(i < 12 ? { honor: i === 11 ? 0 : 1, gold: 500 } : {}),
		...(i === 13 ? { earnedDays: 28 } : {})
	}) );
	const catalogue = { ...state(), offers };
	const page = mall.read( catalogue );
	assert.deepEqual( page.offers.slice( 0, 4 ).map( o => o.name ), [ "Monkey", "Silk", "Gold", "Honor 0" ] );
	assert.equal( page.offers[0], offers[13] );
	assert.equal( offers[0].slot, 0 );
	mall.paginate( 1, page.count );
	assert.deepEqual( mall.read( catalogue ).offers.map( o => o.name ), [
		"Honor 7",
		"Honor 8",
		"Honor 9",
		"Honor 10"
	] );
});

test("Earned Silk highlights scrolls and limited pets without relabelling the other wallets", () => {
	const mall = renewalMall();
	mall.browse( 1, 1 );
	const rows = named( [ "Monkey", "Instant Return", "Reverse Return", "Gift", "Gold", "Honor" ] );
	const offers = rows.map( ( row, i ) => ({
		...row,
		silk: [ 100, 10, 14, 0, 0, 0 ][i] ?? 0,
		giftSilk: i === 3 ? 5 : 0,
		...(i === 0 ? { earnedDays: 28, starterSilk: true } : {}),
		...(i >= 4 ? { honor: i === 4 ? 0 : 1, gold: 500 } : {})
	}) );
	const strings = Object.fromEntries( rows.map( row => [ row.name, row.name ] ) );
	const text = view( mall, { strings, state: { ...state(), offers } } ).filter( op => op.kind === "text" );
	const mint = text.filter( op => op.color[0] === .45 && op.color[1] === .95 ).map( op => op.value );
	for ( const name of [ "Monkey", "Instant Return", "Reverse Return", "100", "10", "14", "Starter Silk OK" ] ) {
		assert.ok( mint.includes( name ), name );
	}
	assert.equal( mint.filter( s => s === "Earned Silk or Silk" ).length, 2 );
	for ( const name of [ "Gift", "Gold", "Honor" ] ) assert.ok( !mint.includes( name ) );
});

test("the header and all four wallet rows clear their horizontal rules", () => {
	const ops = view( renewalMall(), {
		balance: { silk: 1309, earnedSilk: 191, giftSilk: 1919, honor: 6, points: 0 }
	} );
	const bg = defined( ops.find( o => o.kind === "image" && o.path.endsWith( "mall_charac_textbox.texture" ) ) ).rect;
	for ( const [index, name] of [ "Hero", "1309", "Earned Silk", "1919", "Activity Honor" ].entries() ) {
		const rect = defined( ops.find( o => o.kind === "text" && o.value === name && o.rect[0] >= bg[0] ), name ).rect;
		const start = bg[1] + index * 21;
		assert.ok( rect[1] >= start + 2 && rect[1] + rect[3] <= start + 19, name );
	}
});

test("the renewal view draws the HOT sub-tabs with their native captions and Alchemy's Others (#6102)", () => {
	const mall = renewalMall();
	const native = {
		...state( 0 ),
		tabs: [
			{ shop: 5, tab: 0, category: "MALL_HOT", label: "UIIT_STT_SILKMALL_UPDATE_ITEM" },
			{ shop: 5, tab: 1, category: "MALL_HOT", label: "UIIT_STT_SILKMALL_BESTSELLER_ITEM" },
			{ shop: 5, tab: 2, category: "MALL_HOT", label: "UILM_STT_DIVISION_RECOMMENDATION" },
			{ shop: 0, tab: 0, category: "MALL_ARCHEMY", label: "UIIT_STT_SILKMALL_ARCHEMY_ASTRAL" },
			{ shop: 0, tab: 1, category: "MALL_ARCHEMY", label: "UIIT_STT_SILKMALL_ARCHEMY_ATHANASIA" },
			{ shop: 0, tab: 2, category: "MALL_ARCHEMY", label: "UIIT_STT_SILKMALL_ETC" }
		],
		offers: []
	};
	// HOT is the later rail index 5; Alchemy index 4.
	mall.toggleRailCategory( 5 );
	mall.browse( 5, 0 );
	const hot = view( mall, { state: native } );
	const captions = [ "New item", "Best item", "Recommend" ];
	for ( let index = 0; index < captions.length; index++ ) {
		const tab = button( hot, "item-mall-tab:" + index );
		assert.ok( tab, "HOT tab " + index );
		assert.equal( tab.label, captions[index] );
		assert.ok(
			hot.some( op => op.kind === "text" && op.value === captions[index] ),
			captions[index] + " is drawn"
		);
	}
	mall.toggleRailCategory( 4 );
	mall.browse( 4, 2 );
	const alchemy = view( mall, { state: native } );
	assert.equal( button( alchemy, "item-mall-tab:2" ).label, "Others" );
});
