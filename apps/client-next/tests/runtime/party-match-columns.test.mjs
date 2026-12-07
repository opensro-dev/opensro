/*
===========================================================================

party-match-columns.test.mjs - the Party Matching list's centered columns

Race and purpose draw centered across their header column (port-only,
owner 2026-12-04), so "Chinese" no longer runs into the leader's name;
every other column keeps its authored cell and alignment.

===========================================================================
*/

import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { partyMatchColumnCell, PARTY_MATCH_CENTER_ALIGN } = await import(
	"../../src/engine/foundation/ui/party-match-columns.ts"
);

/** @typedef {import("../../src/engine/contracts/ui").UiRect} UiRect */

// ifpartymatch.txt header buttons (window coordinates) and the window's left edge.
const WINDOW_X = 200;
const header = rect => ({ rect });
const PAGE = {
	GDR_PARTYMATCH_SLOTLIST_RACE_BTN: header( [ 117, 122, 0, 0 ] ),
	GDR_PARTYMATCH_SLOTLIST_NAME_BTN: header( [ 165, 122, 0, 0 ] ),
	GDR_PARTYMATCH_SLOTLIST_OBJECT_BTN: header( [ 587, 122, 0, 0 ] ),
	GDR_PARTYMATCH_SLOTLIST_NUM_BTN: header( [ 635, 122, 0, 0 ] )
};
// The authored race cell of the first slot: x 101 in a slot at window x 28.
/** @type {UiRect} */
const RACE_CELL = [ WINDOW_X + 28 + 101, 151, 31, 11 ];

test("the race spans its header column, centered, on the slot's row", () => {
	const cell = partyMatchColumnCell( "RACE", RACE_CELL, 0, PAGE, WINDOW_X );
	assert.deepEqual( cell.rect, [ WINDOW_X + 117, 151, 48, 11 ] );
	assert.equal( cell.hAlign, PARTY_MATCH_CENTER_ALIGN );
});

test("the purpose spans its header column too", () => {
	const cell = partyMatchColumnCell( "OBJECT", /** @type {UiRect} */ ([ 794, 151, 37, 11 ]), 0, PAGE, WINDOW_X );
	assert.deepEqual( cell.rect, [ WINDOW_X + 587, 151, 48, 11 ] );
});

test("other columns, and a window without the headers, keep the authored cell", () => {
	/** @type {UiRect} */
	const name = [ 378, 151, 78, 11 ];
	assert.deepEqual( partyMatchColumnCell( "NAME", name, 0, PAGE, WINDOW_X ), { rect: name, hAlign: 0 } );
	assert.deepEqual( partyMatchColumnCell( "RACE", RACE_CELL, 0, {}, WINDOW_X ), { rect: RACE_CELL, hAlign: 0 } );
});
