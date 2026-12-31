/*
===========================================================================

question-box.test.mjs - the Yes and No question box

What hud/question-box.ts draws, on a frame that records the calls: the box,
the question as lines, as wrapped text or under a heading, and the two
answers.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { drawQuestionBox } = await import( "../../src/engine/runtime/ui/hud/question-box.ts" );

const WHITE = [ 1, 1, 1, 1 ];
// The fixed 308 x 148 box centred on a 1000 x 700 screen.
const BOX = [ 346, 276, 308, 148 ];
const LETTER_WIDTH = 7;

/*
================
draw

One question on a 1000 x 700 screen whose wrapped text is `height` tall.
================
*/
function draw( question, { height = 30 } = {} ) {
	/** @type {any} */
	const calls = { lines: [], wrapped: [], buttons: [], images: [] };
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
			run: value => ({ width: value.length * LETTER_WIDTH }),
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
		{
			button: ( _frame, spec ) => calls.buttons.push( spec ),
			image: ( _frame, spec ) => calls.images.push( [ spec.path.split( "/" ).at( -1 ), spec.r ] )
		},
		/** @type {any} */ ({
			caption: "Caption",
			question,
			yes: "ask-yes",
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

test("a line too long for the box wraps between words, and the box grows with the rows", () => {
	const long = "Will you designate the place to be returned / resurrected here?";
	const { chrome, lines, buttons } = draw( { lines: [ "Jangan", long ] } );
	assert.deepEqual( lines.map( line => line[0] ).join( " " ), "Jangan " + long, "every word is there" );
	assert.equal( lines.length, 3 );
	for ( const [value] of lines ) assert.ok( value.length * LETTER_WIDTH <= 284, value );
	assert.deepEqual( lines.map( line => line[1][1] - lines[0][1][1] ), [ 0, 16, 32 ] );
	assert.ok( chrome[0][3] > BOX[3] );
	assert.ok( buttons[0].y >= lines[2][1][1] + 16, "the answers stand under the last row" );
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

test("a price to agree to stands in its field under the heading's plate (530D51)", () => {
	const { chrome, images, lines, buttons } = draw( { heading: "Repair all", ask: "Repair it?", price: 1234567 } );
	assert.deepEqual( chrome, [ [ 300, 243, 400, 210 ], "Caption" ] );
	assert.deepEqual( images, [
		[ "msgbox_skillname.texture", [ 394, 289, 212, 26 ] ],
		[ "msgbox_blackbox_04.texture", [ 449, 367, 124, 24 ] ]
	] );
	assert.deepEqual( lines, [
		[ "Repair all", [ 394, 289, 212, 26 ], { hAlign: 1, vAlign: 1 } ],
		[ "Repair it?", [ 300, 343, 400, 12 ], { hAlign: 1, vAlign: 0 } ],
		[ "1234567", [ 449, 369, 115, 22 ], { hAlign: 2, vAlign: 1 } ],
		[ "copy:UIIT_STT_GOLD", [ 578, 374, 30, 12 ], { hAlign: 1, vAlign: 0 } ]
	] );
	assert.deepEqual( buttons, [
		{ id: "ask-yes", value: "copy:UIIT_CTL_YES", x: 423, y: 411, width: 76 },
		{ id: "ask-no", value: "copy:UIIT_CTL_NO", x: 503, y: 411, width: 76 }
	] );
});

test("a fortress order's text stands under the plate, without a price field (530B89)", () => {
	const { chrome, images, wrapped, lines, buttons } = draw( { heading: "Structure", order: "Build it?" } );
	assert.deepEqual( chrome[0], [ 300, 243, 400, 200 ] );
	assert.deepEqual( images, [ [ "msgbox_skillname.texture", [ 394, 289, 212, 26 ] ] ] );
	assert.deepEqual( wrapped.at( -1 ), [ "Build it?", [ 356, 325, 300, 60 ] ] );
	assert.deepEqual( lines.map( line => line[0] ), [ "Structure" ] );
	assert.deepEqual( buttons.map( b => [ b.x, b.y ] ), [ [ 423, 391 ], [ 503, 391 ] ] );
});

test("an order's text taller than its control grows the box and moves the answers down", () => {
	const fits = draw( { heading: "Structure", order: "Build it?" }, { height: 60 } );
	const tall = draw( { heading: "Structure", order: "Build it?" }, { height: 80 } );
	assert.deepEqual( [ fits.chrome[0], fits.buttons[0].y ], [ [ 300, 243, 400, 200 ], 391 ] );
	assert.deepEqual( tall.chrome[0], [ 300, 233, 400, 220 ] );
	assert.deepEqual( tall.wrapped.at( -1 )[1], [ 356, 315, 300, 80 ] );
	assert.deepEqual( tall.buttons.map( b => b.y ), [ 401, 401 ] );
});
