/*
===========================================================================

item-tooltip-spirit.test.mjs - tests for item-tooltip-spirit.ts

The Devil's Spirit magic stone and Sabakun's Jewel say where they are
used and that they are spent on a failure; the ordinary items of the same
type words do not. Loads the TypeScript sources through the shared loader.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { itemTooltip } = await import( "../../src/engine/foundation/ui/item-tooltip.ts" );
const { createPortCopy } = await import( "../../src/engine/foundation/ui/port-copy.ts" );

const STONE_FLAGS = 0x6c | 11 << 7 | 7 << 11;
const JEWEL_FLAGS = 0x6c | 10 << 7 | 1 << 11;
const STONE_TEXT = "SN_ITEM_MALL_NASRUN_ARCHEMY_MAGICSTONE_UMDU_TT_DESC";
const JEWEL_TEXT = "SN_ITEM_ETC_NASRUN_ARCHEMY_UPGRADE_STONE_TT_DESC";
const LUCK_TEXT = "SN_ITEM_ETC_ARCHEMY_LEVEL_MAGICSTONE_LUCK_01_TT_DESC";
const ELIXIR_TEXT = "SN_ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_TT_DESC";
const USE = "Use it in the alchemy window, on a Devil's Spirit in your bag.";

const portCopy = createPortCopy();

/*
================
rows

The tooltip of an item of these type flags and this description key.
================
*/
/**
 * @param {number} typeFlags
 * @param {string} descriptionSymbol
 */
const rows = ( typeFlags, descriptionSymbol ) =>
	itemTooltip(
		/** @type {import("../../src/engine/contracts/gameplay.ts").InventoryItem} */ (/** @type {unknown} */ ({
			name: "item",
			typeFlags,
			plus: 0,
			magic: [],
			variance: "0",
			durability: 0,
			quantity: 1,
			tooltip: { fields: { maxStack: 50 }, descriptionSymbol }
		})),
		{ masteries: [] },
		key => portCopy( key ) || key
	).map( row => row.value );

test("the Devil's Spirit stone says where it is used and its chance, after its description", () => {
	const lines = rows( STONE_FLAGS, STONE_TEXT );
	const at = lines.indexOf( USE );
	assert.ok( at > lines.indexOf( STONE_TEXT ) );
	assert.equal( lines[at + 1], "It works 50% of the time. The stone is used up either way." );
});

test("Sabakun's Jewel says where it is used and what a failure costs", () => {
	const lines = rows( JEWEL_FLAGS, JEWEL_TEXT );
	assert.match( lines[lines.indexOf( USE ) + 1], /used up either way, and above \+5 .* back to \+5/ );
});

test("ordinary stones and elixirs of the same type words keep their shipped text", () => {
	assert.ok( !rows( STONE_FLAGS, LUCK_TEXT ).includes( USE ) );
	assert.ok( !rows( JEWEL_FLAGS, ELIXIR_TEXT ).includes( USE ) );
});
