/*
===========================================================================

text-message-box.test.mjs - tests for text-message-box.ts

The simple message box wraps its body at 600 px (52DB20) and grows to the
wrapped lines (52BCF0), never past the wrap width plus its margins. An
SML2 body is split at its breaks and never shows its tags (#3002). Each
line is centred in the box and in its row (52A0F0, 5248A0).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { painted } from "../helpers/noted-paint.mjs";

const { markupBody, markupLines, messageBoxLines, textMessageBoxLayout } = await import(
	sourceFileUrl( "src/engine/foundation/ui/text-message-box.ts" ).href
);
const { simpleMessageBox } = await import( "../../src/engine/runtime/ui/frame/frame.ts" );

const GLYPH = 10;
const measure = value => value.length * GLYPH;

test("a body line wider than 600 px wraps, and the box grows only to the wrap width", () => {
	const words = Array.from( { length: 30 }, ( _, i ) => `word${String( i ).padStart( 2, "0" )}` ).join( " " );
	const lines = messageBoxLines( [ words ], measure );
	assert.ok( lines.length > 1, "the line was not wrapped" );
	assert.ok( lines.every( line => measure( line ) <= 600 ), "a wrapped line exceeds 600 px" );
	assert.equal( lines.join( " " ), words, "wrapping lost or reordered text" );
	const layout = textMessageBoxLayout( 1920, 1080, lines.map( measure ) );
	assert.ok( layout.frame[2] <= 600 + 60, `the box grew to ${layout.frame[2]}` );
	assert.equal( layout.lines.length, lines.length );
});

test("short lines keep the native 360x151 box", () => {
	const lines = messageBoxLines( [ "Leave the party?" ], measure );
	assert.deepEqual( lines, [ "Leave the party?" ] );
	const layout = textMessageBoxLayout( 1920, 1080, lines.map( measure ) );
	assert.deepEqual( [ layout.frame[2], layout.frame[3] ], [ 360, 151 ] );
});

// UIIT_MSG_MSGBOX_ASK_REBIRTH_MUTATION as the shipped English text holds it.
const REBIRTH_MUTATION = "<sml2><left>Someone is trying to resurrect you in a beast form.<br><br>" +
	"This form has a side effect of weak<br>basic attacks and great defense increase<br>" +
	"and great reduction of HP and MP.<br><br>Resurrect and restart adventure?</left></sml2>";

test("an SML2 body is split at its breaks, an empty line for each doubled break, with no tags", () => {
	assert.deepEqual( markupLines( REBIRTH_MUTATION ), [
		"Someone is trying to resurrect you in a beast form.",
		"",
		"This form has a side effect of weak",
		"basic attacks and great defense increase",
		"and great reduction of HP and MP.",
		"",
		"Resurrect and restart adventure?"
	] );
	const lines = messageBoxLines( markupLines( REBIRTH_MUTATION ), measure );
	assert.ok( lines.every( line => !line.includes( "<" ) ), "a tag reached a drawn line" );
	const layout = textMessageBoxLayout( 1920, 1080, lines.map( measure ) );
	assert.equal( layout.lines.length, 7 );
	assert.ok( layout.frame[2] <= 600 + 60, `the box grew to ${layout.frame[2]}` );
});

test("a body line keeps the colour its first words ask for, and leaves it to the box otherwise", () => {
	const body = markupBody( '<sml2>Change it.<br><font color="255,255,0,255">[50]gold will be spent.</sml2>' );
	assert.deepEqual( body, [
		{ value: "Change it.", color: null },
		{ value: "[50]gold will be spent.", color: [ 1, 0, 1, 1 ] }
	] );
	assert.deepEqual( markupBody( "plain" ), [ { value: "plain", color: null } ] );
});

test("spaces before a colour do not give the line theirs", () => {
	const body =
		'<sml2><font color="255,250,250,180">Plain.<br> <font color="255,255,0,0">Warning!</font></font></sml2>';
	const plain = markupBody( '<sml2><font color="255,250,250,180">Plain.</font></sml2>' )[0].color;
	const red = markupBody( '<sml2><font color="255,255,0,0">Warning!</font></sml2>' )[0].color;
	assert.notDeepEqual( red, plain );
	assert.deepEqual( markupBody( body ).map( line => line.color ), [ plain, red ] );
});

test("plain text is one line, and unreadable markup falls back to the raw text", () => {
	assert.deepEqual( markupLines( "Leave the party?" ), [ "Leave the party?" ] );
	const broken = "<sml2><left>unbalanced</right></sml2>";
	assert.deepEqual( markupLines( broken ), [ broken ] );
});

test("a message box centres each line across the box and in its own row", () => {
	const lines = [ "Short", "A longer line" ];
	const { frame } = painted( at => {
		at.chrome = {};
		at.text.quads = ( value, rect, _clip, _color, style ) => [ { value, rect, style } ];
		simpleMessageBox( at, { title: "Confirm", lines, yes: "yes", no: "no" } );
	} );
	const [x, y, width] = textMessageBoxLayout( frame.w, frame.h, [ 0, 0 ] ).frame;
	assert.deepEqual(
		frame.quads.filter( quad => lines.includes( quad.value ) ),
		lines.map( ( value, row ) => ({
			value,
			rect: [ x + 30, y + 65 + row * 23, width - 60, 23 ],
			style: { hAlign: 1, vAlign: 1 }
		}) )
	);
});

/*
================
buttons

The box's buttons as [id, words, x from the middle, width], and its drag title.
================
*/
function buttons( more ) {
	const box = { title: "Confirm", lines: [ "Body" ], yes: "yes", no: "no", ...more };
	const { frame } = painted( at => {
		at.chrome = {};
		at.windowPlacement = { frame: ( _id, [, , w, h] ) => [ 20, 30, w, h ] };
		simpleMessageBox( at, box );
	} );
	const [left] = frame.quads.find( quad => quad.value === "Body" ).rect, middle = left - 30 + 180;
	const shown = frame.controls.filter( control => control.kind === "button" );
	return {
		left: left - 30,
		title: frame.controls.find( control => control.draggable ),
		off: shown.filter( control => control.disabled ).map( control => control.id ),
		shown: shown.map( ( { id, label, rect } ) => [ id, label, rect[0] - middle, rect[2] ] )
	};
}

