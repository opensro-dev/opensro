/*
===========================================================================

item-mall-silk-lists.test.mjs - the mall's Buying and Obtained lists open

Owner, 2026-12-12: pressing either list in F10 stopped the client with
"Runtime failed: Error: Missing native Item Mall control 40". The
production HUD (ui-fixture) opens the renewal mall and presses each list;
the page must draw its title and the period combo.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";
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
