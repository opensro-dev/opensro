/*
===========================================================================

collection-book.test.mjs - the Collection Book codec, data, model and window

#4898, a v1.188 port behind the shard's SRO_CAP110_TEMPLE. The codec
(foundation/gameplay/collection-book) reads the 0x3FD4 snapshot
(internal/game/item/wire/collectionbook.go); the catalogue
(foundation/ui/collection-book) is assets/data/collection-book.json as
scripts/content/temple_talisman_import.py publishes it; the hud
(runtime/ui/hud/collection-book-hud) joins them; the view
(runtime/ui/hud/collection-book-view) turns the joined state into draw
operations over the imported nifcollectionwnd/nifcollectionitemstory
layouts. The window itself is pinned here with a layout of the same
control keys.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const load = path => import( sourceFileUrl( path ).href );
const codec = await load( "src/engine/foundation/gameplay/collection-book.ts" );
const {
	OP_COLLECTION_BOOK_SNAPSHOT,
	COLLECTION_BOOK_ALREADY_REGISTERED_CODE,
	collectionBookRegisteredCount,
	collectionBookSlotRegistered,
	decodeCollectionBookSnapshot,
	isCollectionBookTalisman
} = codec;
const data = await load( "src/engine/foundation/ui/collection-book.ts" );
const {
	COLLECTION_BOOK_CATALOG,
	collectionBookImagePath,
	collectionBookModel,
	collectionBookTheme,
	decodeCollectionBookCatalog,
	optionalCollectionBookCatalog
} = data;
const { createCollectionBook } = await load(
	"src/engine/runtime/simulation/worker/session/world/gameplay/collection-book/collection-book.ts"
);
const { createCollectionBookHud } = await load( "src/engine/runtime/ui/hud/collection-book-hud.ts" );
const view = await load( "src/engine/runtime/ui/hud/collection-book-view.ts" );
const {
	COLLECTION_BOOK_CLOSE_ID,
	collectionBookStoryOrigin,
	collectionBookStorySize,
	collectionBookView,
	collectionBookWindowSize
} = view;
const { windowOpPictures } = await load( "src/engine/foundation/ui/window-ops.ts" );
const { decodeResLayout } = await load( "src/engine/foundation/ui/res-layout.ts" );

// TID 3/3/12/5 packed as the client's type word (inventory-sort.ts reads
// the same field layout).
const TALISMAN_FLAGS = 3 << 2 | 3 << 5 | 12 << 7 | 5 << 11;
const u32 = n => [ n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24 & 255 ];
const IMAGES = "/assets/images/Media_extracted/";

/*
================
snapshot

A 0x3FD4 body the way the server writes it: u8 count, then themeID and
mask per theme.
================
*/
function snapshot( ...themes ) {
	return Uint8Array.from( [
		themes.length,
		...themes.flatMap( ( [id, mask] ) => [ ...u32( id ), ...u32( mask ) ] )
	] );
}

/*
================
catalog

The published catalogue's shape, two themes of two slots each so the
completion rule can be reached in a test.
================
*/
function catalog() {
	return {
		format: "opensro-collection-book-v1",
		imageRoot: IMAGES,
		underbarIcon: "interface/underbar/ub_new_icon_collection.ddj",
		themes: [
			{ id: 1, codeName: "THEME_A", nameKey: "SN_THEME_A", descKey: "SN_THEME_A_TT_DESC", completeNum: 2 },
			{ id: 2, codeName: "THEME_B", nameKey: "SN_THEME_B", descKey: "SN_THEME_B_TT_DESC", completeNum: 2 }
		],
		items: [
			{
				codeName: "ITEM_TALISMAN_TOGUI_RED_TEARS",
				themeId: 1,
				slot: 1,
				storyKey: "SN_ITEM_TALISMAN_TOGUI_RED_TEARS_TT_DESC_STORY",
				bigIcon: "icon\\item\\etc\\a1.ddj"
			},
			{
				codeName: "ITEM_TALISMAN_TOGUI_RED_TALISMAN",
				themeId: 1,
				slot: 2,
				storyKey: "SN_ITEM_TALISMAN_TOGUI_RED_TALISMAN_TT_DESC_STORY",
				bigIcon: "icon\\item\\etc\\a2.ddj"
			},
			{
				codeName: "ITEM_TALISMAN_FLAME_FIRE_FLOWER",
				themeId: 2,
				slot: 1,
				storyKey: "SN_ITEM_TALISMAN_FLAME_FIRE_FLOWER_TT_DESC_STORY",
				bigIcon: "icon\\item\\etc\\b1.ddj"
			},
			{
				codeName: "ITEM_TALISMAN_FLAME_FLAME_PAPERS",
				themeId: 2,
				slot: 2,
				storyKey: "SN_ITEM_TALISMAN_FLAME_FLAME_PAPERS_TT_DESC_STORY",
				bigIcon: "icon\\item\\etc\\b2.ddj"
			}
		]
	};
}

