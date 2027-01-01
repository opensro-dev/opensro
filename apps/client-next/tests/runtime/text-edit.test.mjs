/*
===========================================================================

text-edit.test.mjs - what a text control draws while a player types in it

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { EDIT_CARET_WIDTH, textBoard, textEdit } = await import( "../../src/engine/runtime/ui/frame/text-edit.ts" );

const LETTER_WIDTH = 10;
const LINE_HEIGHT = 16;
const RIGHT = 2;
const WHITE = /** @type {const} */ ([ 1, 1, 1, 1 ]);

/** @typedef {import("../../src/engine/contracts/ui.ts").UiQuad} Quad */

/*
================
fixture - a frame whose letters are all LETTER_WIDTH wide
================
*/
function fixture() {
	/** @type {string[]} */
	const lines = [];
	/** @type {any} */
	const frame = {
		quads: [],
		controls: [],
		full: [ 0, 0, 800, 600 ],
		white: WHITE,
		text: {
			run: ( /** @type {string} */ value ) => ({ width: value.length * LETTER_WIDTH }),
			boardHeight: () => LINE_HEIGHT,
			quads: ( /** @type {string} */ value, /** @type {number[]} */ rect ) => {
				lines.push( value + "@" + rect[0] );
				return [];
			}
		}
	};
	return { frame, lines };
}

/*
================
control - an authored edit 100 wide at (20,30)
================
*/
function control( hAlign = 0 ) {
	/** @type {any} */
	const node = {
		name: "edit",
		rect: [ 20, 30, 100, LINE_HEIGHT ],
		size: [ 0, 0 ],
		client: [ 0, 0, 0, 0 ],
		hAlign,
		vAlign: 1
	};
	return node;
}

/** The solid rectangles: the selection has a tint, the caret is white. */
/** @param {Quad[]} quads @param {boolean} white */
const solid = ( quads, white ) => quads.filter( quad => (quad.color[0] === 1) === white ).map( quad => quad.rect );

const TYPING = { focused: true, caretVisible: true, maxLength: 99, ox: 0, oy: 0, id: "edit" };

test("an empty right-aligned edit keeps its whole caret inside the control", () => {
	const { frame } = fixture();
	textEdit( frame, { ...TYPING, node: control( RIGHT ), value: "", native: true, selection: [ 0, 0, 0 ] } );
	assert.deepEqual( solid( frame.quads, true ), [ [ 120 - EDIT_CARET_WIDTH, 30, EDIT_CARET_WIDTH, LINE_HEIGHT ] ] );
});

test("a value wider than its edit scrolls to the caret and back", () => {
	const { frame, lines } = fixture(), value = "abcdefghijklmno";
	textEdit( frame, { ...TYPING, node: control(), value, selection: [ 15, 15, 15 ] } );
	textEdit( frame, { ...TYPING, node: control(), value, selection: [ 0, 0, 0 ] } );
	const scrolled = value.length * LETTER_WIDTH - 100 + EDIT_CARET_WIDTH;
	assert.deepEqual( lines, [ value + "@" + (20 - scrolled), value + "@20" ] );
	assert.deepEqual( solid( frame.quads, true ).map( rect => rect[0] ), [ 118, 20 ] );
});

test("an edit without the focus draws its value and no caret or selection", () => {
	const { frame, lines } = fixture();
	textEdit( frame, { ...TYPING, node: control(), value: "abc", focused: false, selection: [ 0, 2, 2 ] } );
	assert.deepEqual( lines, [ "abc@20" ] );
	assert.equal( frame.quads.length, 0 );
	assert.equal( frame.controls.length, 1 );
});

test("what an edit shows for its value sets the selection and the caret", () => {
	const { frame, lines } = fixture();
	const display = ( /** @type {string} */ part ) => part.replace( "#", "[item]" );
	textEdit( frame, { ...TYPING, node: control(), value: "#a", display, selection: [ 0, 1, 1 ] } );
	assert.deepEqual( lines, [ "[item]a@20" ] );
	assert.deepEqual( solid( frame.quads, false ).map( rect => rect[2] ), [ 60 ] );
	assert.deepEqual( solid( frame.quads, true ).map( rect => rect[0] ), [ 80 ] );
	assert.equal( frame.controls[0].value, "#a" );
});

test("a wrapped edit names each item link by its place in the whole value", () => {
	const { frame, lines } = fixture(), names = [ "[ab]", "[cdef]" ];
	// As the chat's links are: counted from the start of the text it gets.
	const display = ( /** @type {string} */ part ) => {
		let next = 0;
		return part.replace( /#/g, () => names[next++] ?? "?" );
	};
	const node = { ...control(), rect: [ 20, 30, 102, LINE_HEIGHT * 2 ] };
	// The first line holds ten letters, so the second link starts the second.
	textEdit( frame, { ...TYPING, node, value: "#xxxxx#yy", display, wrap: true, selection: [ 6, 8, 8 ] } );
	assert.deepEqual( lines, [ "[ab]xxxxx@20", "[cdef]yy@20" ] );
	assert.deepEqual( solid( frame.quads, false ), [ [ 20, 30 + LINE_HEIGHT, 70, LINE_HEIGHT ] ] );
	assert.deepEqual( solid( frame.quads, true ), [ [ 90, 30 + LINE_HEIGHT, EDIT_CARET_WIDTH, LINE_HEIGHT ] ] );
});

test("a board scrolls to the caret's line and selects across lines", () => {
	const { frame, lines } = fixture(), value = "one\ntwo\nthree";
	textBoard( frame, {
		...TYPING,
		label: "board",
		r: [ 20, 30, 100, LINE_HEIGHT * 2 ],
		value,
		selection: [ 5, value.length, value.length ]
	} );
	assert.deepEqual( lines, [ "two@20", "three@20" ] );
	assert.deepEqual( solid( frame.quads, false ), [
		[ 30, 30, 20, LINE_HEIGHT ],
		[ 20, 46, 50, LINE_HEIGHT ]
	] );
	assert.deepEqual( solid( frame.quads, true ), [ [ 70, 46, 1, LINE_HEIGHT ] ] );
});
