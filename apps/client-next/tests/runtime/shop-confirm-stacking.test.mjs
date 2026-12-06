/*
===========================================================================

shop-confirm-stacking.test.mjs - the buy confirmation above the shop

The store confirmation is a message box: natively it is re-focused
above ordinary windows (the message-box stack), so where it overlaps
the shop window it must paint after the shop's quads and its Buy and
Cancel controls must be the topmost at their centres. The report
behind issue #5172 showed it under the shop; three investigations
read the order without pinning it in a test. This file pins it.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { publishedAssetExistsSync } from "../../../../scripts/lib/publishedAsset.mjs";

// The fixture opens the production windows from the published tree;
// without it there is no shop to stack (CI's source lane has none).
const ASSETS_HERE = publishedAssetExistsSync( "/assets/fonts/native-ui-font-atlas.json" );

/*
================
load
================
*/
async function load( file ) {
	return import( sourceFileUrl( file ).href );
}
const { topmostControlAt } = await load( "src/engine/foundation/ui/hit-test.ts" );

// The merchant and the offer the confirmation is opened for.
const MERCHANT_GID = 17, OFFER_REF = 3630;

test( "the buy confirmation paints after the shop and takes its clicks", {
	skip: ASSETS_HERE ? false : "needs the generated asset tree"
}, () => {
	const sent = [], f = uiFixture( c => sent.push( c.command ) );
	try {
		const game = f.state.gameplay;
		game.target = MERCHANT_GID;
		game.targetCapabilities = 1;
		game.inventorySlotCount = 109;
		game.equipmentSlotCount = 13;
		game.progression = { gold: "5000", masteries: [] };
		game.inventory = [ {
			slot: 13,
			refObjId: OFFER_REF,
			name: "Potion",
			quantity: 4,
			typeFlags: 0x8ec,
			plus: 0,
			durability: 0,
			variance: "0",
			magic: []
		} ];
		f.state.entities.push( { ...f.state.entities[0], gid: MERCHANT_GID, kind: "npc", name: "Merchant" } );
		let now = 0;
		const step = () => f.ui.step( f.state, now += 100 );
		const click = id => {
			f.ui.event( { kind: "activate", id } );
			return step();
		};
		step();
		click( "shop-open" );
		game.shop = {
			npc: MERCHANT_GID,
			name: "Merchant",
			offers: [ { tab: 0, slot: 2, refObjId: OFFER_REF, name: "Potion", price: "60", maxStack: 50 } ]
		};
		game.shopCompletionRevision = 1;
		step();
		const output = click( "shop-offer:0" );
		assert.ok( output, "clicking the first shop offer produced a frame" );
		const trade = output.controls.find( c => c.id === "shop-trade" );
		const cancel = output.controls.find( c => c.id === "shop-cancel" );
		assert.ok( trade && cancel, "the buy confirmation is open" );
		// Where the dialog sits, its buttons are the topmost controls:
		// a shop control under them would take the click instead.
		for ( const control of [ trade, cancel ] ) {
			const cx = control.rect[0] + control.rect[2] / 2, cy = control.rect[1] + control.rect[3] / 2;
			assert.equal( topmostControlAt( output.controls, cx, cy )?.id, control.id );
		}
		// Paint order: the confirmation's plate (the message-box frame)
		// is emitted after the shop window's own art (its tabs and its
		// buy-back pane are the shop's last draws), so the shop can
		// never cover it where they overlap.
		const quads = f.scenes.at( -1 ).quads;
		const plate = quads.findIndex( q => q.texture?.includes( "msgbox2_window" ) );
		assert.ok( plate >= 0, "the confirmation plate was drawn" );
		const shopLast = quads.findLastIndex( q =>
			q.texture?.includes( "com_short_tab" ) || q.texture?.includes( "com_redeem_window" )
		);
		assert.ok( shopLast >= 0 && plate > shopLast, "the confirmation plate follows the shop's quads" );
	} finally {
		f.dispose();
	}
} );