test("a snapshot decodes its theme masks in the server's order", () => {
	assert.deepEqual( [ ...decodeCollectionBookSnapshot( snapshot( [ 1, 0b101 ], [ 3, 0x80 ] ) ) ], [
		{ themeId: 1, mask: 5 },
		{ themeId: 3, mask: 0x80 }
	] );
	// An empty book is a valid snapshot: the shard runs the book with
	// nothing registered.
	assert.deepEqual( decodeCollectionBookSnapshot( Uint8Array.of( 0 ) ), [] );
	assert.equal( OP_COLLECTION_BOOK_SNAPSHOT, 0x3fd4 );
});

test("a malformed snapshot is a protocol error", () => {
	assert.throws( () => decodeCollectionBookSnapshot( Uint8Array.of() ), /Truncated collection book snapshot/ );
	assert.throws( () => decodeCollectionBookSnapshot( Uint8Array.of( 1 ) ), /Invalid collection book snapshot/ );
	// A trailing byte past the count's records.
	assert.throws( () => decodeCollectionBookSnapshot( Uint8Array.from( [ 1, ...u32( 1 ), ...u32( 1 ), 0 ] ) ) );
	// Out of order, empty and zero-id themes are malformed too: the
	// server sorts and drops empty masks.
	assert.throws( () => decodeCollectionBookSnapshot( snapshot( [ 2, 1 ], [ 1, 1 ] ) ) );
	assert.throws( () => decodeCollectionBookSnapshot( snapshot( [ 1, 0 ] ) ) );
	assert.throws( () => decodeCollectionBookSnapshot( snapshot( [ 0, 1 ] ) ) );
});

test("a slot's bit is slot-1, and the count stops at the theme's slots", () => {
	assert.equal( collectionBookSlotRegistered( 0b101, 1 ), true );
	assert.equal( collectionBookSlotRegistered( 0b101, 2 ), false );
	assert.equal( collectionBookSlotRegistered( 0b101, 3 ), true );
	assert.equal( collectionBookSlotRegistered( 0b101, 0 ), false );
	assert.equal( collectionBookSlotRegistered( 0b101, 33 ), false );
	assert.equal( collectionBookRegisteredCount( 0b1011, 3 ), 2 );
	assert.equal( collectionBookRegisteredCount( 0xffffffff, 8 ), 8 );
});

test("the talisman type word is 3/3/12/5", () => {
	assert.equal( isCollectionBookTalisman( TALISMAN_FLAGS ), true );
	// The crest's 3/3/12/2 and a 3/3/12/5-looking word with another field.
	assert.equal( isCollectionBookTalisman( 3 << 2 | 3 << 5 | 12 << 7 | 2 << 11 ), false );
	assert.equal( isCollectionBookTalisman( 3 << 2 | 3 << 5 | 5 << 7 | 5 << 11 ), false );
	assert.equal( COLLECTION_BOOK_ALREADY_REGISTERED_CODE, 0x18 );
});

