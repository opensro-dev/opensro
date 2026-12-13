/*
===========================================================================

item-mall-silk-lists.test.mjs - the mall's Buying and Obtained lists open

Owner, 2026-12-12: pressing either list in F10 stopped the client with
"Runtime failed: Error: Missing native Item Mall control 40". The
production HUD (ui-fixture) opens the renewal mall and presses each list;
the page must draw its title and the period combo. Later that day the
goods cards beneath showed through the page's header: the page now stands
on an opaque backdrop, as the native list is its own window.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { fontAtlas, uiFixture } from "../helpers/ui-fixture.mjs";
import "../helpers/native-source-loader.mjs";

// The renewal window's Buying List and Obtained List buttons (ui.ts).
const LISTS = [ "item-mall-silk-open", "item-mall-silk-receive" ];
// The silk page's period combo (CIFSilkBuyList, shop layout control 70).
const PERIOD_COMBO = "item-mall-silk-combo";
const STEP_MS = 50, SETTLE_STEPS = 20;
// The classic shop's own sections, whose numbers the shop's draw reads.
const SHOP_SECTIONS = [ "Create", "ShopDescription", "ShopMain", "ShopSlot", "PageManager", "ShopZzimBtn" ];

/*
================
mallFixture

The production HUD with the mall open on its home page.
================
*/
function mallFixture() {
	const f = uiFixture();
	f.state.gameplay.itemMall = {
		silk: 100,
		giftSilk: 0,
		earnedSilk: 0,
		points: 0,
		pending: false,
		revision: 1,
		tabs: [ { shop: 1, tab: 1, category: "MALL_AVATAR", label: "UIIT_STT_SILKMALL_HAT" } ],
		offers: []
	};
	let now = 1000;
	const step = ( count = 6 ) => {
		for ( let i = 0; i < count; i++ ) f.ui.step( f.state, now += STEP_MS );
	};
	step( 1 );
	f.ui.event( { kind: "key", code: "F10" } );
	step( SETTLE_STEPS );
	return { f, step, controls: () => f.presented()?.controls ?? [] };
}

for ( const list of LISTS ) {
	test(`${list}: the silk list page draws`, () => {
		const { f, step, controls } = mallFixture();
		try {
			assert.ok( controls().some( c => c.id === list ), `the mall offers ${list}` );
			f.ui.event( { kind: "activate", id: list } );
			step();
			assert.ok( controls().some( c => c.id.startsWith( PERIOD_COMBO ) ), "the period combo draws" );
			const close = "item-mall-silk-close";
			assert.equal( controls().filter( c => c.id === close ).length, 1 );
			f.ui.event( { kind: "activate", id: close } );
			step();
			assert.ok( controls().some( c => c.id === list ) );
			assert.ok( !controls().some( c => c.id.startsWith( PERIOD_COMBO ) ) );
			f.ui.event( { kind: "activate", id: list } );
			step();
			f.ui.event( { kind: "key", code: "Escape" } );
			step();
			assert.ok( controls().some( c => c.id === list ) );
			assert.ok( !controls().some( c => c.id === close ) );
		} finally {
			f.dispose();
		}
	});
}

test("the silk list's sections follow the shop's own, so the shop keeps its section numbers", async () => {
	const { ITEM_MALL_SILK_FIRST_SECTION, nativeWindowSections } = await import(
		"../../src/engine/foundation/ui/native-window-sections.ts"
	);
	const sections = nativeWindowSections( "ifitemmallshop" ) ?? [];
	assert.deepEqual( sections.slice( 0, ITEM_MALL_SILK_FIRST_SECTION ), SHOP_SECTIONS );
	assert.equal( sections[ITEM_MALL_SILK_FIRST_SECTION], "SilkInquiryBtn" );
});

/*
================
contains
================
*/
function contains( outer, inner ) {
	return inner[0] >= outer[0] && inner[1] >= outer[1] && inner[0] + inner[2] <= outer[0] + outer[2] &&
		inner[1] + inner[3] <= outer[1] + outer[3];
}

for ( const list of LISTS ) {
	test(`${list}: the page stands on an opaque backdrop, its text above it`, () => {
		const { f, step, controls } = mallFixture();
		try {
			f.ui.event( { kind: "activate", id: list } );
			step();
			const combo = controls().find( c => c.id.startsWith( PERIOD_COMBO ) );
			assert.ok( combo );
			const quads = f.scenes.at( -1 )?.quads ?? [];
			const backdrop = quads.findIndex( q =>
				!q.texture && q.color.every( ( value, channel ) => value === (channel === 3 ? 1 : 0) ) &&
				contains( q.rect, combo.rect )
			);
			assert.ok( backdrop >= 0, "an opaque backdrop covers the page" );
			const page = quads[backdrop].rect;
			const textAbove = quads.slice( backdrop + 1 ).filter( q =>
				q.texture === fontAtlas.image && contains( page, q.rect )
			);
			assert.ok( textAbove.length > 0, "the page's own text draws above it" );
		} finally {
			f.dispose();
		}
	});
}
