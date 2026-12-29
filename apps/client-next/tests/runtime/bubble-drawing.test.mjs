/*
===========================================================================

bubble-drawing.test.mjs - how a tooltip bubble is put on the screen

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { painted } from "../helpers/noted-paint.mjs";

const { drawBubble } = await import( "../../src/engine/runtime/ui/hud/bubble.ts" );
const { tooltipBubble } = await import( "../../src/engine/foundation/ui/helper-bubble.ts" );

const DARK = /** @type {const} */ ([ 0, 0, 0, 1 ]);

/*
================
shown

A one-line bubble beside a slot, with its border loaded or not.
================
*/
function shown( loaded, under ) {
	const rows = [ { value: "Sword", color: 0xffffffff } ];
	const bubble = tooltipBubble( rows, [ 100, 100, 32, 32 ], [ 0, 0, 800, 600 ], value => value.length * 6 );
	const { result, frame } = painted( frame => {
		frame.resources.has = () => loaded;
		return drawBubble( frame, bubble, under );
	} );
	return { drew: result, quads: frame.quads, paths: frame.paths, fill: bubble.quads[0] };
}

test("a bubble waits for its border and asks for it", () => {
	const { drew, quads, paths } = shown( false, undefined );
	assert.equal( drew, false );
	assert.deepEqual( quads, [] );
	assert.equal( paths.length, 2 );
});

test("the text comes last, over the fill and the border", () => {
	const { drew, quads, fill } = shown( true, undefined );
	assert.equal( drew, true );
	assert.equal( quads[0], fill );
	assert.equal( quads.at( -1 ).value, "Sword" );
});

test("a solid colour goes under the see-through fill when asked for", () => {
	const { quads, fill } = shown( true, DARK );
	assert.deepEqual( [ quads[0].color, quads[0].rect ], [ DARK, fill.rect ] );
	assert.equal( quads[1], fill );
});
