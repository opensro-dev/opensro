/*
===========================================================================

collection-book-ui.test.mjs - the Collection Book's box, entry and window

#4898, a v1.188 port behind the shard's SRO_CAP110_TEMPLE. Using a
talisman asks first (port choice 2: the native RECORD_CONFIRM text); Yes
sends the ordinary use with the confirmed marker, and while the ask
stands it is modal. The Features menu offers the book only on a shard that
runs it (the port's 0x3FD4 snapshot), with the catalogue published and
both window layouts decoded. These tests drive the production UI: use the
item, read the published controls, click through them.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

// TID 3/3/12/5 packed as the client's type word.
const TALISMAN_FLAGS = 3 << 2 | 3 << 5 | 12 << 7 | 5 << 11;
const BAG_SLOT = 20;
const REF = 32944;
const EQUIPMENT_SLOTS = 13;
const CATALOG_PATH = "/assets/data/collection-book.json";
// The two windows the later client's build publishes (#5148).
const WINDOW_LAYOUT_PATH = "/assets/data/res-ui-v1696/nifcollectionwnd.json";
const STORY_LAYOUT_PATH = "/assets/data/res-ui-v1696/nifcollectionitemstory.json";

/*
================
catalog

The published catalogue's shape (temple_talisman_import.py's
book_catalog): one theme of two slots, one of them the bag's talisman.
================
*/
function catalog() {
	return {
		format: "opensro-collection-book-v1",
		imageRoot: "/assets/images/Media_extracted/",
		underbarIcon: "interface/underbar/ub_new_icon_collection.ddj",
		themes: [
			{
				id: 1,
				codeName: "THEME_GOD_TOGUI_RED_BLOOD",
				nameKey: "SN_THEME_GOD_TOGUI_RED_BLOOD",
				descKey: "SN_THEME_GOD_TOGUI_RED_BLOOD_TT_DESC",
				completeNum: 2
			}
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
			}
		]
	};
}

/*
================
layoutFile

One published res_ui layout, as the asset step writes it. The menu gate
only needs it to decode; these tests never open the window over it.
================
*/
function layoutFile( name ) {
	return Buffer.from( JSON.stringify( {
		format: "res-ui-layout",
		version: 1,
		name,
		root: "1",
		controls: [ {
			key: "1",
			id: 1,
			parent: null,
			children: [],
			type: 0,
			className: "",
			rect: [ 0, 0, 10, 10 ],
			frame: "",
			texture: "",
			text: "",
			textKey: "",
			color: 4294967295,
			flags: 0,
			rootWord: 0
		} ]
	} ) );
}

/*
================
fixture

A world whose bag holds the given talisman rows; withCatalogue publishes
the book's data, layouts publishes its two layouts, without either the
asset build never staged them. feed is the shard's snapshot (none on a
shard without the book). quickSlots binds hotbar rows to the bag.
================
*/
/**
 * @param {{
 *   withCatalogue?: boolean,
 *   layouts?: boolean,
 *   feed?: import("../../src/engine/contracts/collection-book.ts").CollectionBookFeed | null,
 *   openInventory?: boolean,
 *   bag?: readonly { slot: number, refObjId: number }[],
 *   quickSlots?: readonly { slot: number, kind: number, payload: number }[] | null
 * }} [options]
 */
function fixture(
	{
		withCatalogue = true,
		layouts = true,
		feed = null,
		openInventory = true,
		bag = [ { slot: BAG_SLOT, refObjId: REF } ],
		quickSlots = null
	} = {}
) {
	const sent = [];
	/** @type {Record<string, Buffer | { absent: true }>} */
	const published = {};
	published[CATALOG_PATH] = withCatalogue ? Buffer.from( JSON.stringify( catalog() ) ) : { absent: true };
	if ( layouts ) {
		published[WINDOW_LAYOUT_PATH] = layoutFile( "nifcollectionwnd" );
		published[STORY_LAYOUT_PATH] = layoutFile( "nifcollectionitemstory" );
	} else {
		// Absent by the manifest, whatever the tree under test holds: a build
		// with the later client publishes both layouts, so leaving the paths
		// to the generated tree made these tests depend on which build ran.
		published[WINDOW_LAYOUT_PATH] = { absent: true };
		published[STORY_LAYOUT_PATH] = { absent: true };
	}
	const f = uiFixture(
		command => sent.push( command ),
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		published
	);
	Object.assign( f.state.gameplay, {
		inventorySlotCount: 45,
		inventory: bag.map( row => ({
			slot: row.slot,
			refObjId: row.refObjId,
			typeFlags: TALISMAN_FLAGS,
			quantity: 1
		}) ),
		...(feed ? { collectionBook: feed } : {})
	} );
	if ( quickSlots ) /** @type {any} */ (f.state.gameplay).quickSlots = quickSlots;
	for ( let i = 0; i < 6; i++ ) f.ui.step( f.state, i );
	if ( openInventory ) {
		f.ui.event( { kind: "activate", id: "open-window:Inventory" } );
		f.ui.step( f.state, 7 );
	}
	return { f, sent };
}

