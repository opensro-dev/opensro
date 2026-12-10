/*
===========================================================================

durability-warnings.test.mjs - which worn items show a durability icon

Cases worked from v1.150 6F32D0: worn slots 0..7 in order, items with no
maximum durability or above 6 skipped, 0 broken and 1..6 a warning, the
icons packed from the top; the window sits at (width - 42, 224) (6A0BC0).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { durabilityWarnings, durabilityWarningOrigin, durabilityWarningHelp } = await import(
	"../../src/engine/foundation/ui/durability-warnings.ts"
);

// An equipment type word (bit 1 clear, family 0xC, kind 0x20) with family 1 (armour).
const ARMOUR = 0x2c | 1 << 7;
// The same word with the kind bits 0x60, which 6F33B8 skips.
const SKIPPED_KIND = 0x6c | 1 << 7;
const MAX = { fields: { maxDurability: 40 } };

function worn( slot, durability, extra = {} ) {
	return { slot, typeFlags: ARMOUR, durability, name: "Item " + slot, tooltip: MAX, ...extra };
}

test("worn gear at 0 is broken, 1 to 6 warns, above 6 shows nothing", () => {
	const shown = durabilityWarnings( [ worn( 0, 0 ), worn( 1, 6 ), worn( 2, 7 ), worn( 3, 1 ) ] );
	assert.deepEqual( shown.map( w => [ w.slot, w.broken ] ), [ [ 0, true ], [ 1, false ], [ 3, false ] ] );
});

test("the icons pack from the top in worn-slot order, whatever the list order", () => {
	const shown = durabilityWarnings( [ worn( 6, 2 ), worn( 4, 0 ) ] );
	assert.deepEqual( shown.map( w => w.slot ), [ 4, 6 ] );
});

test("only worn slots 0 to 7 are read: accessories and the bag are not", () => {
	assert.deepEqual( durabilityWarnings( [ worn( 8, 0 ), worn( 13, 0 ) ] ), [] );
});

test("an item with no maximum durability or the skipped type word shows nothing", () => {
	const shown = durabilityWarnings( [
		worn( 0, 0, { tooltip: { fields: { maxDurability: 0 } } } ),
		worn( 1, 0, { tooltip: undefined } ),
		worn( 2, 0, { typeFlags: SKIPPED_KIND } )
	] );
	assert.deepEqual( shown, [] );
});

test("the window sits 42 left of the right edge, 224 down", () => {
	assert.deepEqual( durabilityWarningOrigin( 1920 ), [ 1878, 224 ] );
});

test("the help is the item's name over the durability line", () => {
	const [warning] = durabilityWarnings( [ worn( 5, 3 ) ] );
	const copy = key => ({ PARAM_DUR: "Durability" })[key] ?? key;
	assert.equal( durabilityWarningHelp( warning, copy ), "Item 5\nDurability : 3" );
});
