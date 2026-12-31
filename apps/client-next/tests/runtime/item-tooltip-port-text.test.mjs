/*
===========================================================================

item-tooltip-port-text.test.mjs - the port's own words in an item tooltip

The tooltip reads its texts through a lookup of its own in ui.ts, so a
line can be right in the text tables and still never reach the screen. This
drives the whole UI: a hover on the item, and the words that are drawn.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const GEAR_FLAGS = 0x6c | 13 << 7 | 16 << 11;
const JEWEL_FLAGS = 0x6c | 10 << 7 | 1 << 11;
const GEAR_TEXT = "SN_ITEM_MALL_NASRUN_EXTENSION_TT_DESC";
const JEWEL_TEXT = "SN_ITEM_ETC_NASRUN_ARCHEMY_UPGRADE_STONE_TT_DESC";
const SCROLL_FLAGS = 0x6c | 13 << 7 | 14 << 11;
const SCROLL_TEXT = "SN_ITEM_ETC_SECOND_HWAN_SCROLL_02_TT_DESC";
const TITLE = "Hovered item";

/*
================
hovered

The UI with the pointer on an item of this kind, its tooltip drawn. A long
line wraps, so a test asks for its first words.
================
*/
function hovered( t, typeFlags, descriptionSymbol, fields = {} ) {
	const f = uiFixture();
	t.after( () => f.dispose() );
	let now = 0;
	const step = () => {
		for ( let i = 0; i < 16; i++ ) f.ui.step( f.state, now += 100 );
	};
	step();
	const item = {
		slot: 14,
		refObjId: 1,
		quantity: 1,
		name: TITLE,
		icon: "item/etc/hp_potion_01.ddj",
		typeFlags,
		magic: [],
		tooltip: { fields: { maxStack: 50, ...fields }, descriptionSymbol }
	};
	f.state.gameplay = {
		...f.state.gameplay,
		exchange: {
			open: true,
			partner: 2,
			own: [ { slot: 0, item } ],
			theirs: [],
			ownGold: 0,
			theirGold: 0,
			ownLocked: false,
			theirLocked: false,
			approved: false,
			requesting: false
		}
	};
	step();
	f.ui.event( { kind: "hover", id: "exchange-my:0" } );
	step();
	const shown = text => [ 0, 2 ].some( style => f.hasText( text, "0", style ) );
	assert.ok( shown( TITLE ), "the tooltip is open" );
	return shown;
}

test("the Extension Gear says how long it lasts here", t => {
	const shown = hovered( t, GEAR_FLAGS, GEAR_TEXT );
	assert.ok( shown( "Adds 7 days" ) );
	assert.ok( shown( "Drop it on" ) );
	assert.ok( !shown( "4weeks" ), "the shipped description promises four weeks" );
});

test("Sabakun's Jewel shows where it is used", t => {
	const shown = hovered( t, JEWEL_FLAGS, JEWEL_TEXT );
	assert.ok( shown( "Use it in" ) );
});

test("an Energy of Life scroll says which Blue Berserk level it needs", t => {
	const shown = hovered( t, SCROLL_FLAGS, SCROLL_TEXT, { reqLevelType2: 769, requiredLevel2: 2 } );
	assert.ok( shown( "Blue Berserk Level 2" ) );
});
