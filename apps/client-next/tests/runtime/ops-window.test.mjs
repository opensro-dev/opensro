/*
===========================================================================

ops-window.test.mjs - the shared window around a list of draw operations

The steps around the content: one admission, the remembered place, the chrome
only where a title asks for it, the shapes, and the close button at the
corner last. Then the Collection Book, which places a second window beside itself.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
const { drawOpsWindow } = await import( "../../src/engine/runtime/ui/frame/ops-window.ts" );
const { drawCollectionBook } = await import( "../../src/engine/runtime/ui/hud/collection-book-view.ts" );

const FRAME = /** @type {any} */ ({ w: 1000, h: 700 });
const MARK = [ 1, 2, 3, 4 ];

/*
================
recorder

Frame primitives that note each call; a window named in moved answers the
place a player dragged it to.
================
*/
function recorder( moved = {} ) {
	const calls = [];
	const note = ( name, answer = /** @type {any} */ (undefined) ) => ( _frame, ...rest ) => {
		calls.push( [ name, ...rest ] );
		return answer;
	};
	const draw = /** @type {any} */ ({
		beginWindow: note( "begin", MARK ),
		windowOrigin( _frame, spec ) {
			calls.push( [ "origin", spec ] );
			return moved[spec.name] ?? spec.initial;
		},
		windowBox: note( "box" ),
		closeButton: note( "close" ),
		paintWindowOps: note( "ops" ),
		endWindow: note( "end" )
	});
	return { calls, draw };
}

test("a titled window opens centred in the HUD's chrome", () => {
	const { calls, draw } = recorder(), ops = [];
	drawOpsWindow( FRAME, draw, {
		name: "Board",
		title: "The board",
		size: [ 400, 300 ],
		closeId: "board-close",
		view: () => ops
	} );
	assert.deepEqual( calls, [
		[ "begin" ],
		[ "origin", { name: "Board", initial: [ 300, 200, 400, 300 ] } ],
		[ "box", { title: "The board", x: 300, y: 200, width: 400, height: 300 } ],
		[ "ops", ops ],
		[ "close", 674, 210, "board-close" ],
		[ "end", MARK ]
	] );
});

test("a window with its own frame follows the player's drag and draws no chrome", () => {
	const { calls, draw } = recorder( { Board: [ 40, 50, 400, 300 ] } ), seen = [];
	drawOpsWindow( FRAME, draw, {
		name: "Board",
		size: [ 400, 300 ],
		closeId: "board-close",
		view( origin ) {
			seen.push( origin );
			return [];
		}
	} );
	assert.deepEqual( seen, [ [ 40, 50 ] ] );
	assert.ok( !calls.some( call => call[0] === "box" ) );
	assert.deepEqual( calls.find( call => call[0] === "close" ), [ "close", 414, 60, "board-close" ] );
});

test("a window with a place of its own opens there", () => {
	const { calls, draw } = recorder();
	drawOpsWindow( FRAME, draw, {
		name: "Board",
		place: [ 20, 30 ],
		size: [ 400, 300 ],
		closeId: "board-close",
		view: () => []
	} );
	assert.deepEqual( calls[1], [ "origin", { name: "Board", initial: [ 20, 30, 400, 300 ] } ] );
});

test("a Collection Book without its layouts still opens and closes", () => {
	const { calls, draw } = recorder();
	drawCollectionBook( FRAME, draw, {
		layouts: null,
		state: /** @type {any} */ ({ story: 3 }),
		copy: key => key,
		measure: value => value.length
	} );
	assert.deepEqual( calls.map( call => call[0] ), [ "begin", "origin", "box", "close", "end" ] );
	assert.equal( calls[3][3], "close-window:Collection Book" );
});
