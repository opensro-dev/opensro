/*
===========================================================================

question-box.test.mjs - the Yes and No question box

What hud/question-box.ts draws, on a frame that records the calls: the box,
the question as lines or as wrapped text, and the two answers.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { drawQuestionBox } = await import( "../../src/engine/runtime/ui/hud/question-box.ts" );

const WHITE = [ 1, 1, 1, 1 ];
// The fixed 308 x 148 box centred on a 1000 x 700 screen.
const BOX = [ 346, 276, 308, 148 ];

/*
================
draw

One question on a 1000 x 700 screen whose wrapped text is `height` tall.
================
*/
function draw( question, { height = 30, yes = [ "ask-yes" ] } = {} ) {
	/** @type {any} */
	const calls = { lines: [], wrapped: [], buttons: [] };
	const frame = {
		w: 1000,
		h: 700,
		full: [ 0, 0, 1000, 700 ],
		white: WHITE,
		quads: [],
		paths: [],
		resources: { size: () => undefined },
		copy: key => "copy:" + key,
		text: {
			quads: ( value, rect, _clip, _color, style ) => {
				calls.lines.push( [ value, rect, style ] );
				return [];
			},
			guide: ( tokens, rect ) => {
				calls.wrapped.push( [ tokens.map( t => t.value ?? "" ).join( "" ), rect ] );
				return { quads: [ "text" ], paths: [ "art" ], height };
			}
		}
	};
	drawQuestionBox(
		/** @type {any} */ (frame),
		{ button: ( _frame, spec ) => calls.buttons.push( spec ) },
		/** @type {any} */ ({
			caption: "Caption",
			question,
			yes,
			no: "ask-no",
			chrome: ( box, caption ) => calls.chrome = [ box.frame, caption ]
		})
	);
	return { ...calls, frame };
}

test("lines stand centred at the box's two places and the answers under them", () => {
	const { chrome, lines, buttons } = draw( { lines: [ "First", "Second" ] } );
	const style = { hAlign: 1, vAlign: 0 };
	assert.deepEqual( chrome, [ BOX, "Caption" ] );
	assert.deepEqual( lines, [
		[ "First", [ 346, 328, 300, 12 ], style ],
		[ "Second", [ 352, 346, 300, 12 ], style ]
	] );
	assert.deepEqual( buttons, [
		{ id: "ask-yes", value: "copy:UIIT_CTL_YES", x: 418, y: 375, width: 76 },
		{ id: "ask-no", value: "copy:UIIT_CTL_NO", x: 498, y: 375, width: 76 }
	] );
	assert.equal( draw( { lines: [ "Only" ] } ).lines.length, 1 );
});

test("an answer's own caption replaces Yes, and an unloaded one does not", () => {
	assert.equal( draw( { lines: [ "?" ] }, { yes: [ "ask-yes", "Repair all" ] } ).buttons[0].value, "Repair all" );
	assert.equal( draw( { lines: [ "?" ] }, { yes: [ "ask-yes", "" ] } ).buttons[0].value, "copy:UIIT_CTL_YES" );
});

test("a wrapped question keeps the box's size whatever its height", () => {
	const { chrome, wrapped, frame, buttons } = draw( { wrapped: "Really?" }, { height: 90 } );
	assert.deepEqual( chrome[0], BOX );
	assert.deepEqual( wrapped, [ [ "Really?", [ 350, 324, 300, 49 ] ] ] );
	assert.deepEqual( [ frame.quads, frame.paths ], [ [ "text" ], [ "art" ] ] );
	assert.equal( buttons[0].y, 375 );
});

test("a growing question makes the box taller and moves its answers down", () => {
	const short = draw( { wrapped: "Really?", grows: true } ),
		tall = draw( { wrapped: "Really?", grows: true }, { height: 63 } );
	assert.deepEqual( short.chrome[0], BOX );
	// 63 pixels of text are 20 more than the box has room for.
	assert.deepEqual( tall.chrome[0], [ 346, 266, 308, 168 ] );
	assert.deepEqual( tall.wrapped.at( -1 )[1], [ 350, 318, 300, 63 ] );
	assert.equal( tall.buttons[0].y - tall.chrome[0][1], short.buttons[0].y - short.chrome[0][1] + 20 );
});
