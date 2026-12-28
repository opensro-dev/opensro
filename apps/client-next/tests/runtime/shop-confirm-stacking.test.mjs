/*
===========================================================================

shop-confirm-stacking.test.mjs - the buy confirmation above the shop

The store confirmation is a message box: natively it is re-focused
above ordinary windows (the message-box stack), so where it overlaps
the shop window it must paint after the shop's quads and its Buy and
Cancel controls must be the topmost at their centres. The report
behind issue #5172 showed it under the shop; three investigations
read the order without pinning it in a test. This file pins it, and
that the box moves from where it stands when it is dragged.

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
const { SHOP_CURRENCY_GOLD, SHOP_CURRENCY_HONOR } = await load(
	"src/engine/foundation/gameplay/commerce.ts"
);

// The merchant and the offer the confirmation is opened for.
const MERCHANT_GID = 17, OFFER_REF = 3630;

/*
================
confirmation

The merchant's buy confirmation for one offer, opened in the production UI.
more replaces parts of the offer, game parts of the character.
================
*/
function confirmation( more = {}, game = {} ) {
	const f = uiFixture( () => {} );
	const offer = { tab: 0, slot: 2, refObjId: OFFER_REF, name: "Potion", price: "60", maxStack: 50, ...more };
	Object.assign( f.state.gameplay, {
		target: MERCHANT_GID,
		targetCapabilities: 1,
		inventorySlotCount: 109,
		equipmentSlotCount: 13,
		progression: { gold: "5000", masteries: [] },
		inventory: [],
		...game
	} );
	f.state.entities.push( { ...f.state.entities[0], gid: MERCHANT_GID, kind: "npc", name: "Merchant" } );
	let now = 0;
	/** @type {any} */ let output = null;
	const send = event => {
		if ( event ) f.ui.event( event );
		output = f.ui.step( f.state, now += 100 ) ?? output;
		return output;
	};
	send( null );
	send( { kind: "activate", id: "shop-open" } );
	f.state.gameplay.shop = { npc: MERCHANT_GID, name: "Merchant", offers: [ offer ] };
	f.state.gameplay.shopCompletionRevision = 1;
	send( null );
	assert.ok( send( { kind: "activate", id: "shop-offer:0" } ), "clicking the first shop offer produced a frame" );
	return { f, send };
}

test( "the buy confirmation paints after the shop and takes its clicks", {
	skip: ASSETS_HERE ? false : "needs the generated asset tree"
}, () => {
	const { f, send } = confirmation();
	try {
		const output = send( null );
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

// With a second price the box is a row taller. Its drag used to measure it
// without that row: it dropped on the first move and stuck to the bottom.
test( "the buy confirmation follows a drag, with one price or two", {
	skip: ASSETS_HERE ? false : "needs the generated asset tree"
}, () => {
	const prices = [ { currency: SHOP_CURRENCY_GOLD, amount: "60" }, { currency: SHOP_CURRENCY_HONOR, amount: "7" } ];
	for ( const game of [ {}, { activityHonor: true } ] ) {
		const { f, send } = confirmation( { prices }, game );
		const place = output => output.controls.find( c => c.id === "shop-dialog-drag" ).rect.slice( 0, 2 );
		const drag = ( dx, dy ) => place( send( { kind: "drag", id: "shop-dialog-drag", dx, dy } ) );
		try {
			const [x, y] = place( send( null ) );
			assert.deepEqual( drag( 20, 0 ), [ x + 20, y ] );
			const [, bottom] = drag( 0, f.state.height );
			assert.deepEqual( drag( 0, -5 ), [ x + 20, bottom - 5 ] );
		} finally {
			f.dispose();
		}
	}
} );
