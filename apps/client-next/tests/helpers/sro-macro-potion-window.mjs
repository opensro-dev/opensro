/*
===========================================================================

sro-macro-potion-window.mjs - replay the Auto-Potion editor on both skins

===========================================================================
*/
import "./native-source-loader.mjs";
import assert from "node:assert/strict";
import { defined } from "./defined.mjs";
const { potionSlot } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { topmostControlAt } = await import( "../../src/engine/foundation/ui/hit-test.ts" );

/*
================
exercisePotionSliders
================
*/
export function exercisePotionSliders( { f, step, sent }, saved, authored ) {
	const click = id => f.ui.event( { kind: "activate", id: "sro-macro:" + id } );
	const options = () => {
		f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
		step();
		click( "options:0" );
		return step( o => o.controls.some( c => c.id === "sro-macro:item:9" ) );
	};
	f.ui.event( {
		kind: "experimental-preferences",
		value: experimentalOptions( {
			macroPotionSliders: true,
			v1696Interface: authored
		} )
	} );
	f.ui.event( { kind: "key", code: "KeyI" } );
	let out = options();
	const cell = key => defined( out.controls.find( c => c.id === "sro-macro:" + key ), key );
	const slide = ( key, value ) => {
		const range = cell( "slider:" + key );
		assert.equal( range.kind, "range" );
		const [x, y, w, h] = range.rect;
		assert.equal( topmostControlAt( out.controls, x + w / 2, y + h / 2 )?.id, range.id );
		f.ui.event( { kind: "edit", id: range.id, value: String( value ) } );
		click( `percent:${key}:1` );
		out = step();
		assert.equal( cell( "slider:" + key ).value, String( value + 5 ) );
	};
	const [x, y] = cell( "item:9" ).rect;
	assert.ok( cell( "item:1" ).rect[1] < y && y < cell( "item:2" ).rect[1] );
	f.ui.event( { kind: "drag", id: "slot:13", dx: 16, dy: 16 } );
	f.ui.event( { kind: "drag-end", id: "slot:13", x: x + 8, y: y + 8 } );
	click( "check:9" );
	click( "check:0" );
	click( "check:1" );
	out = step();
	slide( "hp", 67 );
	slide( "mp", 26 );
	slide( 0, 49 );
	slide( 1, 41 );
	click( "page:pet" );
	click( "check:4" );
	click( "check:5" );
	out = step();
	slide( 4, 38 );
	slide( 5, 52 );
	assert.equal( saved.length, 0 );
	click( "save" );
	const save = sent.find( m => m.command?.kind === "macro-save" && m.command.macro === 0 );
	const potion = save.command.settings.potion;
	assert.equal( potion.length, 0x48 );
	assert.deepEqual( [ 0, 1, 4, 5 ].map( slot => potionSlot( potion, slot ).a ), [ 54, 46, 43, 57 ] );
	assert.deepEqual( saved[0]?.macroVigor?.Player, { item: 7, on: true, hp: 72, mp: 31 } );
	step();
	options();
	click( "page:character" );
	out = step();
	assert.equal( cell( "slider:mp" ).value, "31" );
	click( "item:9" );
	click( "cancel" );
	assert.equal( saved.length, 1 );
}