/*
================
controls

The controls the HUD published for one frame.
================
*/
function controls( f, now ) {
	const semantics = f.ui.step( f.state, now );
	assert.ok( semantics, "no frame published" );
	return semantics.controls;
}

/*
================
menuIds

The Features menu's entry ids the HUD published for one frame. A
retained frame publishes nothing, so opening the Option window first
makes this one new.
================
*/
function menuIds( f, now ) {
	f.ui.event( { kind: "activate", id: "open-window:Option" } );
	const semantics = f.ui.step( f.state, now );
	assert.ok( semantics, "no frame published" );
	return (semantics.featureMenu ?? []).map( entry => entry.id );
}

/*
================
itemUses

The item-use commands the UI sent.
================
*/
function itemUses( sent ) {
	return sent.filter( command => command.command?.kind === "item-use" );
}

test("using a talisman asks before it registers", () => {
	const { f, sent } = fixture();
	try {
		f.ui.event( { kind: "double-activate", id: "slot:" + BAG_SLOT } );
		const ids = controls( f, 8 ).map( control => control.id );
		assert.ok( ids.includes( "collection-book-yes" ), "the confirm's Yes is missing" );
		assert.ok( ids.includes( "collection-book-no" ), "the confirm's No is missing" );
		assert.equal( itemUses( sent ).length, 0, "the use must wait for the box" );
	} finally {
		f.dispose();
	}
});

test("the box's Yes sends the confirmed ordinary use", () => {
	const { f, sent } = fixture();
	try {
		f.ui.event( { kind: "double-activate", id: "slot:" + BAG_SLOT } );
		controls( f, 8 );
		f.ui.event( { kind: "activate", id: "collection-book-yes" } );
		const uses = itemUses( sent );
		assert.equal( uses.length, 1 );
		assert.equal( uses[0].command.slot, BAG_SLOT );
		assert.equal( uses[0].command.collectionBook, true );
		const ids = controls( f, 9 ).map( control => control.id );
		assert.ok( !ids.includes( "collection-book-yes" ), "the box is still up after Yes" );
	} finally {
		f.dispose();
	}
});

test("the box's No sends nothing", () => {
	const { f, sent } = fixture();
	try {
		f.ui.event( { kind: "double-activate", id: "slot:" + BAG_SLOT } );
		controls( f, 8 );
		f.ui.event( { kind: "activate", id: "collection-book-no" } );
		assert.equal( itemUses( sent ).length, 0 );
		const ids = controls( f, 9 ).map( control => control.id );
		assert.ok( !ids.includes( "collection-book-no" ) );
	} finally {
		f.dispose();
	}
});

test("a second quickslot use while asking keeps the first ask and sends nothing", () => {
	const { f, sent } = fixture( {
		openInventory: false,
		bag: [ { slot: BAG_SLOT, refObjId: REF }, { slot: BAG_SLOT + 1, refObjId: REF + 1 } ],
		quickSlots: [
			{ slot: 1, kind: 0x46, payload: BAG_SLOT - EQUIPMENT_SLOTS },
			{ slot: 2, kind: 0x46, payload: BAG_SLOT + 1 - EQUIPMENT_SLOTS }
		]
	} );
	try {
		f.ui.event( { kind: "key", code: "Digit1" } );
		const ids = controls( f, 8 ).map( control => control.id );
		assert.ok( ids.includes( "collection-book-yes" ), "the first use did not ask" );
		assert.equal( itemUses( sent ).length, 0 );

		// The box is modal: the second hotbar use is swallowed, not
		// re-asked and not sent.
		f.ui.event( { kind: "key", code: "Digit2" } );
		assert.equal( itemUses( sent ).length, 0, "the second use went out while the box stood" );
		// The stored ask is still the first row: Yes sends its slot.
		f.ui.event( { kind: "activate", id: "collection-book-yes" } );
		const uses = itemUses( sent );
		assert.equal( uses.length, 1 );
		assert.equal( uses[0].command.slot, BAG_SLOT, "the second use replaced the first ask" );
	} finally {
		f.dispose();
	}
});

