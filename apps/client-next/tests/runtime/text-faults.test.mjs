/*
===========================================================================

text-faults.test.mjs - the UI gallery's check for misplaced text

tools/ui-gallery/text-faults.ts names every painted line that reaches its
button's or window's edge, or runs into another line.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { textFaults } = await import( "../../tools/ui-gallery/text-faults.ts" );

const SCREEN = [ 0, 0, 400, 300 ], WHITE = [ 1, 1, 1, 1 ], LETTER = [ 6, 9 ];
const FRAME = "/frame/mframe_wnd_";
// A letter's place in the atlas is its own code here.
/** @type {import("../../tools/ui-gallery/text-faults.ts").GlyphReader} */
const read = ( [code] ) => String.fromCharCode( code );
const button = ( id, rect ) => ({ id, label: id, kind: "button", rect });

/*
================
line
================
*/
/** @returns {any} */
function line( value, x, y, clip = SCREEN ) {
	const glyphs = [ ...value ].map( ( letter, i ) => ({
		x: i * LETTER[0],
		y: 0,
		width: LETTER[0],
		height: LETTER[1],
		uv: [ letter.charCodeAt( 0 ), 0, 0, 0 ]
	}) );
	const rect = [ x, y, value.length * LETTER[0], LETTER[1] ];
	return { rect, clip, color: WHITE, uv: [ 0, 0, 0, 0 ], texture: "font", run: { glyphs } };
}

/*
================
frame

The four corners of a window's ring, as frameRing pushes them.
================
*/
/** @returns {any[]} */
function frame( [x, y, w, h] ) {
	const corner = ( part, left, top ) => ({
		rect: [ left, top, 8, 8 ],
		clip: SCREEN,
		color: WHITE,
		uv: [ 0, 0, 1, 1 ],
		texture: FRAME + part + ".texture"
	});
	return [
		corner( "left_up", x, y ),
		corner( "right_up", x + w - 8, y ),
		corner( "right_down", x + w - 8, y + h - 8 ),
		corner( "left_down", x, y + h - 8 )
	];
}

const kinds = ( quads, controls = [] ) =>
	textFaults( quads, controls, read ).map( fault => fault.kind + ":" + fault.text );

test("text inside its window and its button is no fault", () => {
	const quads = [ ...frame( [ 10, 10, 200, 100 ] ), line( "Repair", 60, 40 ) ];
	assert.deepEqual( kinds( quads, [ button( "ok", [ 50, 34, 60, 24 ] ) ] ), [] );
});

test("a line that leaves its window is named with the window", () => {
	const quads = [ ...frame( [ 10, 10, 100, 100 ] ), line( "A sentence too long", 5, 40 ) ];
	const [fault] = textFaults( quads, [], read );
	assert.equal( fault.kind, "outside-window" );
	assert.equal( fault.other, FRAME );
	assert.deepEqual( fault.otherRect, [ 10, 10, 110, 110 ] );
});

test("a caption on its button's rim is a fault, across and down", () => {
	const place = [ button( "ok", [ 50, 34, 60, 24 ] ) ];
	assert.deepEqual( kinds( [ line( "Application", 47, 40 ) ], place ), [ "outside-button:Application" ] );
	assert.deepEqual( kinds( [ line( "siege", 60, 49 ) ], place ), [ "outside-button:siege" ] );
});

test("two lines that cross are a fault, unless something is painted between them", () => {
	const first = line( "Tax rate", 20, 20 ), second = line( "Levying", 40, 24 );
	assert.deepEqual( kinds( [ first, second ] ), [ "over-text:Tax rate" ] );
	const box = { ...frame( [ 0, 0, 200, 100 ] )[0], rect: [ 0, 0, 200, 100 ], texture: "" };
	assert.deepEqual( kinds( [ first, box, second ] ), [] );
	assert.deepEqual( kinds( [ first, line( "Tax rate", 21, 21 ) ] ), [], "a shadow is the same line" );
});

test("cut-off letters and names over the world count for nothing", () => {
	const window = frame( [ 10, 10, 100, 100 ] );
	assert.deepEqual( kinds( [ ...window, line( "A sentence too long", 20, 40, [ 20, 40, 60, 12 ] ) ] ), [] );
	assert.deepEqual( kinds( [ ...window, { ...line( "A sentence too long", 5, 40 ), characterAnchor: 1 } ] ), [] );
});