test("the catalogue decodes and refuses an inconsistent import", () => {
	const decoded = decodeCollectionBookCatalog( catalog() );
	assert.equal( decoded.themes.length, 2 );
	assert.equal( decoded.items.length, 4 );
	assert.equal( COLLECTION_BOOK_CATALOG, "/assets/data/collection-book.json" );
	// The big icons publish as PNG below the image root.
	assert.equal(
		collectionBookImagePath( decoded, decoded.items[0].bigIcon ),
		IMAGES + "icon/item/etc/a1.texture"
	);
	assert.equal( collectionBookImagePath( decoded, "" ), "" );

	const slotless = catalog();
	slotless.items = slotless.items.filter( item => !(item.themeId === 1 && item.slot === 2) );
	assert.throws( () => decodeCollectionBookCatalog( slotless ), /has no item in slot 2/ );
	const twice = catalog();
	twice.items.push( { ...twice.items[0] } );
	assert.throws( () => decodeCollectionBookCatalog( twice ), /Duplicate collection book slot/ );
	const foreign = catalog();
	foreign.items[0].themeId = 9;
	assert.throws( () => decodeCollectionBookCatalog( foreign ), /names no theme/ );
	const past = catalog();
	past.items[1].slot = 3;
	assert.throws( () => decodeCollectionBookCatalog( past ), /catalogue number/ );
	const themeTwice = catalog();
	themeTwice.themes[1].id = 1;
	assert.throws( () => decodeCollectionBookCatalog( themeTwice ), /Duplicate collection book theme/ );
	assert.throws(
		() => decodeCollectionBookCatalog( { ...catalog(), format: "x" } ),
		/Not a collection book catalogue/
	);
	// An import that never ran is no game error: the window is unoffered.
	assert.equal( optionalCollectionBookCatalog( null ), null );
});

test("the model joins the catalogue with the masks", () => {
	const decoded = decodeCollectionBookCatalog( catalog() );
	const model = collectionBookModel( decoded, [ { themeId: 1, mask: 0b01 }, { themeId: 9, mask: 0b11 } ] );
	assert.equal( model.themes.length, 2, "a snapshot theme the catalogue does not name is ignored" );
	const theme = collectionBookTheme( model, 1 );
	assert.equal( theme.count, 1 );
	assert.equal( theme.accomplished, false );
	assert.deepEqual( theme.slots.map( slot => [ slot.slot, slot.codeName, slot.registered ] ), [
		[ 1, "ITEM_TALISMAN_TOGUI_RED_TEARS", true ],
		[ 2, "ITEM_TALISMAN_TOGUI_RED_TALISMAN", false ]
	] );
	// The display name is the item row's SN_<codename> symbol, not the
	// codename the server keys on.
	assert.equal( theme.slots[0].nameKey, "SN_ITEM_TALISMAN_TOGUI_RED_TEARS" );
	assert.equal( theme.slots[0].icon, IMAGES + "icon/item/etc/a1.texture" );
	assert.equal(
		theme.slots[1].storyKey,
		"SN_ITEM_TALISMAN_TOGUI_RED_TALISMAN_TT_DESC_STORY"
	);
	// The second theme has nothing and is one slot short of complete.
	assert.equal( collectionBookTheme( model, 2 ).count, 0 );
	// Both slots registered completes the theme (the server's own rule,
	// finding section 4).
	assert.equal(
		collectionBookTheme( collectionBookModel( decoded, [ { themeId: 1, mask: 0b11 } ] ), 1 ).accomplished,
		true
	);
	assert.equal( collectionBookTheme( model, 7 ), null );
});

test("the worker lane keeps the latest snapshot and its revision", () => {
	const lane = createCollectionBook();
	assert.equal( lane.view(), null );
	assert.equal( lane.receive( { opcode: 0x1234, payload: Uint8Array.of() } ), false );
	assert.equal(
		lane.receive( { opcode: OP_COLLECTION_BOOK_SNAPSHOT, payload: snapshot( [ 1, 0b01 ] ) } ),
		true
	);
	assert.deepEqual( [ ...lane.view().themes ], [ { themeId: 1, mask: 1 } ] );
	assert.equal( lane.view().revision, 1 );
	lane.receive( { opcode: OP_COLLECTION_BOOK_SNAPSHOT, payload: snapshot( [ 1, 0b11 ] ) } );
	assert.equal( lane.view().revision, 2 );
	// A malformed snapshot leaves the last feed standing.
	assert.throws( () => lane.receive( { opcode: OP_COLLECTION_BOOK_SNAPSHOT, payload: Uint8Array.of( 4 ) } ) );
	assert.deepEqual( [ ...lane.view().themes ], [ { themeId: 1, mask: 3 } ] );
	lane.clear();
	assert.equal( lane.view(), null );
});

