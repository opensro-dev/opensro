/*
===========================================================================

right-column-layout.test.mjs - the right column's order, and the bar's spot

The pure owners: right-column-layout.ts stacks the gauge slot, the icon
row (the macro, duel and guide icons on one band), the quest tracker and
the extended bar, a gap apart (owner, 2026-12-12: the tracker touched the
bar);
extended-quickslot-placement.ts keeps a player's own bar spot and drops
the native default a save held.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const {
	barOrigin,
	guideBubbleAnchor,
	guideRowStart,
	iconRow,
	nextRowRight,
	rowBottom,
	rowSlot,
	stackTop,
	trackerBottom,
	COLUMN_GAP,
	COLUMN_RIGHT_INSET,
	ROW_HEIGHT
} = await import(
	"../../src/engine/runtime/ui/hud/right-column-layout.ts"
);
const { tooltipBubble } = await import( "../../src/engine/foundation/ui/helper-bubble.ts" );
const { serverEventLayout } = await import( "../../src/engine/runtime/ui/hud/server-event-hud.ts" );
const { createExtendedPlacement } = await import( "../../src/engine/runtime/ui/hud/extended-quickslot-placement.ts" );
const { QUEST_TRACKER_Y, questTrackerPlacement } = await import( "../../src/engine/foundation/ui/quest-list.ts" );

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
// The main skill bar's height at the screen's bottom, its later skin.
const MAIN_BAR = 68;
// The chat ends here; the minimap starts this far from the right edge.
const CHAT_WIDTH = 400, MINIMAP_INSET = 0x81;
// The guide icons' size, and the level-up quest notice's art.
const GUIDE = 40;
/** @type {[number, number]} */
const QUEST = [ 28, 34 ];
// The quest tracker's width (questminilist.2dt) and a tracked quest's
// height, header included.
const TRACKER_WIDTH = 324, TRACKER_HEIGHT = 120;
// How far past the tracker's line a taller icon row may end.
const ROW_PAST_LINE = 30;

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
centre

A rect's vertical centre.
================
*/
/** @param {readonly number[]} rect */
function centre( rect ) {
	return rect[1] + rect[3] / 2;
}

/*
================
guideRow

The guides of the given sizes on the column's row, right to left, as
guide-icons-hud.ts columnGuide places them.
================
*/
/**
 * @param {number} width
 * @param {{ above: number, row: readonly any[], bar: any }} column
 * @param {readonly [number, number][]} sizes
 */
function guideRow( width, column, sizes ) {
	let [right, top] = guideRowStart( width, column, sizes[0][0] );
	return sizes.map( size => {
		const rect = rowSlot( right, top, size );
		right = nextRowRight( rect );
		return rect;
	} );
}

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

test("the icon row starts under the gauge slot and lays icons right to left on one band", () => {
	const top = slotBottom( WIDTH, MINIMAP );
	const row = iconRow( WIDTH, top, [ MACRO, MACRO ] );
	const macro = must( row[0] ), duel = must( row[1] );
	assert.equal( centre( macro ), top + COLUMN_GAP + ROW_HEIGHT / 2 );
	assert.equal( macro[0] + macro[2], WIDTH - COLUMN_RIGHT_INSET );
	assert.equal( duel[0] + duel[2], macro[0] - COLUMN_GAP );
	assert.equal( duel[1], macro[1] );
	// The band keeps the guides' height whether a guide shows or not.
	assert.equal( rowBottom( top, [ macro, duel ] ), top + COLUMN_GAP + ROW_HEIGHT );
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
		const guides = guideRow( width, { above: slotBottom( width, minimap ), row, bar }, [
			[ GUIDE, GUIDE ],
			QUEST
		] );
		const rects = [ gauge, macro, bar, guides[0], guides[1] ];
		const names = [ "gauge", "macro", "bar", "academy", "quest" ];
		for ( let i = 0; i < rects.length; i++ ) {
			for ( let j = i + 1; j < rects.length; j++ ) {
				assert.ok( !overlaps( rects[i], rects[j] ), `${width}: ${names[i]} x ${names[j]}` );
			}
		}
		assert.ok( macro[1] >= gauge[1] + gauge[3], "macro under the gauge" );
		for ( const guide of guides ) {
			assert.equal( centre( guide ), centre( macro ), `${width}: the guides on the macro icon's row` );
			assert.ok( bar[1] >= guide[1] + guide[3], `${width}: the bar under the row` );
		}
		assert.ok( guides[1][0] < guides[0][0] && guides[0][0] < macro[0], "right to left: macro, academy, quest" );
	}
});

test("the tracker keeps its line under the icon row, and the bar stands a gap under it", () => {
	const top = slotBottom( WIDTH, MINIMAP ), row = iconRow( WIDTH, top, [ MACRO, MACRO ] );
	const above = rowBottom( top, row );
	assert.equal( trackerBottom( above, 0 ), above, "no tracked quest: the bar hangs from the row" );
	const bottom = trackerBottom( above, TRACKER_HEIGHT );
	assert.equal( bottom, QUEST_TRACKER_Y + TRACKER_HEIGHT, "the tracker on its authored line" );
	const [tx, ty] = questTrackerPlacement( {
		screenWidth: WIDTH,
		screenHeight: HEIGHT,
		width: TRACKER_WIDTH,
		height: TRACKER_HEIGHT,
		windows: row.filter( rect => rect !== undefined )
	} );
	assert.equal( ty + TRACKER_HEIGHT, bottom, "the column and the tracker's own placement agree" );
	const origin = barOrigin( WIDTH, bottom, HEADER[0] );
	/** @type {[number, number, number, number]} */
	const tracker = [ tx, ty, TRACKER_WIDTH, TRACKER_HEIGHT ];
	assert.equal( origin[1], tracker[1] + tracker[3] + COLUMN_GAP, "the bar a gap under the tracker" );
	for ( const icon of row ) assert.ok( must( icon )[1] + must( icon )[3] <= tracker[1], "the icons over it" );
	const past = QUEST_TRACKER_Y + ROW_PAST_LINE;
	assert.equal( trackerBottom( past, TRACKER_HEIGHT ), past + COLUMN_GAP + TRACKER_HEIGHT, "a row past the line" );
});

