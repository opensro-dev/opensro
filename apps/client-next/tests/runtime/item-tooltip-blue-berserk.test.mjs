/*
===========================================================================

item-tooltip-blue-berserk.test.mjs - what an Energy of Life scroll asks for

A scroll needs a Blue Berserk level beside its character level, and the
server refuses it below that. The tooltip names both, each red while unmet.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { itemTooltip } = await import( "../../src/engine/foundation/ui/item-tooltip.ts" );

// TID 3/3/13/14, the scrolls' type word.
const SCROLL_FLAGS = 0x6c | 13 << 7 | 14 << 11;
const MET = 0xffffffff, UNMET = 0xffff4a4a;
/** @param {string} key */
const text = key => key;
const SCROLL_2 = {
	name: "Energy of Life",
	typeFlags: SCROLL_FLAGS,
	refObjId: 640081,
	slot: 13,
	quantity: 1,
	icon: "",
	plus: 0,
	durability: 0,
	variance: "0",
	magic: [],
	tooltip: { fields: { reqLevelType1: 1, requiredLevel: 100, reqLevelType2: 769, requiredLevel2: 2 } }
};

/*
================
requirements
================
*/
/**
 * @param {number} level
 * @param {number | undefined} hwanLevel
 */
function requirements( level, hwanLevel ) {
	return itemTooltip( SCROLL_2, { level, masteries: [] }, text, { hwanLevel } )
		.filter( row => /PARAM_REQ_LV|Blue Berserk/.test( row.value ) )
		.map( row => [ row.value, row.color ] );
}

test("a scroll names its Blue Berserk level, red below it", () => {
	assert.deepEqual( requirements( 100, 1 ), [ [ "PARAM_REQ_LV 100", MET ], [ "Blue Berserk Level 2", UNMET ] ] );
	assert.deepEqual( requirements( 99, 2 ), [ [ "PARAM_REQ_LV 100", UNMET ], [ "Blue Berserk Level 2", MET ] ] );
	assert.deepEqual( requirements( 100, 3 )[1], [ "Blue Berserk Level 2", MET ] );
	assert.deepEqual( requirements( 100, undefined )[1], [ "Blue Berserk Level 2", UNMET ] );
});
