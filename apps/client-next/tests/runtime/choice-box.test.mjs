/*
===========================================================================

choice-box.test.mjs - the box of wide buttons and the weapon switch's steps

The box stacks its choices under the question and the refusal under them. The
weapon switch scroll asks the race, then the kind, each with its own refusal.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { painted } from "../helpers/noted-paint.mjs";
const { drawChoiceBox } = await import( "../../src/engine/runtime/ui/hud/choice-box.ts" );
const { weaponSwitchBox } = await import( "../../src/engine/runtime/ui/hud/weapon-switch-box.ts" );

// Where the reverse return box puts its first button, and the way to the next.
const FIRST = [ 25, 76, 252, 24 ], PITCH = 31;
const refuse = { id: "no", caption: "Cancel" };
const rows = count => Array.from( { length: count }, ( _, i ) => ({ id: "row:" + i, caption: "Row " + i }) );

/*
================
shown

The box's buttons as [id, caption, x, y] from its corner, and the rest.
================
*/
function shown( box ) {
	const { result, calls, frame } = painted( ( frame, draw ) => drawChoiceBox( frame, draw, { refuse, ...box } ) );
	const [x, y, width, height] = result.frame;
	const buttons = calls.authoredLabeledButton.map( ( { node, id, caption } ) => {
		assert.deepEqual( node.rect.slice( 2 ), FIRST.slice( 2 ) );
		return [ id, caption, node.rect[0] - x, node.rect[1] - y ];
	} );
	return {
		buttons,
		title: calls.messageChrome[0][1],
		lines: frame.quads.map( quad => quad.value ),
		size: [ width, height ]
	};
}

test("the choices stand under the question, the refusal under them", () => {
	const { buttons, title, lines, size } = shown( { title: "Title", question: "Which?", rows: rows( 3 ) } );
	assert.deepEqual( [ title, lines ], [ "Title", [ "Which?" ] ] );
	assert.deepEqual(
		buttons,
		[ ...rows( 3 ), refuse ].map( ( { id, caption }, i ) => [
			id,
			caption,
			FIRST[0],
			FIRST[1] + i * PITCH
		] )
	);
	assert.equal(
		size[1] - Number( buttons[3][3] ),
		shown( { title: "", rows: rows( 1 ) } ).size[1] - FIRST[1] - PITCH
	);
});

test("a box without a question draws no line, and can keep room for a row", () => {
	const { buttons, lines } = shown( { title: "Title", rows: rows( 1 ), leastRows: 2 } );
	assert.deepEqual( lines, [] );
	assert.deepEqual( buttons.map( row => row[3] ), [ FIRST[1], FIRST[1] + 2 * PITCH ] );
	assert.equal( shown( { title: "", rows: [] } ).buttons[0][3], FIRST[1] + PITCH );
});

test("the weapon switch asks the race, then the kind", () => {
	const copy = key => key;
	const race = weaponSwitchBox( [ 0, 1 ], [], copy ), kind = weaponSwitchBox( [], [ 7, 99 ], copy );
	assert.deepEqual( race, {
		title: "UIIT_PORT_WEAPON_SWITCH",
		question: "UIIT_PORT_WEAPON_SWITCH_RACE",
		rows: [ { id: "weapon-switch-race:0", caption: "Chinese" }, {
			id: "weapon-switch-race:1",
			caption: "European"
		} ],
		refuse: { id: "weapon-switch-cancel", caption: "UIIT_CTL_CANCEL" }
	} );
	assert.deepEqual( [ kind?.title, kind?.question, kind?.refuse ], [
		"UIIT_PORT_WEAPON_SWITCH",
		"UIIT_PORT_WEAPON_SWITCH_KIND",
		{ id: "weapon-switch-cancel", caption: "UIIT_PORT_WEAPON_SWITCH_BACK" }
	] );
	assert.deepEqual( kind?.rows[0], { id: "weapon-switch:7", caption: "UIO_NEWCHAR_STT_EU_ONEHANDSWORD" } );
	assert.deepEqual(
		kind?.rows[1],
		{ id: "weapon-switch:99", caption: "99" },
		"a kind without a name shows its number"
	);
	assert.equal( weaponSwitchBox( [], [], copy ), null );
});