test("the guides stay on the icon row wherever the bar is", () => {
	const above = slotBottom( WIDTH, MINIMAP ), row = iconRow( WIDTH, above, [ MACRO, MACRO ] );
	const onRow = guideRowStart( WIDTH, { above, row, bar: null }, GUIDE );
	assert.deepEqual( onRow, [ must( row[1] )[0] - COLUMN_GAP, must( row[0] )[1] - (ROW_HEIGHT - MACRO[1]) / 2 ] );
	// Dragged away, and dragged into the column under the row.
	/** @type {[number, number, number, number][]} */
	const bars = [ [ 400, 300, HEADER[0], BAR_HEIGHT ], [ WIDTH - 120, above + 60, HEADER[0], BAR_HEIGHT ] ];
	for ( const bar of bars ) assert.deepEqual( guideRowStart( WIDTH, { above, row, bar }, GUIDE ), onRow );
});

test("without a macro or duel icon the guides make a row of their own under the bar", () => {
	const above = slotBottom( WIDTH, MINIMAP );
	/** @type {[number, number, number, number]} */
	const bar = [ WIDTH - HEADER[0] - NATIVE_RIGHT_INSET, NATIVE_TOP, HEADER[0], BAR_HEIGHT ];
	const guides = guideRow( WIDTH, { above, row: [ undefined, undefined ], bar }, [ [ GUIDE, GUIDE ], QUEST ] );
	assert.equal( guides[0][0] + guides[0][2], WIDTH - COLUMN_RIGHT_INSET );
	assert.equal( guides[0][1], bar[1] + bar[3] + COLUMN_GAP );
	assert.equal( centre( guides[1] ), centre( guides[0] ) );
	assert.equal( guides[1][0] + guides[1][2], guides[0][0] - COLUMN_GAP );
	const free = guideRow( WIDTH, { above, row: [], bar: [ 400, 300, HEADER[0], BAR_HEIGHT ] }, [ [ GUIDE, GUIDE ] ] );
	assert.equal( free[0][1], above + COLUMN_GAP, "a bar dragged away leaves them under the gauge slot" );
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

test("a bar that would end below the screen stands beside the column", () => {
	const owner = placement();
	// Small windows with no icon in the column: the lane between the chat
	// and the minimap. At 854x393 the usual spot ends on the main bar.
	for ( const [width, height] of [ [ 640, 360 ], [ 667, 375 ], [ 667, 390 ], [ 854, 393 ] ] ) {
		const [left, top] = owner.origin( width, height, HEADER, false, BAR_HEIGHT );
		assert.ok( left >= CHAT_WIDTH, `${width}x${height}: right of the chat` );
		assert.ok( left + HEADER[0] <= width - MINIMAP_INSET, `${width}x${height}: left of the minimap` );
		assert.equal( top, height - MAIN_BAR - BAR_HEIGHT );
	}
	// No lane is free at 568x320: the native spot stays.
	assert.deepEqual( owner.origin( 568, 320, HEADER, false, BAR_HEIGHT ), [
		568 - HEADER[0] - NATIVE_RIGHT_INSET,
		NATIVE_TOP
	] );
	// A long quest tracker pushes the bar past a laptop window's bottom.
	const height = 640, above = trackerBottom( 230, 240 );
	owner.setColumn( above );
	/** @type {[number, number, number, number]} */
	const bar = [ ...owner.origin( WIDTH, height, HEADER, false, BAR_HEIGHT ), HEADER[0], BAR_HEIGHT ];
	assert.equal( bar[1] + bar[3], height - MAIN_BAR, "above the main skill bar" );
	assert.equal( overlaps( bar, [ WIDTH - TRACKER_WIDTH, 0, TRACKER_WIDTH, above ] ), false );
	// One pixel more room and it hangs under the tracker again.
	const fits = above + COLUMN_GAP + BAR_HEIGHT;
	assert.deepEqual(
		owner.origin( WIDTH, fits, HEADER, false, BAR_HEIGHT ),
		barOrigin( WIDTH, above, HEADER[0] )
	);
	assert.notDeepEqual(
		owner.origin( WIDTH, fits - 1, HEADER, false, BAR_HEIGHT ),
		barOrigin( WIDTH, above, HEADER[0] )
	);
	// A drag starts from where the bar is shown.
	const shown = owner.origin( WIDTH, height, HEADER, false, BAR_HEIGHT );
	owner.drag( { width: WIDTH, height, extent: HEADER, dx: -10, dy: -20 } );
	assert.deepEqual( owner.position(), [ shown[0] - 10, shown[1] - 20 ] );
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

test("icons of different sizes share the row's centre without touching", () => {
	const quest = rowSlot( WIDTH - COLUMN_RIGHT_INSET, 300, QUEST );
	const academy = rowSlot( nextRowRight( quest ), 300, [ GUIDE, GUIDE ] );
	const macro = rowSlot( nextRowRight( academy ), 300, MACRO );
	assert.equal( quest[0] + quest[2], WIDTH - COLUMN_RIGHT_INSET, "right-aligned at its own width" );
	assert.equal( academy[0] + academy[2], quest[0] - COLUMN_GAP );
	assert.ok( [ academy, macro ].every( rect => centre( rect ) === centre( quest ) && !overlaps( rect, quest ) ) );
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
