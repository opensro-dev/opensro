/*
===========================================================================

v1696-macro-window.test.mjs - the SRO Macro windows under the later skin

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

const { defaultMacroSettings, potionSlot } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );

/*
================
macro
================
*/
function macro( f ) {
	f.state.gameplay.sroMacro = { ...defaultMacroSettings(), available: 7 };
}

test("off: the original menu draws without requesting later layouts", t => {
	const { f, step } = open( t, false, macro );
	f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
	const out = step( o => o.controls.some( c => c.id === "sro-macro:options:0" ) );
	control( out, "sro-macro:switch:0" );
	assert.ok( !f.requested.some( p => /res-ui-v1696\/macro_.*\.json/.test( p ) ) );
});

test("on: menu offsets, option pages and draft actions", t => {
	const { f, step, sent } = open( t, true, macro );
	f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
	let out = step( o => o.controls.some( c => c.id === "window-drag:v1696-macro-menu" ) );
	const drag = control( out, "window-drag:v1696-macro-menu" );
	assert.equal( drag.rect[2], 312 );
	for ( let kind = 0; kind < 3; kind++ ) {
		assert.deepEqual( control( out, "sro-macro:switch:" + kind ).rect, [
			drag.rect[0] + 151,
			drag.rect[1] + 62 + kind * 58,
			32,
			32
		] );
		assert.deepEqual( control( out, "sro-macro:options:" + kind ).rect, [
			drag.rect[0] + 209,
			drag.rect[1] + 66 + kind * 58,
			76,
			24
		] );
	}
	f.ui.event( { kind: "activate", id: "sro-macro:options:0" } );
	out = step( o => o.controls.some( c => c.id === "window-drag:v1696-macro-options" ) );
	assert.equal( control( out, "window-drag:v1696-macro-options" ).rect[2], 700 );
	f.ui.event( { kind: "activate", id: "sro-macro:check:0" } );
	step();
	f.ui.event( { kind: "activate", id: "sro-macro:percent:0:1" } );
	step();
	f.ui.event( { kind: "activate", id: "sro-macro:tab:1" } );
	out = step( o => o.controls.some( c => c.id === "sro-macro:gear:weapon" ) );
	control( out, "sro-macro:skill-page:buff" );
	control( out, "sro-macro:gear:shield" );
	f.ui.event( { kind: "activate", id: "sro-macro:tab:2" } );
	out = step( o => o.controls.some( c => c.id === "sro-macro:hunt-group:0" ) );
	control( out, "sro-macro:hunt-check:3" );
	f.ui.event( { kind: "activate", id: "sro-macro:save" } );
	const save = sent.find( message => message.command?.kind === "macro-save" && message.command.macro === 0 );
	assert.ok( save );
	assert.deepEqual( potionSlot( save.command.settings.potion, 0 ), { item: 0, a: 55, b: 1 } );
});

/*
================
skillMacro

One learned attack and eleven bound skills expose the two swapped cells.
================
*/
function skillMacro( f ) {
	const learned = { id: 42, group: 42, name: "Strike", targetRequired: true, actionMs: 600, cooldownMs: 0 };
	Object.assign( f.state.gameplay, {
		sroMacro: {
			...defaultMacroSettings(),
			available: 7,
			attack: Array.from( { length: 11 }, ( _, slot ) => ({ slot, skill: 200 + slot }) )
		},
		skills: [ learned.id ],
		skillIndex: new Map( [ [ learned.id, learned ] ] )
	} );
}

test("the skill cells precede their wheel zones in hit order and follow authored positions", t => {
	const { f, step } = open( t, true, skillMacro );
	f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
	step( o => o.controls.some( c => c.id === "window-drag:v1696-macro-menu" ) );
	f.ui.event( { kind: "activate", id: "sro-macro:options:0" } );
	step( o => o.controls.some( c => c.id === "window-drag:v1696-macro-options" ) );
	f.ui.event( { kind: "activate", id: "sro-macro:page:pet" } );
	let out = step( o => o.controls.some( c => c.id === "sro-macro:check:5" ) );
	assert.equal( control( out, "sro-macro:check:5" ).label, "Hunger" );
	f.ui.event( { kind: "activate", id: "sro-macro:tab:1" } );
	out = step( o => o.controls.some( c => c.id === "sro-macro:skill-add:42" ) );
	const position = id => out.controls.findIndex( c => c.id === id );
	assert.ok( position( "sro-macro:wheel:acquired" ) >= 0 );
	assert.ok( position( "sro-macro:skill-add:42" ) > position( "sro-macro:wheel:acquired" ) );
	f.ui.event( { kind: "activate", id: "sro-macro:skill-add:42" } );
	out = step( o => o.controls.some( c => c.id === "sro-macro:skill-remove:attack:11" ) );
	assert.ok( position( "sro-macro:wheel:use" ) >= 0 );
	assert.ok( position( "sro-macro:skill-remove:attack:0" ) > position( "sro-macro:wheel:use" ) );
	const shell = control( out, "window-drag:v1696-macro-options" ).rect;
	// Shell control 95 places macro_2 at [shell x + 15, shell y + 194].
	// The y/x ordering puts cell 171 before cell 170 in the second row.
	assert.deepEqual( control( out, "sro-macro:skill-remove:attack:10" ).rect, [
		shell[0] + 432,
		shell[1] + 364,
		32,
		32
	] );
	assert.deepEqual( control( out, "sro-macro:skill-remove:attack:11" ).rect, [
		shell[0] + 468,
		shell[1] + 364,
		32,
		32
	] );
});

test("a skin switch closes the macro window", t => {
	const { f, step } = open( t, true, macro );
	f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
	step( o => o.controls.some( c => c.id === "window-drag:v1696-macro-menu" ) );
	f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: false } }) );
	const out = step( o => !o.controls.some( c => c.id === "sro-macro:options:0" ) );
	assert.ok( !out.controls.some( c => c.id === "sro-macro:options:0" ) );
});
