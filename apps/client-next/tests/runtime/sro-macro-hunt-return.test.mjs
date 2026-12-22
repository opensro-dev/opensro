/*
===========================================================================

sro-macro-hunt-return.test.mjs - which scroll the hunt goes home with

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { huntReturnSlot } = await import( "../../src/engine/foundation/gameplay/sro-macro-hunt.ts" );

test("the hunt goes home with a town scroll, never one that asks for a point or sends it to the Den", () => {
	const RETURN = 0x09ec, REVERSE = 0x19ec;
	const den = { slot: 14, typeFlags: RETURN, codename: "ITEM_ETC_SCROLL_RETURN_THIEFDEN_01" };
	const reverse = { slot: 15, typeFlags: REVERSE, codename: "ITEM_MALL_REVERSE_RETURN_SCROLL" };
	const fast = { slot: 40, typeFlags: RETURN, codename: "ITEM_MALL_RETURN_SCROLL_HIGH_SPEED" };
	const town = { slot: 23, typeFlags: RETURN, codename: "ITEM_ETC_SCROLL_RETURN_01" };
	assert.equal( huntReturnSlot( [ reverse, den, fast, town ], false ), 23, "the lowest town scroll" );
	assert.equal( huntReturnSlot( [ den, fast ], true ), 40, "town before the Den" );
	assert.equal( huntReturnSlot( [ reverse, den ], false ), undefined, "the server refuses the Den" );
	assert.equal( huntReturnSlot( [ reverse, den ], true ), 14, "a suited thief may use the Den" );
	assert.equal( huntReturnSlot( [ { ...town, slot: 3 } ], false ), undefined, "worn slots are no bag" );
});
