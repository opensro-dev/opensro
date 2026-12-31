/*
===========================================================================

skin-change-window.test.mjs - the skin change scroll's drawn window

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { OPENERS } from "../helpers/ui-panel-scenarios.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const STEPS = 30, STEP_MS = 100;
const DOLL = 77;

/*
================
open

The window opened by using the scroll, with the mannequin built.
================
*/
/** @param {import("node:test").TestContext} t */
function open( t ) {
	const f = uiFixture();
	t.after( () => f.dispose() );
	/** @type {any} */
	let last = null;
	let now = 0;
	const step = () => {
		for ( let i = 0; i < STEPS; i++ ) last = f.ui.step( f.state, now += STEP_MS ) ?? last;
	};
	step();
	defined( OPENERS["Skin change"] )( f, step );
	f.ui.mallPreviewState( { gid: DOLL, wearable: [] } );
	step();
	return {
		f,
		/** @param {string} id */
		click( id ) {
			f.ui.event( { kind: "activate", id } );
			step();
		},
		/** @param {string} id */
		disabled: id => !!defined( last.controls.find( control => control.id === id ), id ).disabled,
		step
	};
}

test("the worn body opens the window and only a change can be confirmed", t => {
	const w = open( t );
	assert.deepEqual( [ w.disabled( "skin:male" ), w.disabled( "skin:female" ) ], [ true, false ] );
	assert.equal( w.disabled( "skin-confirm" ), true );
	w.click( "skin:height:next" );
	assert.equal( w.disabled( "skin-confirm" ), false );
	w.f.state.gameplay.inventoryPending = true;
	w.step();
	assert.equal( w.disabled( "skin-confirm" ), true, "an item use is waiting" );
	assert.equal( w.disabled( "skin-cancel" ), false );
});

test("a slider stops at both ends of its range", t => {
	const w = open( t );
	for ( let i = 0; i < 4; i++ ) w.click( "skin:volume:next" );
	assert.deepEqual( [ w.disabled( "skin:volume:prev" ), w.disabled( "skin:volume:next" ) ], [ false, true ] );
	for ( let i = 0; i < 4; i++ ) w.click( "skin:volume:prev" );
	assert.deepEqual( [ w.disabled( "skin:volume:prev" ), w.disabled( "skin:volume:next" ) ], [ true, false ] );
});

test("the mannequin turns with the rotate buttons", t => {
	const w = open( t );
	const doll = () => defined( w.f.scenes.at( -1 )?.quads.find( quad => quad.texture === "__doll" ) ).doll;
	assert.deepEqual( doll(), { gid: DOLL, yaw: 0 } );
	w.click( "skin-rotate:right" );
	assert.ok( defined( doll() ).yaw > 0 );
	w.click( "skin-rotate:reset" );
	assert.deepEqual( doll(), { gid: DOLL, yaw: 0 } );
});
