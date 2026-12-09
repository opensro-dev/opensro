/*
===========================================================================

item-mall-wear.test.mjs - Wear on an avatar offer dresses the mannequin

Drives the production HUD (ui-fixture) through the renewal mall's avatar
dress tab to the offer popup's Wear control and pins the request the HUD
hands the mannequin. The renderer-side commit and draw have their own
coverage (mall-preview.test.mjs, tests/browser/item-mall.test.mjs); this
one guards the click chain itself (#5919).

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";
const { MALL_PREVIEW_GID } = await import( "../../src/engine/runtime/characters/mall-preview.ts" );

// A shipped avatar dress (SN_ITEM_MALL_AVATAR_M_EU_WEDDING) the mannequin
// can wear on any body in the roster's dress catalogue.
const DRESS_ID = 23295;
// The renewal rail's avatar category (a click opens it) and its dress
// sub-category, in the order the shipped category list presents them.
const AVATAR_CATEGORY = "item-mall-rail:1", DRESS_TAB = "item-mall-tab:1";

test("Wear on an avatar dress asks the mannequin to dress", () => {
	const f = uiFixture();
	try {
		f.state.gameplay.itemMall = {
			silk: 100,
			giftSilk: 0,
			earnedSilk: 0,
			points: 0,
			pending: false,
			revision: 1,
			tabs: [
				{ shop: 1, tab: 1, category: "MALL_AVATAR", label: "UIIT_STT_SILKMALL_HAT" },
				{ shop: 1, tab: 2, category: "MALL_AVATAR", label: "UIIT_STT_SILKMALL_DRESS" }
			],
			offers: [ {
				group: 1,
				shop: 1,
				tab: 2,
				slot: 0,
				packageId: 100,
				name: "SN_ITEM_MALL_AVATAR_M_EU_WEDDING",
				description: "",
				icon: "item/avatar/avatar_m_eu_wedding.ddj",
				silk: 10,
				giftSilk: 0,
				currencyMask: 22,
				allowsPoints: true,
				purchaseLimit: 1,
				itemIds: [ DRESS_ID ]
			} ]
		};
		let now = 1000;
		const step = () => {
			now += 50;
			f.ui.mallPreviewState( { wearable: [ DRESS_ID ], gid: MALL_PREVIEW_GID } );
			f.ui.step( f.state, now );
		};
		const controls = () => f.presented()?.controls ?? [];
		step();
		f.ui.event( { kind: "key", code: "F10" } );
		for ( let i = 0; i < 20; i++ ) step();
		f.ui.event( { kind: "activate", id: AVATAR_CATEGORY } );
		for ( let i = 0; i < 6; i++ ) step();
		f.ui.event( { kind: "activate", id: DRESS_TAB } );
		for ( let i = 0; i < 6; i++ ) step();
		assert.ok(
			controls().some( c => c.id === "item-mall-popup:0" ),
			"the dress card offers its popup"
		);
		f.ui.event( { kind: "activate", id: "item-mall-popup:0" } );
		for ( let i = 0; i < 6; i++ ) step();
		const wear = controls().find( c => c.id === "item-mall-wear:0" );
		assert.ok( wear, "the dress popup offers Wear" );
		assert.equal( wear.disabled, false, "Wear is enabled for a wearable dress" );
		f.ui.event( { kind: "activate", id: "item-mall-wear:0" } );
		for ( let i = 0; i < 4; i++ ) step();
		assert.deepEqual( f.ui.mallPreview(), [ DRESS_ID ], "Wear asks the mannequin to dress" );
	} finally {
		f.dispose();
	}
});