test("the hud offers the book only with both the shard's snapshot and the catalogue", () => {
	const hud = createCollectionBookHud();
	const decoded = decodeCollectionBookCatalog( catalog() );
	const feed = { themes: [ { themeId: 1, mask: 0b01 } ], revision: 1 };
	assert.equal( hud.on(), false );
	assert.equal( hud.reconcile( feed, null ), true );
	assert.equal( hud.on(), false, "no catalogue, no book" );
	assert.equal( hud.reconcile( feed, decoded ), true );
	assert.equal( hud.on(), true );
	const state = hud.state();
	assert.equal( state.theme, 1, "the first catalogue theme starts chosen" );
	assert.equal( state.model.themes[0].count, 1 );

	// The story opens only on a registered slot of the chosen theme.
	hud.openStory( 2 );
	assert.equal( hud.state().story, null );
	hud.openStory( 1 );
	assert.equal( hud.state().story, 1 );
	// Another theme closes it.
	hud.selectTheme( 2 );
	assert.equal( hud.state().story, null );
	assert.equal( hud.state().theme, 2 );
	// A theme the catalogue lacks is not selectable.
	hud.selectTheme( 9 );
	assert.equal( hud.state().theme, 2 );

	// The use box holds the bag row until it answers.
	hud.askUse( 20, 32944 );
	assert.deepEqual( hud.state().ask, { slot: 20, refObjId: 32944 } );
	assert.deepEqual( hud.takeAsk(), { slot: 20, refObjId: 32944 } );
	assert.equal( hud.state().ask, null );

	// The catalogue going away drops everything it joined.
	assert.equal( hud.reconcile( feed, null ), true );
	assert.equal( hud.on(), false );
	assert.equal( hud.state().model, null );
	assert.equal( hud.reconcile( feed, decoded ), true );
	hud.reset();
	assert.equal( hud.on(), false );
});

// ---------------------------------------------------------------------------
// The window, over a layout of the imported file's control keys.

/*
================
layoutControl

One published control record; children are linked after the list is built.
================
*/
function layoutControl( key, parent, type, rect, fields = {} ) {
	return {
		key,
		id: Number( key.split( "/" ).pop() ),
		parent,
		children: [],
		type,
		className: "",
		rect,
		frame: "",
		texture: "",
		text: "",
		textKey: "",
		color: 0xffffffff,
		flags: 0x10100,
		rootWord: 0,
		...fields
	};
}

/*
================
wireChildren

The parent's children in authored order.
================
*/
function wireChildren( controls ) {
	for ( const control of controls ) {
		if ( control.parent === null ) continue;
		controls.find( parent => parent.key === control.parent ).children.push( control.key );
	}
	return controls;
}

