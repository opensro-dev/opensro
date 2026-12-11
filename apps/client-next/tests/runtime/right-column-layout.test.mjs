/*
===========================================================================

right-column-layout.test.mjs - the right column's order, and the bar's spot

The pure owners: right-column-layout.ts stacks the gauge slot, the icon
row, the extended bar and the guide icons; extended-quickslot-placement.ts
keeps a player's own bar spot and drops the native default a save held.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const {
	barOrigin,
	guideBubbleAnchor,
	guideRect,
	guideTop,
	iconRow,
	nextGuideTop,
	rowBottom,
	stackTop,
	COLUMN_GAP,
	COLUMN_RIGHT_INSET
} = await import(
	"../../src/engine/runtime/ui/hud/right-column-layout.ts"
);
const { tooltipBubble } = await import( "../../src/engine/foundation/ui/helper-bubble.ts" );
const { serverEventLayout } = await import( "../../src/engine/runtime/ui/hud/server-event-hud.ts" );
const { createExtendedPlacement } = await import( "../../src/engine/runtime/ui/hud/extended-quickslot-placement.ts" );

// A desktop minimap rect at a 1600-wide screen.
const WIDTH = 1600, HEIGHT = 900;
/** @type {[number, number, number, number]} */
const MINIMAP = [ 1440, 0, 160, 184 ];
// The macro icon's art size and the bar's header extent.
/** @type {[number, number]} */
const MACRO = [ 32, 32 ];
/** @type {[number, number]} */
const HEADER = [ 80, 32 ];
// The native unremembered bar spot (0x69e330): right edge 0x1a in, top 0xb5.
const NATIVE_RIGHT_INSET = 0x1a, NATIVE_TOP = 0xb5;
// A bar's full drawn rect at its default spot (header plus two slot columns).
const BAR_HEIGHT = 208;
// The guide icons' size.
const GUIDE = 40;

/*
================
overlaps
================
*/
function overlaps( a, b ) {
	return a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
}

test("the Berserker mode label clears the guide icons at the reported window size", () => {
	const width = Math.floor( 1281 / 1.1 ), height = Math.floor( 721 / 1.1 );
	/** @type {import("../../src/engine/contracts/ui").UiRect} */
	const guide = [ width - 48, 180, 40, 40 ];
	/** @type {import("../../src/engine/contracts/ui").UiRect} */
	const macro = [ guide[0] - 42, 180, 40, 40 ];
	const bubble = tooltipBubble(
		[ { value: "Berserker mode", color: 0xffffffff } ],
		guideBubbleAnchor( guide, [ macro ] ),
		[ 0, 0, width, height ],
		() => 128
	);
	assert.ok( bubble.quads.every( quad => !overlaps( quad.rect, macro ) && !overlaps( quad.rect, guide ) ) );
});

/*
================
slotBottom

The gauge slot's bottom under the minimap, as guide-icons-hud.ts names it.
================
*/
/*
================
must

The value, failing the test when it is absent.
================
*/
/**
 * @template T
 * @param {T | undefined | null} value
 * @returns {T}
 */
function must( value ) {
	assert.ok( value !== undefined && value !== null );
	return value;
}

/*
================
slotBottom

The gauge slot's bottom under the minimap, as guide-icons-hud.ts names it.
================
*/
/**
 * @param {number} width
 * @param {[number, number, number, number]} minimap
 */
function slotBottom( width, minimap ) {
	const snow = serverEventLayout( width, minimap ).snow;
	return snow[1] + snow[3];
}

test("the icon row starts under the gauge slot and lays icons right to left", () => {
	const row = iconRow( WIDTH, slotBottom( WIDTH, MINIMAP ), [ MACRO, MACRO ] );
	const macro = must( row[0] ), duel = must( row[1] );
	assert.equal( macro[1], slotBottom( WIDTH, MINIMAP ) + COLUMN_GAP );
	assert.equal( macro[0] + macro[2], WIDTH - COLUMN_RIGHT_INSET );
	assert.equal( duel[0] + duel[2], macro[0] - COLUMN_GAP );
	assert.equal( rowBottom( slotBottom( WIDTH, MINIMAP ), [ macro, duel ] ), macro[1] + macro[3] );
});

test("an empty icon row takes no room", () => {
	assert.deepEqual( iconRow( WIDTH, slotBottom( WIDTH, MINIMAP ), [ undefined ] ), [ undefined ] );
	assert.equal( rowBottom( slotBottom( WIDTH, MINIMAP ), [ undefined ] ), slotBottom( WIDTH, MINIMAP ) );
});

test("gauge slot, icon row, bar and guides never overlap at their default spots", () => {
	for ( const width of [ 1024, 1281, 1600, 1920 ] ) {
		/** @type {[number, number, number, number]} */
		const minimap = [ width - MINIMAP[2], 0, MINIMAP[2], MINIMAP[3] ];
		const gauge = serverEventLayout( width, minimap ).frame;
		const row = iconRow( width, slotBottom( width, minimap ), [ MACRO ] );
		const macro = must( row[0] );
		const above = rowBottom( slotBottom( width, minimap ), row );
		const origin = barOrigin( width, above, HEADER[0] );
		/** @type {[number, number, number, number]} */
		const bar = [ origin[0], origin[1], HEADER[0], BAR_HEIGHT ];
		const top = guideTop( width, above, bar, GUIDE );
		const first = guideRect( width, top, [ GUIDE, GUIDE ] );
		const guides = [ first, guideRect( width, nextGuideTop( first ), [ GUIDE, GUIDE ] ) ];
		const rects = [ gauge, macro, bar, guides[0], guides[1] ];
		const names = [ "gauge", "macro", "bar", "academy", "event" ];
		for ( let i = 0; i < rects.length; i++ ) {
			for ( let j = i + 1; j < rects.length; j++ ) {
				assert.ok( !overlaps( rects[i], rects[j] ), `${width}: ${names[i]} x ${names[j]}` );
			}
		}
		assert.ok( macro[1] >= gauge[1] + gauge[3], "macro under the gauge" );
		assert.ok( bar[1] >= macro[1] + macro[3], "bar under the macro icon" );
		assert.ok( guides[0][1] >= bar[1] + bar[3], "guides under the bar" );
	}
});

