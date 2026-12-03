/*
===========================================================================

v1696-auto-potion-window.test.mjs - the Auto Potion window under the later skin

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";

const STEPS = 80;

/*
================
open

Set the option and settle the world before opening the window.
================
*/
function open( t, on, setup = /** @type {(f: any) => void} */ (() => {}) ) {
	const sent = [], f = uiFixture( message => sent.push( message ) );
	t.after( () => f.dispose() );
	f.state.width = 1024;
	f.state.height = 768;
	setup( f );
	let now = 1000, last = null;
	const step = ( /** @type {(out: any) => boolean} */ until = () => true ) => {
		for ( let i = 0; i < STEPS; i++ ) {
			last = f.ui.step( f.state, now += 100 ) ?? last;
			if ( last && until( last ) ) break;
		}
		return defined( last );
	};
	f.ui.event(
		/** @type {any} */ ({
			kind: "experimental-preferences",
			value: { v1696Interface: on, attendanceCalendar: true }
		})
	);
	step();
	f.ui.event( { kind: "activate", id: "mall-notice-close" } );
	step();
	return { f, step, sent };
}

/*
================
control
================
*/
function control( out, id ) {
	return defined( out.controls.find( c => c.id === id ), id );
}

test("off: the original potion dialog draws without requesting the later layout", t => {
	const { f, step } = open( t, false );
	f.ui.event( { kind: "activate", id: "open-window:Auto Potion" } );
	const out = step( o => o.controls.some( c => c.id === "potion-save" ) );
	control( out, "potion-enable:hp" );
	assert.ok( !f.requested.some( p => p.includes( "res-ui-v1696/nifautopotion_new.json" ) ) );
});

test("on: the later dialog uses the existing controls and combo list", t => {
	const { f, step } = open( t, true );
	f.ui.event( { kind: "activate", id: "open-window:Auto Potion" } );
	let out = step( o => o.controls.some( c => c.id === "window-drag:v1696-auto-potion" ) );
	assert.equal( control( out, "window-drag:v1696-auto-potion" ).rect[2], 394 );
	for ( const id of [ "potion-enable:hp", "potion-combo:hp:page", "potion-time-up", "potion-save" ] ) {
		control( out, id );
	}
	assert.equal( control( out, "potion-percent:hp" ).kind, "range" );
	f.ui.event( { kind: "activate", id: "potion-combo:hp:page" } );
	out = step( o => o.controls.some( c => c.id.startsWith( "potion-choice:hp:page:" ) ) );
	control( out, "potion-choice:hp:page:0" );
});