/*
================
windowLayout

nifcollectionwnd's control keys and kinds (the dump in the plan).
================
*/
function windowLayout() {
	return decodeResLayout( {
		format: "res-ui-layout",
		version: 1,
		name: "nifcollectionwnd",
		root: "210",
		controls: wireChildren( [
			layoutControl( "210", null, 0, [ 245, 139, 683, 395 ], { frame: "interface/frame/mframe_wnd_" } ),
			layoutControl( "2", "210", 2, [ 285, 207, 603, 280 ], {
				frame: "interface/ifcommon/bg_tile/com_bg_tile_a.ddj"
			} ),
			layoutControl( "6", "210", 1, [ 255, 179, 663, 344 ], {
				frame: "interface/inventory/int_window_"
			} ),
			layoutControl( "7", "210", 2, [ 271, 195, 631, 312 ], {
				frame: "interface/ifcommon/bg_tile/com_bg_tile_b.ddj"
			} ),
			layoutControl( "992", "210", 4, [ 795, 486, 112, 24 ], {
				texture: "interface/ifcommon/com_mid_button02.ddj",
				textKey: "UIIT_CTL_LETTER_WINDOWSCLOSE"
			} ),
			layoutControl( "1087", "210", 18, [ 264, 192, 260, 190 ] ),
			layoutControl( "1087/8", "1087", 3, [ 266, 195, 264, 189 ], {
				frame: "interface/ifcommon/com_blacksquare_"
			} ),
			layoutControl( "1087/11", "1087", 2, [ 270, 199, 256, 181 ], {
				frame: "interface/ifcommon/bg_tile/com_bg_tile_e.ddj"
			} ),
			layoutControl( "1087/143", "1087", 15, [ 269, 198, 245, 24 ], {
				texture: "interface/ifcommon/com_bar02_left.ddj",
				textKey: "UIIT_STT_COLLECTION_WINDOW_THEME"
			} ),
			layoutControl( "1087/980", "1087", 5, [ 514, 198, 16, 24 ], {
				texture: "interface/guild/gil_shape.ddj"
			} ),
			layoutControl( "1087/145", "1087", 13, [ 513, 236, 16, 116 ] ),
			layoutControl( "1087/991", "1087", 15, [ 269, 220, 244, 24 ], {
				className: "CNIFCollectionThemeSlot",
				texture: "interface/ifcommon/com_bar01_left.ddj"
			} ),
			layoutControl( "1087/991/1082", "1087/991", 5, [ 275, 226, 226, 16 ] ),
			layoutControl( "1087/1088", "1087", 15, [ 269, 242, 244, 24 ], {
				className: "CNIFCollectionThemeSlot",
				texture: "interface/ifcommon/com_bar01_left.ddj"
			} ),
			layoutControl( "1087/1088/1082", "1087/1088", 5, [ 274, 247, 226, 16 ] ),
			layoutControl( "1103", "210", 18, [ 264, 386, 246, 96 ] ),
			layoutControl( "1103/9", "1103", 3, [ 266, 388, 264, 89 ], {
				frame: "interface/ifcommon/com_blacksquare_"
			} ),
			layoutControl( "1103/12", "1103", 2, [ 270, 392, 256, 81 ], {
				frame: "interface/ifcommon/bg_tile/com_bg_tile_e.ddj"
			} ),
			layoutControl( "1103/53", "1103", 6, [ 273, 394, 256, 75 ] ),
			layoutControl( "1112", "210", 18, [ 533, 197, 375, 282 ] ),
			layoutControl( "1112/10", "1112", 3, [ 534, 194, 372, 283 ], {
				frame: "interface/ifcommon/com_blacksquare_"
			} ),
			layoutControl( "1112/13", "1112", 2, [ 538, 198, 364, 276 ], {
				frame: "interface/ifcommon/bg_tile/com_bg_tile_e.ddj"
			} ),
			layoutControl( "1112/144", "1112", 15, [ 536, 196, 352, 24 ], {
				texture: "interface/ifcommon/com_bar02_left.ddj",
				textKey: "UIIT_STT_COLLECTION_WINDOW_COLLECTION_CONTENT"
			} ),
			layoutControl( "1112/979", "1112", 5, [ 889, 196, 16, 24 ], {
				texture: "interface/guild/gil_shape.ddj"
			} ),
			layoutControl( "1112/983", "1112", 13, [ 888, 234, 16, 210 ] ),
			layoutControl( "1112/52", "1112", 8, [ 535, 218, 88, 128 ], {
				className: "CNIFCollectionItemSlot"
			} ),
			layoutControl( "1112/52/1001", "1112/52", 3, [ 535, 218, 88, 128 ], {
				frame: "interface/ifcommon/lattice_window/com_lattice_outline_"
			} ),
			layoutControl( "1112/52/1002", "1112/52", 5, [ 538, 221, 83, 123 ], {
				texture: "interface/ifcommon/com_collection_deco_window.ddj"
			} ),
			layoutControl( "1112/57", "1112", 8, [ 623, 218, 88, 128 ], {
				className: "CNIFCollectionItemSlot"
			} ),
			layoutControl( "1112/57/1001", "1112/57", 3, [ 623, 218, 88, 128 ], {
				frame: "interface/ifcommon/lattice_window/com_lattice_outline_"
			} ),
			layoutControl( "1112/57/1002", "1112/57", 5, [ 626, 221, 83, 123 ], {
				texture: "interface/ifcommon/com_collection_deco_window.ddj"
			} )
		] )
	} );
}