test("a bar dragged out of the column leaves the guides under the icon row", () => {
	const above = rowBottom( slotBottom( WIDTH, MINIMAP ), iconRow( WIDTH, slotBottom( WIDTH, MINIMAP ), [ MACRO ] ) );
	assert.equal( guideTop( WIDTH, above, [ 400, 300, HEADER[0], BAR_HEIGHT ], GUIDE ), above + COLUMN_GAP );
	assert.equal( guideTop( WIDTH, above, null, GUIDE ), above + COLUMN_GAP );
});

/*
================
placement
================
*/
/** @param {readonly [number, number] | null} [remembered] */
function placement( remembered = null ) {
	return createExtendedPlacement( { takeRemembered: () => remembered } );
}

test("the bar's default follows the column and is never persisted", () => {
	const owner = placement();
	owner.setColumn( 240 );
	assert.deepEqual( owner.origin( WIDTH, HEIGHT, HEADER, false ), barOrigin( WIDTH, 240, HEADER[0] ) );
	owner.setColumn( 200 );
	assert.deepEqual( owner.origin( WIDTH, HEIGHT, HEADER, false ), barOrigin( WIDTH, 200, HEADER[0] ) );
	assert.equal( owner.position(), null );
});

test("without a column the bar keeps its native spot (0x69e330)", () => {
	const owner = placement();
	assert.deepEqual( owner.origin( WIDTH, HEIGHT, HEADER, false ), [
		WIDTH - HEADER[0] - NATIVE_RIGHT_INSET,
		NATIVE_TOP
	] );
});

test("a drag becomes the player's spot and outlives the column", () => {
	const owner = placement();
	owner.setColumn( 240 );
	const start = owner.origin( WIDTH, HEIGHT, HEADER, false );
	owner.drag( { width: WIDTH, height: HEIGHT, extent: HEADER, dx: -300, dy: 50 } );
	owner.setColumn( 100 );
	assert.deepEqual( owner.origin( WIDTH, HEIGHT, HEADER, false ), [ start[0] - 300, start[1] + 50 ] );
	assert.deepEqual( owner.position(), [ start[0] - 300, start[1] + 50 ] );
});

test("a remembered spot is kept, but the native default a save held is not", () => {
	const own = placement( [ 300, 400 ] );
	own.setColumn( 240 );
	assert.deepEqual( own.origin( WIDTH, HEIGHT, HEADER, false ), [ 300, 400 ] );
	const legacy = placement( [ WIDTH - HEADER[0] - NATIVE_RIGHT_INSET, NATIVE_TOP ] );
	legacy.setColumn( 240 );
	assert.deepEqual( legacy.origin( WIDTH, HEIGHT, HEADER, false ), barOrigin( WIDTH, 240, HEADER[0] ) );
	assert.equal( legacy.position(), null );
});

test("the compact layout centres an unplaced bar and clamps a placed one", () => {
	const owner = placement();
	assert.deepEqual( owner.origin( 800, 600, HEADER, true ), [ (800 - HEADER[0]) / 2, 80 ] );
	owner.drag( { width: 800, height: 600, extent: HEADER, compactBandTop: 400, dx: 5000, dy: 5000 } );
	const [x, y] = owner.origin( 800, 600, HEADER, true );
	assert.ok( x <= 800 - HEADER[0] && y <= 600 - HEADER[1] );
});

test("reset forgets the player's spot", () => {
	const owner = placement();
	owner.drag( { width: WIDTH, height: HEIGHT, extent: HEADER, dx: -10, dy: 0 } );
	owner.reset();
	assert.equal( owner.position(), null );
});

test("guides of different sizes stack one under the other without touching", () => {
	const quest = guideRect( WIDTH, 300, [ 28, 34 ] );
	const academy = guideRect( WIDTH, nextGuideTop( quest ), [ GUIDE, GUIDE ] );
	assert.equal( quest[0] + quest[2], WIDTH - COLUMN_RIGHT_INSET, "right-aligned at its own width" );
	assert.equal( academy[1], quest[1] + quest[3] + COLUMN_GAP );
	assert.ok( !overlaps( quest, academy ) );
});

test("the v1.696 stack starts under a bar that stands in its first row", () => {
	/** @type {[number, number, number, number]} */
	const band = [ WIDTH - 174, 180, 166, GUIDE ];
	/** @type {[number, number, number, number]} */
	const bar = [ WIDTH - 140, 181, 142, 229 ];
	assert.equal( stackTop( 180, band, bar ), bar[1] + bar[3] + COLUMN_GAP );
	assert.equal( stackTop( 180, band, null ), 180, "no bar keeps the native top" );
	/** @type {[number, number, number, number]} */
	const moved = [ 200, 400, 142, 229 ];
	assert.equal( stackTop( 180, band, moved ), 180, "a bar dragged elsewhere keeps the native top" );
});
