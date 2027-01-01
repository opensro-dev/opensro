/*
===========================================================================

alchemy-box.test.mjs - the tabbed Alchemy box's selection rules (#3915)

The v1.696 box's tabs own the operation: a drop binds only what its
tab admits, the catalyst takes the stone's third slot on Strengthen,
Disjoint's all-slots press names the bag's materials, and the degree-12
dismantle refusal (the server's 0x14) shows the Advanced Destroyer
Rondo line. The classic pages keep their rules with the box off.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";

const {
	ALCHEMY_CATALYST,
	afterAlchemyOutcome,
	alchemyBoxSelection,
	alchemyBoxTip,
	alchemyDisjointAll,
	alchemySelection,
	alchemySlotCapacity
} = await import( "../../src/engine/foundation/ui/alchemy-selection.ts" );
const { alchemyNotice } = await import( "../../src/engine/foundation/gameplay/alchemy-notices.ts" );

// The flat type words alchemy-selection reads (equipment, the stones,
// the elixir, the rondos, a tablet, a material).
const WEAPON = 0x2c,
	MAGIC_STONE = 0x0dec,
	ELIXIR = 0x0d6c,
	RONDO = 0x35ec,
	TABLET = 0x1dec,
	MATERIAL = 0x25ec;

const item = ( slot, codename, typeFlags, quantity = 1, fields ) => ({
	slot,
	codename,
	typeFlags,
	quantity,
	refObjId: 0,
	plus: 0,
	durability: 0,
	variance: "0",
	magic: [],
	...(fields ? { tooltip: { fields } } : {})
});
const weapon = item( 13, "ITEM_CH_SWORD_11", WEAPON ),
	magicStone = item( 14, "ITEM_ETC_ARCHEMY_MAGICSTONE_STR_11", MAGIC_STONE ),
	catalyst = item( 15, ALCHEMY_CATALYST, 0 ),
	elixir = item( 16, "ITEM_ETC_ARCHEMY_ELIXIR", ELIXIR );

/*
================
catalyst slot
================
*/
test("the catalyst takes the third slot behind a stone on Strengthen", () => {
	const placed = alchemyBoxSelection( "strengthen", "magic", [ 13, 14 ], catalyst, weapon );
	assert.deepEqual( placed, { mode: "magic", slots: [ 13, 14, 15 ] } );
	// Clicking it again takes it back out.
	const removed = alchemyBoxSelection( "strengthen", "magic", [ 13, 14, 15 ], catalyst, weapon );
	assert.deepEqual( removed?.slots, [ 13, 14 ] );
});

test("the catalyst binds nowhere else", () => {
	// Behind an elixir the reinforce wire has no catalyst slot.
	assert.equal( alchemyBoxSelection( "strengthen", "reinforce", [ 13, 16 ], catalyst, weapon ), null );
	// Before any stone there is nothing for it to force.
	assert.equal( alchemyBoxSelection( "strengthen", "reinforce", [ 13 ], catalyst, weapon ), null );
	// And never on another tab.
	assert.equal( alchemyBoxSelection( "disjoint", "compound", [ 13, 14 ], catalyst, weapon ), null );
});

test("the classic page takes the catalyst behind a magic or an attribute stone", () => {
	for ( const mode of /** @type {const} */ ([ "magic", "attribute" ]) ) {
		const placed = alchemySelection( mode, [ 13, 14 ], catalyst, weapon );
		assert.deepEqual( placed, { mode, slots: [ 13, 14, 15 ] } );
		assert.deepEqual( alchemySelection( mode, [ 13, 14, 15 ], catalyst, weapon )?.slots, [ 13, 14 ] );
	}
	// An elixir takes none, and neither does an item without a stone.
	assert.equal( alchemySelection( "reinforce", [ 13, 16 ], catalyst, weapon ), null );
	assert.equal( alchemySelection( "reinforce", [ 13 ], catalyst, weapon ), null );
	// An empty page asks for the equipment first.
	assert.ok( alchemySelection( "reinforce", [], catalyst )?.refusal );
	// Another stone starts over without it.
	assert.deepEqual(
		alchemySelection( "magic", [ 13, 14, 15 ], item( 17, magicStone.codename, MAGIC_STONE ), weapon )?.slots,
		[ 13, 17 ]
	);
});