/*
================
storyLayout

nifcollectionitemstory's control keys: the backdrop, tile, outline, card,
name, body and close.
================
*/
function storyLayout() {
	return decodeResLayout( {
		format: "res-ui-layout",
		version: 1,
		name: "nifcollectionitemstory",
		root: "212",
		controls: wireChildren( [
			layoutControl( "212", null, 0, [ 467, 118, 454, 568 ], { frame: "interface/frame/mframe_wnd_" } ),
			layoutControl( "2", "212", 2, [ 507, 186, 374, 452 ], {
				frame: "interface/ifcommon/bg_tile/com_bg_tile_a.ddj"
			} ),
			layoutControl( "4", "212", 1, [ 477, 157, 434, 519 ], {
				frame: "interface/inventory/int_window_"
			} ),
			layoutControl( "5", "212", 2, [ 493, 173, 402, 487 ], {
				frame: "interface/ifcommon/bg_tile/com_bg_tile_b.ddj"
			} ),
			layoutControl( "3", "212", 3, [ 491, 346, 407, 280 ], {
				frame: "interface/ifcommon/com_blacksquare_"
			} ),
			layoutControl( "7", "212", 2, [ 495, 350, 399, 272 ], {
				frame: "interface/ifcommon/bg_tile/com_bg_tile_d.ddj"
			} ),
			layoutControl( "25", "212", 3, [ 651, 177, 88, 128 ], {
				frame: "interface/ifcommon/lattice_window/com_lattice_outline_"
			} ),
			layoutControl( "26", "212", 2, [ 655, 181, 80, 120 ], {
				frame: "interface/ifcommon/bg_tile/com_bg_tile_d.ddj"
			} ),
			layoutControl( "27", "212", 5, [ 507, 315, 381, 16 ] ),
			layoutControl( "14", "212", 6, [ 504, 357, 385, 255 ] ),
			layoutControl( "6", "212", 4, [ 642, 637, 112, 24 ], {
				texture: "interface/ifcommon/com_mid_button02.ddj",
				textKey: "UIIT_CTL_LETTER_WINDOWSCLOSE"
			} )
		] )
	} );
}

const COPY = {
	SN_THEME_A: "Theme A",
	SN_THEME_A_TT_DESC: "The red village's story.",
	SN_THEME_B: "Theme B",
	SN_THEME_B_TT_DESC: "The second theme's story.",
	SN_ITEM_TALISMAN_TOGUI_RED_TEARS: "Red Tears",
	SN_ITEM_TALISMAN_TOGUI_RED_TALISMAN: "Red Talisman",
	SN_ITEM_TALISMAN_TOGUI_RED_TEARS_TT_DESC_STORY: "A story about the first talisman.",
	UIIT_STT_COLLECTION_WINDOW_THEME: "Theme",
	UIIT_STT_COLLECTION_WINDOW_COLLECTION_CONTENT: "Collection",
	UIIT_CTL_LETTER_WINDOWSCLOSE: "Close"
};

/*
================
viewState

A joined hud state with the given masks and story slot.
================
*/
/**
 * @param {readonly { themeId: number, mask: number }[]} masks
 * @param {number | null} [story]
 */
function viewState( masks, story = null ) {
	const hud = createCollectionBookHud();
	hud.reconcile( { themes: masks, revision: 1 }, decodeCollectionBookCatalog( catalog() ) );
	if ( story !== null ) hud.openStory( story );
	return hud.state();
}

