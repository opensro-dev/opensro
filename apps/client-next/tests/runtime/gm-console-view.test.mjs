/*
===========================================================================

gm-console-view.test.mjs - what the GM console's panel shows

Every letter is 6 wide here (noted-paint.mjs), so the prompt's box starts at
5 + 18 + 2 = 25 and is 575 wide.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { painted } from "../helpers/noted-paint.mjs";

const { drawGmConsole } = await import( "../../src/engine/runtime/ui/hud/gm-console-view.ts" );

const LIST = {
	height: 334,
	rowHeight: 13,
	tab: "monsters",
	counts: { items: 40, monsters: 30, uniques: 0 },
	first: 5,
	selected: 6,
	total: 30,
	rows: [ { codename: "MOB_A", name: "Wolf" }, { codename: "MOB_B", name: "Bear" } ]
};

/*
================
drawn
================
*/
function drawn( more = {} ) {
	const view = {
		y: 0,
		lines: [],
		text: "",
		selection: [ 0, 0 ],
		focused: true,
		caretVisible: true,
		caretHeight: 14,
		catalogue: null,
		...more
	};
	const { calls, frame, control } = painted( ( frame, draw ) => drawGmConsole( frame, draw, view ) );
	return { labels: calls.label ?? [], rects: calls.rect ?? [], frame, control };
}

test("the console shows its last seven lines over the prompt", () => {
	const { labels, frame, control } = drawn( { y: -40, lines: [ 1, 2, 3, 4, 5, 6, 7, 8, 9 ].map( String ) } );
	assert.deepEqual( labels.map( l => l.value ), [ "3", "4", "5", "6", "7", "8", "9", "C:>" ] );
	assert.deepEqual( [ labels[0].y, labels[6].y, labels[7].y ], [ -38, 40, 56 ] );
	assert.deepEqual( frame.blocks, [ [ 0, -40, 600, 112 ] ] );
	assert.deepEqual( control( "gm-input" ).rect, [ 25, 56, 575, 16 ] );
});

test("a line longer than the prompt scrolls so its caret stays inside", () => {
	const caret = length => drawn( { text: "x".repeat( length ), selection: [ length, length ] } ).rects[0].r;
	assert.deepEqual( caret( 2 ), [ 37, 96, 2, 14 ] );
	assert.deepEqual( caret( 200 ), [ 597, 96, 2, 14 ] );
	assert.deepEqual( drawn( { focused: false } ).rects, [], "no caret in a prompt that is not in use" );
});

test("marked text gets a bar of its own width", () => {
	const { rects } = drawn( { text: "/HELLO", selection: [ 1, 4 ], caretVisible: false } );
	assert.deepEqual( rects.map( r => r.r ), [ [ 31, 96, 18, 16 ] ] );
});

test("an open catalogue lists its rows, marks the chosen one and has a scrollbar", () => {
	const { labels, rects, control } = drawn( { catalogue: LIST, caretVisible: false } );
	assert.deepEqual( labels.map( l => l.value ), [
		"Items 40",
		"Monsters 30",
		"Uniques 0",
		"MOB_A",
		"Wolf",
		"MOB_B",
		"Bear",
		"C:>"
	] );
	assert.deepEqual( control( "gm-helper-row:6" ).rect, [ 0, 33, 600, 13 ] );
	assert.deepEqual( rects[0].r, [ 0, 33, 600, 13 ], "the chosen row" );
	const [track, thumb] = rects.slice( 1 ).map( r => r.r );
	assert.deepEqual( track, [ 596, 20, 4, 290 ] );
	assert.ok( thumb[1] > track[1] && thumb[1] + thumb[3] < track[1] + track[3], "partly down" );
});

test("a catalogue without a match says so, and one that fits has no scrollbar", () => {
	const empty = drawn( { catalogue: { ...LIST, rows: [], total: 0 }, caretVisible: false } );
	assert.ok( empty.labels.some( l => l.value === "No matching codename" ) );
	assert.deepEqual( empty.rects, [] );
	assert.equal( drawn( { catalogue: { ...LIST, total: 22, first: 0 }, caretVisible: false } ).rects.length, 0 );
});
