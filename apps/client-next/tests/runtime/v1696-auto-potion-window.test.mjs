/*
===========================================================================

v1696-auto-potion-window.test.mjs - the Auto Potion window under the later skin

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { uiFixture, readServedBytes } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";

const STEPS = 80;
// The later English table and the help text the v1.696 import adds to it
// (import_v1696_resinfo.py EXTRA_TEXT_KEYS).
const V1696_TEXT_PATH = "/assets/data/v1696-text/textuisystem.json";
const HELP_TEXT = {
	UIIT_STT_MACROPOTION_CONTENTS:
		'<sml2><font color="255,239,218,164">Auto recovery settings</font><br>Set the % of the HP/MP gage to the ' +
		"preferred value, then auto potion recovery will be in use. In order not to use it, remove the check from " +
		"the check box.</sml2>"
};

/*
================
open

Set the option and settle the world before opening the window; published
serves files in place of the generated tree's.
================
*/
function open( t, on, setup = /** @type {(f: any) => void} */ (() => {}), published = {} ) {
	const none = () => {}, sent = [];
	const f = uiFixture( message => sent.push( message ), () => false, none, none, none, none, none, {}, published );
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

test("on: the help box shows the window's guide", t => {
	const table = JSON.parse( new TextDecoder().decode( readServedBytes( V1696_TEXT_PATH ) ) );
	const published = {
		[V1696_TEXT_PATH]: new TextEncoder().encode( JSON.stringify( { ...table, ...HELP_TEXT } ) )
	};
	const { f, step } = open( t, true, undefined, published );
	f.ui.event( { kind: "activate", id: "open-window:Auto Potion" } );
	step( o => o.controls.some( c => c.id === "window-drag:v1696-auto-potion" ) );
	step();
	// The CIFPMLEx box 16/7: the SML2 header, then the wrapped how-to line.
	assert.ok( f.hasText( "Auto recovery settings" ), "help header" );
	assert.ok( f.hasText( "Set the % of the HP/MP" ), "help body" );
});