test("the window draws the themes, the cards and the count", () => {
	const window = windowLayout(), story = storyLayout();
	assert.deepEqual( collectionBookWindowSize( window ), [ 683, 395 ] );
	assert.deepEqual( collectionBookWindowSize( null ), [ 683, 395 ] );
	assert.deepEqual( collectionBookStorySize( story ), [ 454, 568 ] );
	// Both layouts share one authored coordinate space: window root 210
	// stands at 245,139 and story root 212 at 467,118, so the story window
	// opens 222 right of and 21 above the book wherever the book stands,
	// beside it rather than over its middle.
	assert.deepEqual( collectionBookStoryOrigin( window, story, [ 1000, 500 ] ), [ 1222, 479 ] );
	assert.deepEqual( collectionBookStoryOrigin( window, story, [ 0, 21 ] ), [ 222, 0 ] );

	const ops = collectionBookView( {
		origin: [ 10, 20 ],
		state: viewState( [ { themeId: 1, mask: 0b01 } ] ),
		copy: key => COPY[key] ?? "",
		measure: () => 10,
		window,
		story,
		storyOrigin: null
	} );
	// The window opens with its authored background stack (#5818): tile,
	// int_window_ ring, tile - the textured interior inside the chrome.
	const opening = ops.slice( 0, 3 );
	assert.deepEqual( opening.map( op => op.kind ), [ "tile", "frame", "tile" ] );
	assert.equal( opening[0].path, IMAGES + "interface/ifcommon/bg_tile/com_bg_tile_a.texture" );
	assert.equal( opening[1].prefix, "Media/interface/inventory/int_window_" );
	assert.equal( opening[2].path, IMAGES + "interface/ifcommon/bg_tile/com_bg_tile_b.texture" );

	const texts = ops.filter( op => op.kind === "text" ).map( op => op.value );
	assert.ok( texts.includes( "Theme" ), "the theme header is the layout's caption" );
	assert.ok( texts.includes( "Collection" ) );
	assert.ok( texts.includes( "Theme A" ) );
	assert.ok( texts.includes( "Theme B" ) );
	assert.ok( texts.includes( "1/2" ), "the selected theme's count" );
	assert.ok( texts.includes( "The red village's story." ) );

	// The chosen theme's two bars, and its slot 1 lit with the big icon;
	// slot 2 keeps the native "?" card.
	const images = ops.filter( op => op.kind === "image" ).map( op => op.path );
	assert.ok( images.includes( IMAGES + "icon/item/etc/a1.texture" ) );
	assert.ok( images.includes( IMAGES + "interface/ifcommon/com_collection_deco_window.texture" ) );
	assert.ok(
		images.includes( IMAGES + "interface/ifcommon/com_bar01select_left.texture" ),
		"the chosen row's select bar"
	);
	const buttons = ops.filter( op => op.kind === "button" );
	assert.deepEqual(
		buttons.map( op => op.id ),
		[
			"collection-book-theme:1",
			"collection-book-theme:2",
			"collection-book-slot:1",
			COLLECTION_BOOK_CLOSE_ID
		]
	);
	// The HUD chrome's title-bar X owns the panel close id; the window's
	// own Close must not repeat it, or the frame holds a duplicate control
	// identity and the runtime stops.
	assert.ok( !buttons.some( op => op.id === "close-window:Collection Book" ) );
	assert.equal( buttons[2].label, "Red Tears", "the card is labelled by its display name" );

	const pictures = windowOpPictures( ops );
	assert.ok( pictures.includes( IMAGES + "icon/item/etc/a1.texture" ) );
});

test("a registered slot's click opens its story window", () => {
	const window = windowLayout(), story = storyLayout();
	const ops = collectionBookView( {
		origin: [ 10, 20 ],
		state: viewState( [ { themeId: 1, mask: 0b11 } ], 1 ),
		copy: key => COPY[key] ?? "",
		measure: () => 10,
		window,
		story,
		storyOrigin: [ 600, 100 ]
	} );
	const texts = ops.filter( op => op.kind === "text" ).map( op => op.value );
	assert.ok( texts.includes( "[Red Tears]" ), "the story window names its talisman" );
	assert.ok( texts.includes( "A story about the first talisman." ) );
	const buttons = ops.filter( op => op.kind === "button" ).map( op => op.id );
	assert.ok( buttons.includes( "collection-book-slot:1" ) );
	assert.ok( buttons.includes( "collection-book-story-close" ) );
	assert.ok( texts.includes( "2/2" ) );
	// The story window stands on its own authored background stack: its
	// bg_tile_a lands at the story origin, beside the main window's.
	const storyTiles = ops.filter( op =>
		op.kind === "tile" && op.path === IMAGES + "interface/ifcommon/bg_tile/com_bg_tile_a.texture"
	);
	assert.equal( storyTiles.length, 2 );
	assert.ok(
		storyTiles.some( op => op.rect.join() === [ 600 + 507 - 467, 100 + 186 - 118, 374, 452 ].join() ),
		"the story's background tile is at its origin"
	);
});

