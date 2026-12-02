/*
===========================================================================

item-tooltip-hole.test.mjs - tests for item-tooltip-hole.ts

A Dimension Hole's tooltip prints its level band from the item's own
Param3 and Param4 (native 0x66F400 line 1), not from the unused
UIIT_STT_GOD_LV_EXTENT_1..7 band texts. Loads the TypeScript sources
through the shared native loader.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { itemTooltip } = await import( "../../src/engine/foundation/ui/item-tooltip.ts" );

// TID 3/3/12/7: the word the native predicate 0x666F80 accepts.
const HOLE_FLAGS = 0x6c | 12 << 7 | 7 << 11;

/*
================
text

The VSRO 1.188 textuisystem.txt line 4476; every other symbol reads back as itself.
================
*/
const text = key => key === "UIIT_STT_GOD_LV_EXTENT" ? "Level : %s" : key;

/*
================
hole
================
*/
const hole = ( min, max, grade = 1, size = 4 ) => ({
	name: "Dimension Hole",
	typeFlags: HOLE_FLAGS,
	plus: 0,
	magic: [],
	variance: "0",
	durability: 0,
	quantity: 1,
	tooltip: {
		fields: {
			itemParam1_29c: grade,
			itemParam3_2a4: min,
			itemParam4_2a8: max,
			itemParam5_2ac: size,
			maxStack: 1
		}
	}
});

/*
================
values
================
*/
const values = item => itemTooltip( item, { masteries: [] }, text ).map( r => r.value );

test("a Hole prints its level band from Param3 and Param4", () => {
	// The seven bands in itemdata_45000.txt, with the native codenames
	// (the wreck row is named _100_110, its parameters read 101/110).
	const bands = [
		{ codename: "ITEM_ETC_TELEPORT_HOLE_TOGUI_35_50_LEVEL_1", min: 35, max: 50 },
		{ codename: "ITEM_ETC_TELEPORT_HOLE_TOGUI_51_60_LEVEL_1", min: 51, max: 60 },
		{ codename: "ITEM_ETC_TELEPORT_HOLE_TOGUI_61_70_LEVEL_1", min: 61, max: 70 },
		{ codename: "ITEM_ETC_TELEPORT_HOLE_FLAME_71_80_LEVEL_1", min: 71, max: 80 },
		{ codename: "ITEM_ETC_TELEPORT_HOLE_FLAME_81_90_LEVEL_1", min: 81, max: 90 },
		{ codename: "ITEM_ETC_TELEPORT_HOLE_WRECK_91_100_LEVEL_1", min: 91, max: 100 },
		{ codename: "ITEM_ETC_TELEPORT_HOLE_WRECK_100_110_LEVEL_1", min: 101, max: 110 }
	];
	for ( const { codename, min, max } of bands ) {
		assert.ok( values( hole( min, max ) ).includes( `Level : ${min} - ${max}` ), codename );
	}
});

test("the level line precedes the amount rows with no blank line after it", () => {
	// The native Hole block 0x66F400 emits more lines after the level line
	// (grade, party size, cooldown; not ported), and the builder then jumps
	// to 0x686AE7 with no blank line after the block. 0x67EEC0 and the
	// amount block 0x66FEB0 follow.
	const rows = values( hole( 35, 50 ) );
	const level = rows.indexOf( "Level : 35 - 50" ), amount = rows.indexOf( "UIIT_STT_AMOUNT 1" );
	assert.ok( level > 0 );
	assert.ok( amount > level );
	assert.notEqual( rows[level + 1], " " );
});

test("other expendables get no level line", () => {
	// A return-scroll-like expendable (TID 3/3/12/1) and an attribute stone
	// (TID 3/3/11/2) share the family words but not the Hole word.
	const scroll = values( { ...hole( 35, 50 ), typeFlags: 0x6c | 12 << 7 | 1 << 11 } );
	assert.ok( !scroll.some( value => value.startsWith( "Level :" ) ) );
	const stone = values( { ...hole( 35, 50 ), typeFlags: 0x6c | 11 << 7 | 2 << 11 } );
	assert.ok( !stone.some( value => value.startsWith( "Level :" ) ) );
});
