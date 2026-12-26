/*
===========================================================================

academy-honor-window.test.mjs - the Academy's drawn Honor Ranking window

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const { academyBootstrap } = await import( "../../src/engine/foundation/gameplay/academy.ts" );

const STEPS = 20, STEP_MS = 100;
const PREV = "academy-honor-prev", NEXT = "academy-honor-next";
const BADGE = "/com_honor_level_";

/*
================
open

The window on a new ranking of count rows, every one with a class badge.
================
*/
/**
 * @param {import("node:test").TestContext} t
 * @param {number} count
 */
function open( t, count ) {
	const f = uiFixture();
	t.after( () => f.dispose() );
	/** @type {any} */
	let last = null;
	let now = 0;
	const step = () => {
		for ( let i = 0; i < STEPS; i++ ) last = f.ui.step( f.state, now += STEP_MS ) ?? last;
	};
	step();
	const rows = Array.from( { length: count }, ( _, i ) => ({
		ranking: i + 1,
		rank: 1,
		name: "Mentor",
		level: 60,
		maxLevel: 80,
		graduates: 3,
		guild: ""
	}) );
	const academy = { ...academyBootstrap( { academyMember: false } ), honorRanks: { rows, sequence: 1 } };
	f.state.gameplay = { ...f.state.gameplay, academy };
	step();
	const control = ( /** @type {string} */ id ) =>
		/** @type {any[]} */ (last.controls).find( entry => entry.id === id );
	return {
		/** @param {string} id */
		click( id ) {
			f.ui.event( { kind: "activate", id } );
			step();
		},
		isOpen: () => control( "academy-honor-close" ) !== undefined,
		// Whether the page can turn back and on.
		turns: () => [ PREV, NEXT ].map( id => !defined( control( id ), id ).disabled ),
		badges: () => defined( f.scenes.at( -1 ) ).quads.filter( quad => quad.texture.includes( BADGE ) ).length
	};
}

test("ten rows fill a page and the last page holds the rest", t => {
	const w = open( t, 23 );
	assert.deepEqual( [ w.badges(), w.turns() ], [ 10, [ false, true ] ] );
	w.click( NEXT );
	assert.deepEqual( [ w.badges(), w.turns() ], [ 10, [ true, true ] ] );
	w.click( NEXT );
	assert.deepEqual( [ w.badges(), w.turns() ], [ 3, [ true, false ] ] );
});

test("an empty ranking still opens, on one page, and Confirm closes it", t => {
	const w = open( t, 0 );
	assert.deepEqual( [ w.badges(), w.turns() ], [ 0, [ false, false ] ] );
	w.click( "academy-honor-confirm" );
	assert.equal( w.isOpen(), false );
});