test("an unregistered slot opens no story and draws no icon", () => {
	const window = windowLayout(), story = storyLayout();
	const ops = collectionBookView( {
		origin: [ 10, 20 ],
		state: viewState( [ { themeId: 1, mask: 0b10 } ], null ),
		copy: key => COPY[key] ?? "",
		measure: () => 10,
		window,
		story,
		storyOrigin: null
	} );
	// Mask 0b10 is slot 2: its card opens, slot 1's stays the "?" card.
	const buttons = ops.filter( op => op.kind === "button" ).map( op => op.id );
	assert.ok( !buttons.includes( "collection-book-slot:1" ) );
	assert.ok( buttons.includes( "collection-book-slot:2" ) );
	const pictures = windowOpPictures( ops );
	assert.ok( !pictures.includes( IMAGES + "icon/item/etc/a1.texture" ) );
	assert.ok( pictures.includes( IMAGES + "icon/item/etc/a2.texture" ) );
});

test("the view needs a viewState with a model", () => {
	const window = windowLayout(), story = storyLayout();
	const empty = createCollectionBookHud().state();
	const ops = collectionBookView( {
		origin: [ 0, 0 ],
		state: empty,
		copy: key => COPY[key] ?? "",
		measure: () => 10,
		window,
		story,
		storyOrigin: null
	} );
	assert.deepEqual(
		ops.filter( op => op.kind === "button" ).map( op => op.id ),
		[ COLLECTION_BOOK_CLOSE_ID ],
		"no theme or slot without a model; the window's own Close stays"
	);
	assert.ok( ops.some( op => op.kind === "text" && op.value === "Theme" ), "the headers still draw" );
});

test("the stretch borders, scroll bars and text boards follow the controls' classes", () => {
	const window = windowLayout(), story = storyLayout();
	const ops = collectionBookView( {
		origin: [ 0, 0 ],
		state: viewState( [ { themeId: 1, mask: 0b11 } ], 1 ),
		copy: key => COPY[key] ?? "",
		measure: value => 7 * [ ...value ].length,
		window,
		story,
		storyOrigin: [ 600, 100 ]
	} );
	// Every CNIFStretch (.2dt type 3) is the six-piece stretch border, named
	// by its archive stem so the op loop resolves real pieces; the only
	// eight-piece frame rings are the two windows' int_window_ backgrounds.
	const borders = ops.filter( op => op.kind === "stretch" || op.kind === "frame" );
	assert.ok( borders.length > 0 );
	for ( const op of borders ) {
		if ( op.kind === "frame" ) continue;
		assert.match(
			op.prefix,
			/^Media\/interface\/ifcommon\/(com_blacksquare_|lattice_window\/com_lattice_outline_)$/
		);
	}
	assert.deepEqual(
		borders.filter( op => op.kind === "frame" ).map( op => op.prefix ),
		[ "Media/interface/inventory/int_window_", "Media/interface/inventory/int_window_" ]
	);
	// Both authored CNIFVerticalScroll controls draw their track.
	const tracks = ops.filter( op => op.kind === "image" && op.path.endsWith( "com_scroll_bar.texture" ) );
	assert.deepEqual( tracks.map( op => op.rect ), [ [ 513 - 245, 236 - 139, 16, 132 ], [
		888 - 245,
		234 - 139,
		16,
		226
	] ] );
	// A theme name is cut at its static, never drawn over the scroll bar.
	const name = ops.find( op => op.kind === "text" && op.value === COPY.SN_THEME_A );
	assert.ok( name?.clip, "the theme name carries its board" );
	assert.ok( name.clip[0] + name.clip[2] <= 513 - 245, "the board ends before the scroll bar" );
	// The description is a CNIFEdit board: every line is clipped to the box.
	const body = [ 273 - 245, 394 - 139, 256, 75 ];
	const lines = ops.filter( op => op.kind === "text" && op.clip && op.clip[1] === body[1] );
	assert.ok( lines.length > 0 );
	for ( const op of lines ) assert.deepEqual( op.clip, body );
	// Both Close buttons carry their caption on the face: the op loop
	// draws a button's art, never its label.
	for ( const id of [ COLLECTION_BOOK_CLOSE_ID, "collection-book-story-close" ] ) {
		const button = ops.find( op => op.kind === "button" && op.id === id );
		assert.ok( button, id );
		assert.ok(
			ops.some( op =>
				op.kind === "text" && op.value === "Close" && op.rect.every( ( v, i ) => v === button.rect[i] )
			),
			id + " shows its caption"
		);
	}
});