test("a message box has the pair, or the one button its type names", () => {
	assert.deepEqual( buttons( {} ).shown, [ [ "yes", "UIIT_CTL_YES", -81, 76 ], [ "no", "UIIT_CTL_NO", 5, 76 ] ] );
	assert.deepEqual( buttons( { single: "confirm" } ).shown, [ [ "yes", "UIIT_CTL_CONFIRM", -38, 76 ] ] );
	assert.deepEqual( buttons( { single: "cancel" } ).shown, [ [ "no", "UIIT_CTL_CANCEL", -38, 76 ] ] );
	assert.deepEqual( buttons( { yesDisabled: true } ).off, [ "yes" ] );
	assert.deepEqual( buttons( {} ).off, [] );
});

test("a box's own words stand on wider buttons, a single one on the usual", () => {
	const words = [ "Move it here", "Keep it there" ];
	assert.deepEqual( buttons( { words } ).shown, [ [ "yes", words[0], -108, 104 ], [ "no", words[1], 4, 104 ] ] );
	assert.deepEqual( buttons( { words, single: "confirm" } ).shown, [ [ "yes", words[0], -38, 76 ] ] );
});

test("only a box with a drag title moves", () => {
	assert.equal( buttons( {} ).title, undefined );
	const { left, title } = buttons( { dragId: "x-drag" } );
	assert.equal( left, 20 );
	assert.deepEqual( [ title.id, title.label, title.rect ], [ "x-drag", "Confirm", [ 30, 30, 339, 34 ] ] );
});
