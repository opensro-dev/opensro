/*
===========================================================================

chat-scrollbar.test.mjs - the chat bar's pieces follow the list geometry

chatScrollbar (foundation/ui/chat-scrollbar.ts) draws the chat window's
bar through vertical-scroll.ts, the same pieces the op-list windows use:
the track from the bar's top to the down arrow, the arrows above and
below, and the thumb whose travel follows the scroll. The chat's value
counts the rows below the thumb, so the top of the list puts the thumb
at the bottom of the track.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { chatScrollbar } = await import( "../../src/engine/foundation/ui/chat-scrollbar.ts" );

// The chat window's bar: 16 wide, 120 of travel.
/** @type {[number, number, number, number]} */
const BAR = [ 100, 50, 16, 120 ];
/** @type {[number, number, number, number]} */
const CLIP = [ 0, 0, 1024, 768 ];
/** @type {( path: string ) => readonly [number, number] | undefined} */
const SIZE = () => [ 16, 16 ];

/**
 * One draw of the bar at a scroll offset, with the thumb, the arrows and
 * the track's quad.
 * @param {number} offset
 */
function draw( offset ) {
	const bar = chatScrollbar(
		"chat",
		BAR,
		100,
		10,
		offset,
		SIZE,
		CLIP,
		null,
		null
	);
	/** @param {string} id */
	const control = id => {
		const found = bar.controls.find( c => c.id === "chat-" + id );
		assert.ok( found, "the bar draws the " + id + " control" );
		return found;
	};
	const track = bar.quads[0];
	assert.ok( track, "the bar draws its track" );
	return { bar, track, thumb: control( "thumb" ), up: control( "up" ), down: control( "down" ) };
}

test("the chat bar lays its track, arrows and thumb as the list's vertical scroll does", () => {
	const { track, up, down, thumb } = draw( 0 );
	assert.deepEqual( track.rect, [ 100, 50, 16, 136 ], "the track runs the thumb's travel plus one piece" );
	assert.deepEqual( up.rect, [ 100, 34, 16, 16 ], "the up arrow sits one piece above the track" );
	assert.deepEqual( down.rect, [ 100, 186, 16, 16 ], "the down arrow one piece below it" );
	assert.ok( thumb.draggable, "the thumb is the drag handle" );
});

test("the chat's value counts the rows below the thumb, so 0 puts the thumb at the bottom", () => {
	assert.equal( draw( 0 ).thumb.rect[1], 170, "top of the list: the thumb rests at the bottom" );
	assert.equal( draw( 90 ).thumb.rect[1], 50, "bottom of the list: the thumb rests at the top" );
	assert.equal( draw( 45 ).thumb.rect[1], 110, "halfway down the track" );
});

test("a bar with nothing to scroll keeps its thumb at the top of the track", () => {
	const bar = chatScrollbar( "chat", BAR, 10, 10, 0, SIZE, CLIP, null, null );
	const thumb = bar.controls.find( c => c.id === "chat-thumb" );
	assert.equal( bar.range, 0 );
	assert.ok( thumb, "the thumb is still drawn" );
	assert.deepEqual( thumb.rect, [ 100, 50, 16, 16 ] );
});

test("every piece names the game's own file, with the hover and press faces of the buttons", () => {
	const root = "/assets/images/Media_extracted/interface/";
	/** @param {string | null} hover @param {string | null} pressed */
	const textures = ( hover, pressed ) =>
		chatScrollbar( "chat", BAR, 100, 10, 0, SIZE, CLIP, hover, pressed ).quads.map( quad => quad.texture );
	assert.deepEqual( textures( null, null ), [
		root + "ifcommon/com_scroll_bar.texture",
		root + "chattingwnd/chat_arrow_up.texture",
		root + "chattingwnd/chat_arrow_down.texture",
		root + "ifcommon/com_scroll_button.texture"
	] );
	assert.equal( textures( "chat-up", null )[1], root + "chattingwnd/chat_arrow_up_focus.texture" );
	assert.equal( textures( null, "chat-thumb" )[3], root + "ifcommon/com_scroll_button_press.texture" );
});

test("the macro window's rail fills its grid's height and moves its thumb the whole way", async () => {
	const { penOf } = await import( "../../src/engine/runtime/ui/hud/sro-macro-window.ts" );
	const height = 200, lastRow = 4;
	/** @param {number} scroll */
	const rail = scroll => {
		/** @type {{ r: readonly number[], path: string }[]} */
		const images = [];
		/** @type {{ id: string, rect: readonly number[] }[]} */
		const controls = [];
		const frame = /** @type {never} */ ({ controls });
		/** @type {( frame: unknown, spec: { r: readonly number[], path: string } ) => void} */
		const image = ( _frame, spec ) => {
			images.push( spec );
		};
		penOf( frame, /** @type {never} */ ({ image }), key => key )
			.scrollBar( "skill-scroll", [ 300, 40, 16, height ], scroll, lastRow );
		return { rects: images.map( spec => spec.r ), ids: controls.map( c => c.id ) };
	};
	const track = [ 300, 56, 16, 168 ], up = [ 300, 40, 16, 16 ], down = [ 300, 224, 16, 16 ];
	assert.deepEqual( rail( 0 ), {
		rects: [ track, up, down, [ 300, 56, 16, 16 ] ],
		ids: [ "sro-macro:wheel:use:bar", "sro-macro:skill-scroll:1" ]
	} );
	assert.deepEqual( rail( lastRow ), {
		rects: [ track, up, down, [ 300, 208, 16, 16 ] ],
		ids: [ "sro-macro:wheel:use:bar", "sro-macro:skill-scroll:-1" ]
	} );
});
