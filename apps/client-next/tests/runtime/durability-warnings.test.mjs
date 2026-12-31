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

const { durabilityWarningOverlayUv } = await import( "../../src/engine/foundation/ui/durability-warnings.ts" );
const { equipmentWarningUv } = await import( "../../src/engine/foundation/ui/item-equipment-overlay.ts" );
const { createDurabilityWarningHud } = await import( "../../src/engine/runtime/ui/hud/durability-warning-hud.ts" );

const BLINK_PHASE = 5;
const ICON = "item/eu_heavy_m_clo_01_sa_b.ddj";

test("each icon is the worn item's own icon (6F346C)", () => {
	const [warning] = durabilityWarnings( [ worn( 1, 3, { icon: ICON } ) ] );
	assert.equal( warning.icon, ICON );
});

test("a broken item's sprite is its one frame; a worn item's blinks through the warning atlas", () => {
	const [broken, wearing] = durabilityWarnings( [ worn( 0, 0 ), worn( 1, 4 ) ] );
	assert.deepEqual( durabilityWarningOverlayUv( broken, BLINK_PHASE ), [ 0, 0, 1, 1 ] );
	assert.deepEqual( durabilityWarningOverlayUv( wearing, BLINK_PHASE ), equipmentWarningUv( BLINK_PHASE ) );
	assert.notDeepEqual( equipmentWarningUv( BLINK_PHASE ), [ 0, 0, 1, 1 ], "one atlas cell, never the whole sheet" );
});

test("the drawer lays the item's icon first and the sprite's frame over it, and keeps the blink clock running", () => {
	const drawn = [];
	let blinking = 0;
	const draw = {
		image: ( _frame, r, path ) => drawn.push( { path, r } ),
		rect: ( _frame, r, _color, path, uv ) => drawn.push( { path, r, uv } )
	};
	// Fakes of the frame's primitives and the HUD view: only what the
	// drawer reads.
	const deps = /** @type {any} */ ({ draw, resources: { has: () => true }, hudCopy: key => key });
	const hud = createDurabilityWarningHud( deps );
	const node = { rect: [ 0, 0, 32, 32 ], size: [ 32, 32 ] };
	const view = /** @type {any} */ ({
		hudData: { windows: { ifdurabilityerr: { GDR_EQUIP_ERR_0: node, GDR_EQUIP_ERR_1: node } } },
		game: { inventory: [ worn( 0, 0, { icon: "broken.ddj" } ), worn( 1, 4, { icon: ICON } ) ] },
		itemSlots: { iconPath: icon => "Media/icon/" + icon, warningPhase: BLINK_PHASE, warningShown: () => blinking++ }
	});
	const frame = /** @type {any} */ ({ w: 1024, paths: [], controls: [], blocks: [], white: [ 1, 1, 1, 1 ] });
	hud.draw( frame, view, ( _key, r ) => r );
	// The sprites resolve to their published textures (native-image-path.ts).
	assert.deepEqual( drawn.map( d => d.path.replace( /^.*\//, "" ) ), [
		"broken.ddj",
		"icon_item_broken.texture",
		"eu_heavy_m_clo_01_sa_b.ddj",
		"icon_item_warning.texture"
	] );
	assert.deepEqual( drawn[3].uv, equipmentWarningUv( BLINK_PHASE ) );
	assert.equal( blinking, 1, "only the worn item blinks" );
});
