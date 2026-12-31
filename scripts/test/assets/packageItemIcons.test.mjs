/*
===========================================================================

packageItemIcons.test.mjs - the Item Mall's package icons are published

The mall draws a package's own icon, which refpackageitem names apart from
its item's (#5535: the 20% damage scrolls drew icon_default). firstDdjIcons
is the one reader of that column for itemdata and refpackageitem alike.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";

import { firstDdjIcons } from "../../build/shared/textDataIconReferences.mjs";

// A live refpackageitem row (v1.150 server textdata): its icon sits at
// column 8, after the name and description keys.
const PACKAGE_ROW = [
	"1",
	"11",
	"73806",
	"PACKAGE_ITEM_MALL_DAMAGE_ABS_20P_SCROLL_11",
	"0",
	"EXPAND_TERM_ALL",
	"SN_ITEM_MALL_DAMAGE_ABS_20P_SCROLL",
	"SN_ITEM_MALL_DAMAGE_ABS_20P_SCROLL_TT_DESC",
	"item\\etc\\mall_damage_abs_20p_scroll.ddj",
	"-1",
	"XXX",
	"-1",
	"xxx"
].join( "\t" );
const PACKAGE_ICON = "icon/item/etc/mall_damage_abs_20p_scroll.ddj";

test("a package row names its icon under the native icon root", () => {
	assert.deepEqual( firstDdjIcons( `${PACKAGE_ROW}\r\n` ), [ PACKAGE_ICON ] );
});

test("a craft recipe names the picture for one of its results", () => {
	const recipe = [
		"1",
		"33",
		"MK_RC_TRADE_HUNTER_WEAPON_A",
		"x",
		"SN_MK",
		"SN_ITEM",
		"item\\etc\\gacha_question.ddj",
		"3"
	];
	assert.deepEqual( firstDdjIcons( recipe.join( "\t" ) ), [ "icon/item/etc/gacha_question.ddj" ] );
});

test("comments and blank lines name no icon", () => {
	const text = [ "// header", "", PACKAGE_ROW ].join( "\n" );
	assert.deepEqual( firstDdjIcons( text ), [ PACKAGE_ICON ] );
});
