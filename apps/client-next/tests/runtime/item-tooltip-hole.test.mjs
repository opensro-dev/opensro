/*
===========================================================================

item-tooltip-hole.test.mjs - tests for item-tooltip-hole.ts

A Dimension Hole's tooltip prints the native block 0x66F400: its level
band from the item's own Param3 and Param4 (not from the unused
UIIT_STT_GOD_LV_EXTENT_1..7 band texts), the grade stars from Param1,
the party size from Param5 and the reuse clock. Loads the TypeScript
sources through the shared native loader.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { itemTooltip } = await import( "../../src/engine/foundation/ui/item-tooltip.ts" );
const { holeClockSecond, HOLE_CLOCK_STILL } = await import(
	"../../src/engine/foundation/ui/item-tooltip-hole.ts"
);

// TID 3/3/12/7: the word the native predicate 0x666F80 accepts.
const HOLE_FLAGS = 0x6c | 12 << 7 | 7 << 11;

/*
================
text

The block's VSRO 1.188 textuisystem.txt rows (the level line is 4476)
and the Hole description from textdata_object.txt, byte-for-byte;
every other symbol reads back as itself.
================
*/
const TEXTS = {
	"UIIT_STT_GOD_LV_EXTENT": "Level : %s",
	"UIIT_STT_GOD_CLASS": "Grade : %s",
	"UIIT_STT_GOD_CLASS_1": "★",
	"UIIT_STT_GOD_CLASS_2": "★★",
	"UIIT_STT_GOD_CLASS_3": "★★★",
	"UIIT_STT_GOD_CLASS_4": "★★★★",
	"UIIT_STT_PARTY_SUMMON": "Number of Players Allowed: 1-%d",
	"UIIT_STT_ITEM_FORMAT_COOLTIME": "Reuse time",
	"PARAM_SECOND": "Second",
	"SN_ITEM_ETC_TELEPORT_HOLE_TT_DESC":
		"Creates a teleport gate to the Forgotten World. Gates can only be created in a town. Dimensional Hole items lose their function in 24 hours. Once used, Dimension Hole items cannot be used again for a time."
};
const text = key => TEXTS[key] ?? key;

