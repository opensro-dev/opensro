/*
===========================================================================

insert-message-window.test.mjs - the one-line input box

What hud/insert-message-window.ts draws for each input mode, on a frame that
records the calls: where the prompt, the edit and the buttons go, and what
the caller's names end up on.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { drawInsertMessage } = await import( "../../src/engine/runtime/ui/hud/insert-message-window.ts" );
const { INSERT_MESSAGE_GEOMETRY } = await import( "../../src/engine/foundation/ui/insert-message-box.ts" );

const AUTHORED_COLOR = [ 1, 1, 1, 1 ];
const IDS = { PROMPT: 10, EDGE: 11, FIELD: 12, EDIT: 15, OK: 205, CANCEL: 206 };

/*
================
draw

One drawing of the box on a 1000 x 700 screen: the recorded calls.
================
*/
function draw( mode, { omit = "" } = {} ) {
	const authored = Object.fromEntries(
		Object.entries( IDS ).filter( ( [name] ) => name !== omit ).map( ( [name, id] ) => [
			name,
			{ id, name, rect: [ 0, 0, 5, 5 ], text: "KEY_" + name, color: AUTHORED_COLOR, hAlign: 0 }
		] )
	);
	/** @type {any} */
	const calls = { buttons: [] };
	const frame = { w: 1000, h: 700, hud: { stallTextPage: authored }, copy: key => "copy:" + key };
	const paint = {
		nativePage: ( _frame, spec ) => calls.page = spec,
		authoredText: ( _frame, spec ) => calls.prompt = spec,
		authoredLabeledButton: ( _frame, spec ) => calls.buttons.push( spec )
	};
	drawInsertMessage( /** @type {any} */ (frame), /** @type {any} */ (paint), {
		mode,
		prompt: "Who?",
		id: "field",
		value: "Rex",
		limit: 12,
		buttons: [ "yes", "no" ],
		chrome: ( box, caption ) => calls.chrome = [ box.frame, caption ],
		edit: spec => calls.edit = spec
	} );
	return calls;
}

test("every mode is centred at its own size, with its controls where the client moves them", () => {
	for ( const mode of /** @type {const} */ ([ 0, 1, 2, 4, 6, 7 ]) ) {
		const { size: [width, height], rects } = INSERT_MESSAGE_GEOMETRY[mode], calls = draw( mode );
		const at = [ (1000 - width) / 2, Math.trunc( (700 - height) / 2 ) ];
		assert.deepEqual( calls.chrome, [ [ ...at, width, height ], "copy:UIIT_STT_INPUT_BOX" ] );
		assert.deepEqual( [ calls.page.px, calls.page.py, calls.page.exclude ], [ ...at, [ 10, 15, 205, 206 ] ] );
		assert.deepEqual( calls.page.layout.FIELD.rect, rects[12] );
		assert.deepEqual( [ calls.prompt.ox, calls.prompt.oy, calls.prompt.node.rect ], [ ...at, rects[10] ] );
		assert.deepEqual( [ calls.edit.ox, calls.edit.oy, calls.edit.node.rect ], [ ...at, rects[15] ] );
		assert.deepEqual( calls.buttons.map( b => b.node.rect ), [ rects[205], rects[206] ] );
	}
});

test("the caller's text, limit and names reach the edit and the buttons", () => {
	const { prompt, edit, buttons } = draw( 4 );
	assert.equal( prompt.value, "Who?" );
	assert.deepEqual( [ edit.id, edit.value, edit.maxLength, edit.node.name ], [ "field", "Rex", 12, "Who?" ] );
	assert.deepEqual( buttons.map( b => [ b.id, b.caption ] ), [ [ "yes", "copy:KEY_OK" ], [
		"no",
		"copy:KEY_CANCEL"
	] ] );
});

test("only the friend, pet and block boxes colour and centre their prompt", () => {
	const look = mode => {
		const { node } = draw( mode ).prompt;
		return [ node.color.map( c => Math.round( c * 255 ) ), node.hAlign ];
	};
	for ( const mode of [ 4, 6, 7 ] ) assert.deepEqual( look( mode ), [ [ 0xef, 0xda, 0xa4, 0xff ], 1 ] );
	for ( const mode of [ 0, 1, 2 ] ) assert.deepEqual( look( mode ), [ [ 255, 255, 255, 255 ], 0 ] );
});

test("a layout without one of the controls draws nothing", () => {
	for ( const omit of [ "PROMPT", "EDIT", "OK", "CANCEL" ] ) assert.deepEqual( draw( 4, { omit } ), { buttons: [] } );
});
