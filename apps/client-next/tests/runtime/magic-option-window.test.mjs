/*
===========================================================================

magic-option-window.test.mjs - the smith's drawn window for avatar options

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { fontAtlas, uiFixture } from "../helpers/ui-fixture.mjs";

const STEPS = 20, STEP_MS = 100;
const HAT_SLOT = 14;
const ROW = "magic-option-row:";
// The count line starts at most this far above the item slot beside it.
const LINE_REACH = 10;
// More options than the five rows, all in the hat's part (1).
const OPTIONS = [ "STR", "INT", "HP", "MP", "ER", "HR", "LUCK" ].map( name => ({
	codename: "MATTR_AVATAR_" + name,
	value: 1
}) );
const HAT = {
	slot: HAT_SLOT,
	refObjId: 9001,
	typeFlags: 3 << 2 | 1 << 5 | 13 << 7 | 1 << 11,
	quantity: 1,
	plus: 0,
	durability: 0,
	variance: "0",
	magic: [],
	magicReferences: [],
	tooltip: { fields: { maxMagicOptions51c: 2 } }
};

/*
================
open

The window with its lock granted; item is the slot dropped on it, or null.
================
*/
/**
 * @param {import("node:test").TestContext} t
 * @param {number | null} item
 */
function open( t, item ) {
	const f = uiFixture();
	t.after( () => f.dispose() );
	/** @type {any} */
	let last = null;
	let now = 0;
	const step = () => {
		for ( let i = 0; i < STEPS; i++ ) last = f.ui.step( f.state, now += STEP_MS ) ?? last;
	};
	step();
	const magicOption = {
		visible: true,
		phase: "idle",
		npc: 17,
		item,
		error: null,
		parts: [ { part: 1, options: OPTIONS } ]
	};
	f.state.gameplay = { ...f.state.gameplay, inventory: [ HAT ], magicOption };
	step();
	const controls = () => /** @type {any[]} */ (last.controls);
	return {
		f,
		step,
		/** @param {any} event */
		event( event ) {
			f.ui.event( event );
			step();
		},
		rows: () => controls().filter( control => control.id.startsWith( ROW ) ),
		/** @param {string} id */
		rect: id => defined( controls().find( control => control.id === id ), id ).rect,
		/** @param {string} id */
		disabled: id => !!defined( controls().find( control => control.id === id ), id ).disabled
	};
}

/** @param {number} from */
const shown = from => OPTIONS.slice( from, from + 5 ).map( option => ROW + option.codename );

test("an empty window lists nothing and cannot be confirmed", t => {
	const w = open( t, null );
	assert.deepEqual( w.rows(), [] );
	assert.equal( w.disabled( "magic-option-confirm" ), true );
	assert.equal( w.disabled( "magic-option-cancel" ), false );
});

test("Confirm waits for a chosen row and closes while a request is pending", t => {
	const w = open( t, HAT_SLOT );
	assert.equal( w.disabled( "magic-option-confirm" ), true );
	w.event( { kind: "activate", id: ROW + "MATTR_AVATAR_INT" } );
	assert.deepEqual( w.rows().filter( row => row.selected ).map( row => row.id ), [ ROW + "MATTR_AVATAR_INT" ] );
	assert.equal( w.disabled( "magic-option-confirm" ), false );
	w.f.state.gameplay.inventoryPending = true;
	w.step();
	assert.equal( w.disabled( "magic-option-confirm" ), true );
	assert.ok( w.rows().every( row => row.disabled ) );
});

test("the wheel scrolls the list to its last option and stops", t => {
	const w = open( t, HAT_SLOT );
	assert.deepEqual( w.rows().map( row => row.id ), shown( 0 ) );
	const [x, y] = w.rect( "magic-option-list" );
	for ( let i = 0; i < OPTIONS.length; i++ ) w.event( { kind: "scroll", x: x + 4, y: y + 4, delta: 100 } );
	assert.deepEqual( w.rows().map( row => row.id ), shown( OPTIONS.length - 5 ) );
});

test("the count line shows its number inside the window", t => {
	const w = open( t, HAT_SLOT );
	const [x, y, width] = w.rect( "magic-option-slot" );
	const line = defined( w.f.scenes.at( -1 ) ).quads.filter( quad =>
		quad.texture === fontAtlas.image && quad.rect[0] > x + width && quad.rect[1] > y - LINE_REACH &&
		quad.rect[1] < y + width
	);
	assert.ok( line.length > 0 );
	for ( const { rect, clip } of line ) {
		assert.ok( rect[0] + rect[2] <= clip[0] + clip[2], "a glyph is cut off" );
		assert.ok( rect[0] + rect[2] < w.rect( "magic-option-close" )[0], "a glyph leaves the window" );
	}
});
