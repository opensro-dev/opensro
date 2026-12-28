/*
===========================================================================

connection-boxes.test.mjs - the lost connection's box and the load failure's

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { LETTER_WIDTH, painted, PLACED } from "../helpers/noted-paint.mjs";
const { DISCONNECT_TITLE_ID, drawDisconnectBox, drawLoadFailure } = await import(
	"../../src/engine/runtime/ui/hud/connection-boxes.ts"
);

const { disconnectLines } = await import( "../../src/engine/foundation/ui/disconnect-dialog.ts" );

const LOST = { message: undefined, incident: undefined, word: () => "" };
const WORLD = { cause: /** @type {const} */ ("world"), retrying: false, detail: "region-1.bin" };

/*
================
lost

The disconnect box for these words: its texts, their places inside the box
and the painters' calls.
================
*/
function lost( more = {} ) {
	const { frame, calls } = painted( ( at, draw ) => drawDisconnectBox( at, draw, { ...LOST, ...more } ) );
	const placed = frame.quads.map( (
		{ value, rect: [x, y, w, h] }
	) => [ value, x - PLACED[0], y - PLACED[1], w, h ] );
	return { calls, placed };
}

test("the box stands in the middle, then where its title was dragged", () => {
	const { calls } = lost();
	assert.deepEqual( calls.windowOrigin, [ {
		id: DISCONNECT_TITLE_ID,
		name: "Confirmation window",
		initial: [ 646, 376, 308, 148 ]
	} ] );
	const [box, caption] = calls.messageChrome[0];
	assert.deepEqual( box.frame, [ PLACED[0], PLACED[1], 308, 148 ] );
	assert.equal( caption, "Confirmation window" );
	assert.deepEqual( calls.button, [ {
		id: "disconnect-confirm",
		value: "Confirm",
		x: PLACED[0] + 112,
		y: PLACED[1] + 99,
		width: 76,
		clientTop: 6
	} ] );
});

test("one line stands at the original's place, more stand around it", () => {
	assert.deepEqual( lost().placed, [ [ "Disconnected from the server.", 0, 52, 300, 14 ] ] );
	assert.deepEqual( lost( { incident: "AB-1" } ).placed, [
		[ "Disconnected from the server.", 0, 45, 300, 14 ],
		[ "Ref: AB-1", 0, 59, 300, 14 ]
	] );
});

test("a long reason starts under the title and makes the box taller", () => {
	const four = lost( { message: "a\nb\nc", incident: "R" } ),
		six = lost( { message: "a\nb\nc\nd\ne", incident: "R" } );
	for ( const shown of [ four, six ] ) assert.equal( shown.placed[0][2], 38 );
	assert.equal( four.calls.messageChrome[0][0].frame[3], 148 );
	assert.equal( six.calls.messageChrome[0][0].frame[3], 148 + 2 * 14 );
	assert.equal( six.calls.button[0].y - PLACED[1], 99 + 2 * 14 );
	const last = six.placed.at( -1 );
	assert.ok( last[2] + last[4] <= 99 + 2 * 14, "the button stays under the text" );
});

test("the reason wraps clear of the frame", () => {
	const wide = value => value.length;
	assert.equal( disconnectLines( "x".repeat( 284 ), wide ).length, 1 );
	assert.equal( disconnectLines( "x".repeat( 285 ), wide ).length, 2 );
});

test("the catalogue's words come before the built-in ones, the server's reason before both", () => {
	const word = key => "<" + key + ">", { calls, placed } = lost( { word } );
	assert.equal( calls.messageChrome[0][1], "<UIIT_STT_CONFIRM_BOX>" );
	assert.equal( calls.button[0].value, "<UIIT_CTL_CONFIRM>" );
	assert.equal( placed[0][0], "<UIIT_MSG_MSGBOX_NETOFF>" );
	assert.equal( lost( { word, message: "Banned" } ).placed[0][0], "Banned" );
});

/*
================
failed
================
*/
function failed( more = {}, width = 1600 ) {
	return painted( ( at, draw ) => {
		at.w = width;
		drawLoadFailure( at, draw, { ...WORLD, ...more } );
	} );
}

test("each cause has its line, and only the world offers another try", () => {
	const said = more => {
		const { frame, calls } = failed( more );
		return [ calls.messageChrome[0][1], frame.quads[0].value, calls.button?.map( b => b.id ) ];
	};
	const retry = [ "world-load-retry" ], unable = "Unable to finish loading";
	assert.deepEqual( said( {} ), [ unable, "World resources could not be loaded.", retry ] );
	assert.deepEqual( said( { retrying: true } ), [
		"Connection interrupted",
		"Connection lost. Retrying automatically...",
		retry
	] );
	assert.deepEqual( said( { cause: "client" } ), [
		unable,
		"Unable to load resources. Reload to try again.",
		undefined
	] );
	assert.deepEqual( said( { cause: "interface" } ), [
		unable,
		"Interface resources unavailable. Retrying...",
		undefined
	] );
});

test("the failure's lines and button stand in their places", () => {
	const { frame, calls } = failed( { detail: "one\ntwo" } );
	assert.deepEqual( calls.messageChrome[0][0].frame, [ 500, 375, 600, 150 ] );
	assert.deepEqual( frame.quads.map( q => q.rect ), [
		[ 516, 423, 568, 14 ],
		[ 524, 449, 552, 14 ],
		[ 524, 463, 552, 14 ]
	] );
	assert.deepEqual( calls.button[0], {
		id: "world-load-retry",
		value: "Retry",
		x: 762,
		y: 487,
		width: 76,
		clientTop: 6
	} );
});

test("the heading is centred, the detail starts at the left", () => {
	const { frame } = painted( ( at, draw ) => {
		at.text.quads = ( _value, _rect, _clip, _color, style ) => [ style.hAlign ?? 0 ];
		drawLoadFailure( at, draw, WORLD );
	} );
	assert.deepEqual( frame.quads, [ 1, 0 ] );
});

test("a narrow screen wraps the heading inside the box and moves the rest down", () => {
	const { frame, calls } = failed( {}, 195 ), [x, , width, height] = calls.messageChrome[0][0].frame;
	const [first, second, detail] = frame.quads;
	assert.equal( first.value + " " + second.value, "World resources could not be loaded." );
	assert.deepEqual( [ width, height ], [ 175, 122 + 2 * 14 ] );
	assert.equal( second.rect[1], first.rect[1] + 14 );
	assert.equal( detail.rect[1], first.rect[1] + 26 + 14 );
	for ( const { value, rect } of [ first, second ] ) assert.ok( value.length * LETTER_WIDTH <= rect[2] );
	assert.deepEqual( [ first.rect[0], first.rect[2] ], [ x + 16, width - 32 ] );
});