test("taking the stone out takes the catalyst along, on the page and in the box", () => {
	const page = alchemySelection( "magic", [ 13, 14, 15 ], magicStone, weapon );
	const box = alchemyBoxSelection( "strengthen", "magic", [ 13, 14, 15 ], magicStone, weapon );
	assert.deepEqual( page?.slots, [ 13 ] );
	assert.deepEqual( box?.slots, [ 13 ] );
});

test("a spent catalyst leaves its slot, and a left one keeps it", () => {
	const bag = [ weapon, magicStone ];
	assert.deepEqual( afterAlchemyOutcome( "magic", [ 13, 14, 15 ], [ ...bag, catalyst ] ), [ 13, 14, 15 ] );
	assert.deepEqual( afterAlchemyOutcome( "magic", [ 13, 14, 15 ], bag ), [ 13, 14 ] );
	// Something else can move into the emptied bag slot.
	assert.deepEqual( afterAlchemyOutcome( "magic", [ 13, 14, 15 ], [ ...bag, item( 15, "X", 0 ) ] ), [ 13, 14 ] );
	// Lucky Powder behind an elixir is no catalyst and stays as it was.
	assert.deepEqual( afterAlchemyOutcome( "reinforce", [ 13, 16, 17 ], [ weapon, elixir ] ), [ 13, 16, 17 ] );
});

test("the stone modes open three slots only with the box", () => {
	assert.equal( alchemySlotCapacity( "magic", true ), 3 );
	assert.equal( alchemySlotCapacity( "attribute", true ), 3 );
	assert.equal( alchemySlotCapacity( "magic" ), 2 );
	assert.equal( alchemySlotCapacity( "reinforce", true ), 3 );
});

/*
================
tab ownership
================
*/
test("a tab refuses a drop that belongs to another operation", () => {
	const tablet = item( 17, "ITEM_ETC_ARCHEMY_MAGIC_TABLET", TABLET ),
		voidRondo = item( 18, "ITEM_ETC_ARCHEMY_RONDO_01", RONDO ),
		destroyerRondo = item( 19, "ITEM_ETC_ARCHEMY_RONDO_02", RONDO ),
		material = item( 20, "ITEM_ETC_ARCHEMY_MATERIAL", MATERIAL );
	// A tablet on the Disjoint tab starts no manufacture.
	assert.equal( alchemyBoxSelection( "disjoint", "compound", [], tablet ), null );
	// The Destroyer Rondo on the Disjoint tab starts no dismantle.
	assert.equal( alchemyBoxSelection( "disjoint", "compound", [], destroyerRondo ), null );
	// The Disjoint tab's own drops still bind.
	const disjoint = alchemyBoxSelection( "disjoint", "compound", [ 18 ], material, voidRondo );
	assert.deepEqual( disjoint, { mode: "compound", slots: [ 18, 20 ] } );
	// The Dismantle tab takes its rondo and then the equipment.
	const dismantle = alchemyBoxSelection( "dismantle", "dissolve", [ 19 ], weapon, destroyerRondo );
	assert.deepEqual( dismantle, { mode: "dissolve", slots: [ 19, 13 ] } );
});

