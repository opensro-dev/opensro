/*
===========================================================================

berserkLooks.test.mjs - the suits a tree's look scrolls publish

Port-only, not native (SRO_BERSERK_LOOKS). A scroll's one model cell names
four bodies, of which only the first path has the folder the item table
adds. A look is published whole or not at all.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBerserkLooks } from "../../build/char/berserkLooks.mjs";

// The v1.696 cell as loadEquipmentRecords leaves it.
const PANDA_CELL = "res/item/hwanlooks/ch_m_panda.bsr,item/hwanlooks/eu_m_panda.bsr," +
	"item/hwanlooks/ch_w_panda.bsr,item/hwanlooks/eu_w_panda.bsr";
const rowsOf = ( ...rows ) => new Map( rows.map( ( row, index ) => [ index, row ] ) );
const PANDA = { code: "ITEM_ETC_WHAN_LOOK_CHANGE_C_PANDA", model: PANDA_CELL };

test("a scroll's cell becomes one whole-body suit per race and sex", () => {
	const looks = loadBerserkLooks( rowsOf( { code: "ITEM_ETC_HP_POTION_01", model: null }, PANDA ), () => true );
	assert.equal( looks.length, 1 );
	assert.equal( looks[0].look, 1 );
	assert.deepEqual( looks[0].models, {
		CH_M: "res/item/hwanlooks/ch_m_panda.bsr",
		EU_M: "res/item/hwanlooks/eu_m_panda.bsr",
		CH_W: "res/item/hwanlooks/ch_w_panda.bsr",
		EU_W: "res/item/hwanlooks/eu_w_panda.bsr"
	} );
	const { record } = looks[0];
	assert.equal( record.wholeBody, true );
	// The weapon (bit 6) and the shield (bit 7) stay in the hands.
	assert.equal( record.visualMask & 0xc0, 0 );
	assert.equal( record.visualMask & 0x3f, 0x3f );
});

test("a tree without the scrolls, their cell or one of the bodies publishes no suit", () => {
	assert.deepEqual( loadBerserkLooks( rowsOf(), () => true ), [] );
	assert.deepEqual( loadBerserkLooks( rowsOf( { ...PANDA, model: null } ), () => true ), [] );
	assert.deepEqual( loadBerserkLooks( rowsOf( PANDA ), path => !path.includes( "eu_w" ) ), [] );
});
