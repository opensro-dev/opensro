/*
===========================================================================

balloonItemIdentity.test.mjs - which item rows the asset build dresses as
a balloon

The balloon type (3.3.13) is every miscellaneous mall item; the import
and the client also require the ITEM_MALL_BALLOON_ codename. A hwan look
change (3.3.13.13) dressed as a balloon stopped the asset build on its
four-resource model (2026-12-05).

===========================================================================
*/

import assert from "node:assert/strict";
import { test } from "node:test";

import { isBalloonItem } from "../../build/char/equipmentVisualRecords.mjs";

// The balloon type, and a hwan look change's full TypeID.
const BALLOON_TID = [ 3, 3, 13, 1 ];
const HWAN_LOOK_TID = [ 3, 3, 13, 13 ];

test("a balloon is its type and its codename family", () => {
	assert.equal( isBalloonItem( BALLOON_TID, "ITEM_MALL_BALLOON_HEART" ), true );
});

test("a mall item of the balloon type with another codename is no balloon", () => {
	assert.equal( isBalloonItem( HWAN_LOOK_TID, "ITEM_ETC_WHAN_LOOK_CHANGE_C_PANDA" ), false );
	assert.equal( isBalloonItem( BALLOON_TID, "ITEM_MALL_STATS_POINT_RECALL" ), false );
	assert.equal( isBalloonItem( BALLOON_TID, undefined ), false );
});

test("a balloon codename on another type is no balloon", () => {
	assert.equal( isBalloonItem( [ 3, 1, 13, 1 ], "ITEM_MALL_BALLOON_HEART" ), false );
});