/*
================
disjoint all
================
*/
test("disjoint all names the bag's rondo and material stacks", () => {
	const inventory = [
		item( 5, "ITEM_ETC_ARCHEMY_MATERIAL", MATERIAL, 7 ),
		item( 21, "ITEM_ETC_ARCHEMY_RONDO_01", RONDO, 30 ),
		item( 22, "ITEM_ETC_ARCHEMY_MATERIAL", MATERIAL, 4 ),
		item( 23, "ITEM_ETC_ARCHEMY_MATERIAL", MATERIAL, 9 )
	];
	// The worn-slot stack (slot 5) is not the bag's to disjoint.
	assert.deepEqual( alchemyDisjointAll( inventory ), { slots: [ 21, 22, 23 ], quantity: 13 } );
	assert.deepEqual(
		alchemyDisjointAll( [ item( 22, "ITEM_ETC_ARCHEMY_MATERIAL", MATERIAL, 4 ) ] ),
		{ refusal: "UIIT_MSG_ENCHANT_LOAD_RONDO1_FIRST" }
	);
	assert.deepEqual(
		alchemyDisjointAll( [ item( 21, "ITEM_ETC_ARCHEMY_RONDO_01", RONDO, 30 ) ] ),
		{ refusal: "UIIT_MSG_ENCHANT_NOT_LOAD_MATERIAL" }
	);
});

/*
================
tips
================
*/
test("the tab tips name the next place to fill", () => {
	assert.equal( alchemyBoxTip( "strengthen", [], [] ), "UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_EQUIPMENT_SLOT" );
	assert.equal(
		alchemyBoxTip( "strengthen", [ 13 ], [ weapon ] ),
		"UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_ITEM_SLOT"
	);
	assert.equal(
		alchemyBoxTip( "strengthen", [ 13, 14 ], [ weapon, magicStone ] ),
		"UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_ITEM_SLOT3"
	);
	assert.equal(
		alchemyBoxTip( "strengthen", [ 13, 16 ], [ weapon, elixir ] ),
		"UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_ITEM_SLOT2"
	);
	assert.equal( alchemyBoxTip( "disjoint", [], [] ), "UIIT_STT_ALCHEMYBOX_TIP_DISJOINTING_MAIN_SLOT" );
	const piece12 = item( 24, "ITEM_CH_SWORD_12", WEAPON, 1, { itemClass: 34 } ),
		rondo = item( 19, "ITEM_ETC_ARCHEMY_RONDO_02", RONDO );
	assert.equal(
		alchemyBoxTip( "dismantle", [ 19, 24 ], [ rondo, piece12 ] ),
		"UIIT_STT_ALCHEMYBOX_TIP_DISMANTLING_EQUIPMENT_SLOT_NEW"
	);
	const piece11 = item( 25, "ITEM_CH_SWORD_11", WEAPON, 1, { itemClass: 31 } );
	assert.equal(
		alchemyBoxTip( "dismantle", [ 19, 25 ], [ rondo, piece11 ] ),
		"UIIT_STT_ALCHEMYBOX_TIP_DISMANTLING_EQUIPMENT_SLOT"
	);
});

/*
================
refusals
================
*/
test("a degree-12 dismantle without the advanced rondo shows its line", () => {
	assert.equal(
		alchemyNotice( 0xb549, Uint8Array.of( 2, 0x14 ) )?.key,
		"UIIT_MSG_ENCHANT_LOAD_HIGH_RONDO_FIRST"
	);
	// The compound answer's 0x14 keeps its classic meaning: the port's
	// code rides the dissolve answer only.
	assert.notEqual(
		alchemyNotice( 0xb16f, Uint8Array.of( 2, 0x14 ) )?.key,
		"UIIT_MSG_ENCHANT_LOAD_HIGH_RONDO_FIRST"
	);
});

test("a worn Devil's Spirit dropped on the alchemy window says to take it off; other worn avatars stay silent", async () => {
	const { wornAlchemyNotice, WORN_SPIRIT_ALCHEMY_KEY } = await import(
		"../../src/engine/foundation/ui/alchemy-selection.ts"
	);
	// 3/1/14 (the Spirit) and 3/1/13 (a v1.150 avatar hat) as packed type words.
	const spirit = 3 << 2 | 1 << 5 | 14 << 7 | 1 << 11,
		hat = 3 << 2 | 1 << 5 | 13 << 7 | 1 << 11;
	assert.equal( wornAlchemyNotice( spirit ), WORN_SPIRIT_ALCHEMY_KEY );
	assert.equal( wornAlchemyNotice( hat ), null );
});