test("Escape cancels the ask alone, not the window under it", () => {
	const { f, sent } = fixture();
	try {
		f.ui.event( { kind: "double-activate", id: "slot:" + BAG_SLOT } );
		const ids = controls( f, 8 ).map( control => control.id );
		assert.ok( ids.includes( "collection-book-yes" ) );

		f.ui.event( { kind: "key", code: "Escape" } );
		const after = controls( f, 9 ).map( control => control.id );
		assert.ok( !after.includes( "collection-book-yes" ), "the box survived Escape" );
		assert.ok( !after.includes( "collection-book-no" ) );
		assert.equal( f.ui.stats().panel, "Inventory", "Escape closed the window under the ask" );
		assert.equal( itemUses( sent ).length, 0 );
	} finally {
		f.dispose();
	}
});

test("Yes after the asked row vanished sends nothing", () => {
	const { f, sent } = fixture();
	try {
		f.ui.event( { kind: "double-activate", id: "slot:" + BAG_SLOT } );
		controls( f, 8 );
		f.state.gameplay.inventory = [];
		f.ui.event( { kind: "activate", id: "collection-book-yes" } );
		assert.equal( itemUses( sent ).length, 0, "a vanished row's use was sent" );
		const ids = controls( f, 9 ).map( control => control.id );
		assert.ok( !ids.includes( "collection-book-yes" ), "the box outlived its row" );
	} finally {
		f.dispose();
	}
});

test("Yes after the asked row moved sends nothing", () => {
	const { f, sent } = fixture();
	try {
		f.ui.event( { kind: "double-activate", id: "slot:" + BAG_SLOT } );
		controls( f, 8 );
		const asked = f.state.gameplay.inventory[0];
		f.state.gameplay.inventory = [ { ...asked, slot: BAG_SLOT + 2 } ];
		f.ui.event( { kind: "activate", id: "collection-book-yes" } );
		assert.equal( itemUses( sent ).length, 0, "the moved row's old slot was used" );
	} finally {
		f.dispose();
	}
});

test("the Features menu offers the book only while the shard runs it", () => {
	const withBook = fixture( {
		feed: { themes: [ { themeId: 1, mask: 0b01 } ], revision: 1 },
		openInventory: false
	} );
	try {
		const ids = menuIds( withBook.f, 8 );
		assert.ok( ids.includes( "toggle-window:Collection Book" ), "the book's menu entry is missing" );
	} finally {
		withBook.f.dispose();
	}
	const without = fixture( { openInventory: false } );
	try {
		const ids = menuIds( without.f, 8 );
		assert.ok( ids.includes( "toggle-window:Title" ), "the menu stands" );
		assert.ok( !ids.includes( "toggle-window:Collection Book" ), "a shard without the book offered it" );
	} finally {
		without.f.dispose();
	}
});

test("the menu entry waits for both window layouts", () => {
	const { f } = fixture( {
		layouts: false,
		feed: { themes: [ { themeId: 1, mask: 0b01 } ], revision: 1 },
		openInventory: false
	} );
	try {
		const ids = menuIds( f, 8 );
		assert.ok( !ids.includes( "toggle-window:Collection Book" ), "the entry opened an empty frame" );
	} finally {
		f.dispose();
	}
});

test("the book's menu entry opens and closes its window", () => {
	const { f } = fixture( { layouts: false, feed: { themes: [], revision: 1 } } );
	try {
		f.ui.event( { kind: "activate", id: "toggle-window:Collection Book" } );
		assert.equal( f.ui.stats().panel, "Collection Book" );
		const ids = controls( f, 8 ).map( control => control.id );
		assert.ok( ids.includes( "close-window:Collection Book" ), "the window has no close" );
		f.ui.event( { kind: "activate", id: "close-window:Collection Book" } );
		controls( f, 9 );
		assert.equal( f.ui.stats().panel, "" );
	} finally {
		f.dispose();
	}
});
