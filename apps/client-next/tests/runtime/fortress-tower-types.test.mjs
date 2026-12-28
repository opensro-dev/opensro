/*
===========================================================================

fortress-tower-types.test.mjs - the guard tower's type box, drawn

CheckConfirmWnd is authored for two rows and the fortress map asks for four:
the box, its background and its answers all move by the two extra rows.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { layout, node, painted } from "../helpers/noted-paint.mjs";
const { drawTowerTypes } = await import( "../../src/engine/runtime/ui/hud/fortress-map-window.ts" );

const ROOT = /** @type {any} */ (node( 0, { rect: [ 0, 0, 200, 140 ] } ));
const ROW = 30, EXTRA = 2 * ROW;
// The box's corner on the 1600 x 900 screen.
const X = 700, Y = 350;
const BOX = node( 720, { rect: [ 20, 40, 9, 9 ], texture: "check_off.ddj" } );
const LABEL = node( 711, { rect: [ 40, 42, 100, 12 ] } );
const PARTS = [ 701, 702, 703 ].map( id => node( id, { rect: [ 5, id - 700, 190, 80 ] } ) );
const ANSWERS = [ node( 704, { rect: [ 20, 100, 50, 20 ] } ), node( 705, { rect: [ 110, 100, 50, 20 ] } ) ];
const KINDS = [ "LIGTHNING", "BLAZE", "FREEZING", "DARK" ].map( k => "UIIT_STT_FORT_BATTLEAIDE_UPGRADE_" + k );

const drawn = ( page, choice = -1 ) =>
	painted( ( frame, paint ) => drawTowerTypes( frame, paint, { root: ROOT, page, choice } ) );
const PAGE = layout( BOX, LABEL, ...PARTS, ...ANSWERS );

test("the box grows by a row for each type past the second", () => {
	const { calls } = drawn( PAGE );
	const [window] = calls.nativeFrame;
	assert.deepEqual( window.node.rect, [ 0, 0, 200, 140 + EXTRA ] );
	assert.deepEqual( [ window.px, window.py, window.closeId ], [ X, Y, "fortress-map-type-close" ] );
	assert.deepEqual(
		calls.authoredChrome.map( c => c.node.rect ),
		PARTS.map( p => [ 5, p.id - 700, 190, 80 + EXTRA ] )
	);
	assert.deepEqual( calls.authoredLabeledButton.map( b => [ b.id, b.caption, b.node.rect ] ), [
		[ "fortress-map-type-ok", "T704", [ 20, 100 + EXTRA, 76, 24 ] ],
		[ "fortress-map-type-cancel", "T705", [ 110, 100 + EXTRA, 76, 24 ] ]
	] );
});

test("each type has a row whose check box and caption one click covers", () => {
	const { calls, frame } = drawn( PAGE );
	assert.deepEqual(
		calls.authoredText.map( t => [ t.value, t.node.rect ] ),
		KINDS.map( ( key, i ) => [
			key,
			[ 40, 42 + i * ROW, 100, 12 ]
		] )
	);
	assert.deepEqual(
		calls.authoredImage.map( c => c.node.rect ),
		KINDS.map( ( _, i ) => [ 20, 40 + i * ROW, 16, 16 ] )
	);
	assert.deepEqual(
		frame.controls.map( c => [ c.id, c.label, c.rect ] ),
		KINDS.map( ( key, i ) => [
			"fortress-map-type:" + i,
			key,
			[ X + 20, Y + 40 + i * ROW, 140, 16 ]
		] )
	);
});

test("only the chosen type is ticked", () => {
	const ticks = choice => drawn( PAGE, choice ).calls.authoredImage.map( c => c.path === "check_on.ddj" );
	assert.deepEqual( ticks( -1 ), [ false, false, false, false ] );
	assert.deepEqual( ticks( 2 ), [ false, false, true, false ] );
});

test("a page without its first row still offers the way out", () => {
	const { calls, frame } = drawn( layout( LABEL, ANSWERS[1] ) );
	assert.deepEqual( frame.controls, [] );
	assert.deepEqual( calls.authoredLabeledButton.map( b => b.id ), [ "fortress-map-type-cancel" ] );
});