/*
================
hole
================
*/
const hole = ( min, max, grade = 1, size = 4 ) => ({
	name: "Dimension Hole",
	typeFlags: HOLE_FLAGS,
	refObjId: 35883,
	slot: 0,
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
			// The Hole rows' own reuse fields (temple_entry_import claim 4.2).
			useCooldownGroup524: 0x71,
			useCooldownDuration528: 18000000,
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

test("the shipwreck rule prints the 91-100 band from 90, and no other band moves", () => {
	// Port-only SRO_SHIPWRECK_FROM_90: the server admits level 90 to
	// the 91-100 Shipwreck Holes (temple.HoleMinimum), so with the
	// shard's rule published the Hole prints the admitted band. The
	// item data stays native (Param3 91): without the rule the same
	// item prints 91, the 101-110 and 81-90 bands print as authored
	// either way, and the family at any other authored minimum too.
	const wreck = { ...hole( 91, 100 ), codename: "ITEM_ETC_TELEPORT_HOLE_WRECK_91_100_LEVEL_1" };
	const ruled = item => itemTooltip( item, { masteries: [] }, text, { shipwreckFrom90: true } ).map( r => r.value );
	assert.ok( values( wreck ).includes( "Level : 91 - 100" ) );
	assert.ok( ruled( wreck ).includes( "Level : 90 - 100" ) );
	const wreckTop = { ...hole( 101, 110 ), codename: "ITEM_ETC_TELEPORT_HOLE_WRECK_100_110_LEVEL_1" };
	assert.ok( ruled( wreckTop ).includes( "Level : 101 - 110" ) );
	const flame = { ...hole( 81, 90 ), codename: "ITEM_ETC_TELEPORT_HOLE_FLAME_81_90_LEVEL_1" };
	assert.ok( ruled( flame ).includes( "Level : 81 - 90" ) );
	const offBand = { ...hole( 92, 100 ), codename: "ITEM_ETC_TELEPORT_HOLE_WRECK_91_100_LEVEL_1" };
	assert.ok( ruled( offBand ).includes( "Level : 92 - 100" ) );
});

test("the level line precedes the amount rows with no blank line after it", () => {
	// The native Hole block 0x66F400 emits the grade, party and clock
	// lines after the level line, and the builder then jumps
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

test("a Hole prints its grade stars from Param1", () => {
	// 0x66F52B: Param1 (1..4) picks UIIT_STT_GOD_CLASS_1..4 inside the
	// UIIT_STT_GOD_CLASS label, on the line right after the level band.
	for ( let grade = 1; grade <= 4; grade++ ) {
		const rows = values( hole( 35, 50, grade ) );
		const level = rows.indexOf( "Level : 35 - 50" );
		assert.equal( rows[level + 1], `Grade : ${"★".repeat( grade )}`, `grade ${grade}` );
	}
});

test("a grade outside 1..4 prints no grade line", () => {
	for ( const grade of [ 0, 5 ] ) {
		assert.ok( !values( hole( 35, 50, grade ) ).some( value => value.startsWith( "Grade :" ) ), `grade ${grade}` );
	}
});

test("a Hole prints its party size from Param5", () => {
	assert.ok( values( hole( 35, 50 ) ).includes( "Number of Players Allowed: 1-4" ) );
	assert.ok( values( hole( 35, 50, 1, 8 ) ).includes( "Number of Players Allowed: 1-8" ) );
});

test("a Hole prints its reuse duration while no cooldown runs", () => {
	// 18000000 ms, the Hole rows' own reuse duration: the native block
	// prints the ref's clock divided by 1000 when nothing is running.
	assert.ok( values( hole( 35, 50 ) ).includes( "Reuse time 18000Second" ) );
});

test("a running cooldown replaces the printed reuse duration", () => {
	// The group row (category 18, group 0x71) started 90 s into a 120 s
	// clock at the build's simulation time: 30 s remain.
	const item = hole( 35, 50 );
	const rows = itemTooltip(
		item,
		{ masteries: [] },
		text,
		{
			cooldowns: {
				rows: [ { category: 18, group: 0x71, refObjId: 35883, startedAtMs: 1000000, durationMs: 120000 } ],
				nowMs: 1090000
			}
		}
	).map( r => r.value );
	assert.ok( rows.includes( "Reuse time 30Second" ) );
	assert.ok( !rows.includes( "Reuse time 18000Second" ) );
});

test("the block keeps the native row order ahead of the amount rows", () => {
	const rows = values( hole( 35, 50, 3 ) );
	const order = [
		"Level : 35 - 50",
		"Grade : ★★★",
		"Number of Players Allowed: 1-4",
		"Reuse time 18000Second",
		"UIIT_STT_AMOUNT 1"
	].map( value => rows.indexOf( value ) );
	assert.ok( order.every( index => index >= 0 ), rows.join( " | " ) );
	assert.ok( order.every( ( index, i ) => i === 0 || index > order[i - 1] ) );
});

test("a hovered Hole's clock second ticks 30 then 29 under one hover", () => {
	// The session's row list keeps its identity while the clock runs, so
	// the tooltip memo needs the live second in its key: started 90 s into
	// a 120 s clock, the same rows read 30, hold 30 half a second on, then
	// turn 29 across the boundary, and a rebuild off the very same list
	// prints the ticked clock.
	const item = hole( 35, 50 );
	const rows = /** @type {import("../../src/engine/foundation/gameplay/item-cooldowns").ItemCooldown[]} */ (
		[ { category: 18, group: 0x71, refObjId: 35883, startedAtMs: 1000000, durationMs: 120000 } ]
	);
	const at = nowMs =>
		itemTooltip( item, { masteries: [] }, text, { cooldowns: { rows, nowMs } } ).map( r => r.value );
	assert.equal( holeClockSecond( item, { rows, nowMs: 1089500 } ), 30 );
	assert.equal( holeClockSecond( item, { rows, nowMs: 1090000 } ), 30 );
	assert.ok( at( 1090000 ).includes( "Reuse time 30Second" ) );
	assert.equal( holeClockSecond( item, { rows, nowMs: 1090500 } ), 29 );
	assert.ok( at( 1090500 ).includes( "Reuse time 29Second" ) );
});

test("the clock second holds still while no cooldown row runs", () => {
	const item = hole( 35, 50 );
	assert.equal( holeClockSecond( item, { rows: [], nowMs: 1000000 } ), HOLE_CLOCK_STILL );
	// A row that has run out reads still again: the memo rebuilds once
	// onto the authored duration, then holds for the rest of the hover.
	const rows = /** @type {import("../../src/engine/foundation/gameplay/item-cooldowns").ItemCooldown[]} */ (
		[ { category: 18, group: 0x71, refObjId: 35883, startedAtMs: 1000000, durationMs: 120000 } ]
	);
	assert.equal( holeClockSecond( item, { rows, nowMs: 1120000 } ), HOLE_CLOCK_STILL );
	// A cooling potion prints no clock in its tooltip: still, so its
	// hover never pays a per-second rebuild.
	const potion = { ...hole( 35, 50 ), typeFlags: 0xec | 1 << 11 };
	const potionRows = /** @type {import("../../src/engine/foundation/gameplay/item-cooldowns").ItemCooldown[]} */ (
		[ { category: 1, startedAtMs: 1000000, durationMs: 120000 } ]
	);
	assert.equal( holeClockSecond( potion, { rows: potionRows, nowMs: 1090000 } ), HOLE_CLOCK_STILL );
});

test("the description prints above the Hole block", () => {
	// The generic descriptionSymbol row (not the block's): the entry
	// import merges SN_ITEM_ETC_TELEPORT_HOLE_TT_DESC from the later
	// client's textdata_object.txt, and the tooltip draws it ahead of
	// the block like any expendable's description.
	const item = hole( 35, 50 );
	item.tooltip = { ...item.tooltip, descriptionSymbol: "SN_ITEM_ETC_TELEPORT_HOLE_TT_DESC" };
	const rows = values( item );
	const description = rows.indexOf( TEXTS["SN_ITEM_ETC_TELEPORT_HOLE_TT_DESC"] );
	assert.ok( description >= 0, rows.join( " | " ) );
	assert.ok( description < rows.indexOf( "Level : 35 - 50" ) );
});
