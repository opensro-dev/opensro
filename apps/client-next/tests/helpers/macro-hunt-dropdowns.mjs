/*
===========================================================================

macro-hunt-dropdowns.mjs - exercise both Auto-Hunt skins through the UI fixture

===========================================================================
*/
import assert from "node:assert/strict";
import { defined } from "./defined.mjs";

/*
================
checkHuntDropdowns
================
*/
export function checkHuntDropdowns(
	{ f, step, sent, authored, saved, experimentalOptions, topmostControlAt, commitMacroSave }
) {
	const menu = "sro-macro:hunt-preference:menu:";
	const click = id => f.ui.event( { kind: "activate", id } );
	const show = () => {
		click( "sro-macro-icon" );
		step( o => o.controls.some( c => c.id === "sro-macro:options:2" ) );
		click( "sro-macro:options:2" );
		const out = step( o => o.controls.some( c => c.id === menu + "0" ) );
		const rows = out.controls.filter( c => c.id.startsWith( menu ) );
		assert.equal( rows.length, 15 );
		// The v1.696 macro layouts are not published in every checkout, so the
		// authored page may fall back; both skins still carry a title drag.
		assert.ok(
			out.controls.some( c =>
				c.id === "window-drag:v1696-macro-options" || c.id === "window-drag:SroMacroOptions"
			)
		);
		for ( const row of rows ) {
			const [x, y, w, h] = row.rect;
			assert.ok( x >= 0 && y >= 0 && x + w <= f.state.width && y + h <= f.state.height );
			for ( const other of rows ) {
				const [u, v, a, b] = other.rect;
				if ( row !== other ) {
					assert.ok( x + w <= u || u + a <= x || y + h <= v || v + b <= y, row.id + " overlaps " + other.id );
				}
			}
		}
		return rows;
	};
	const pick = ( key, value, count ) => {
		const id = menu + key;
		click( id );
		const out = step();
		const items = out.controls.filter( row => row.id.startsWith( id + ":" ) );
		assert.equal( items.length, count, id );
		for ( const item of items ) {
			const [x, y, w, h] = item.rect;
			assert.equal( topmostControlAt( out.controls, x + w / 2, y + h / 2 )?.id, item.id );
			assert.ok( y >= 0 && y + h <= f.state.height );
		}
		const choice = defined( items.find( row => row.id === id + ":" + value ) );
		click( choice.id );
		assert.ok( !step().controls.some( row => row.id === choice.id ) );
		return choice.label;
	};
	f.ui.event( {
		kind: "experimental-preferences",
		value: experimentalOptions( { v1696Interface: authored, macroHuntDropdowns: true, macroHuntPolicies: true } )
	} );
	const initial = show();
	assert.equal( pick( "macroMunitionReturn", 1, 2 ), "On" );
	pick( "5", 10, 5 );
	click( "sro-macro:cancel" );
	step();
	assert.equal( saved.length, 0 );
	assert.deepEqual( show().map( row => row.label ), initial.map( row => row.label ) );
	const expected = [ ...f.state.gameplay.sroMacro.hunt ];
	const choices = [ [ "0", 4, 5 ], [ "4", 2, 3 ], [ "5", 10, 5 ], [ "7", 1, 2 ], [
		"macroMonsterPriority",
		"strongest",
		3
	], [ "macroBerserkMode", "unique", 9 ] ];
	for ( const key of [ 3, 6, 8, 9, 10, 11, "macroMunitionReturn", "macroDotLimit", "macroStayInCenter" ] ) {
		choices.push( [ String( key ), 1, 2 ] );
	}
	for ( const [key, value, count] of choices ) {
		const label = pick( key, value, count );
		if ( count === 2 && key !== "7" ) assert.equal( label, "On" );
		if ( Number.isInteger( Number( key ) ) ) expected[Number( key )] = value;
	}
	assert.equal( pick( "macroDotLimit", 0, 2 ), "Off" );
	assert.equal( saved.length, 0 );
	click( "sro-macro:save" );
	assert.equal( saved.length, 1 );
	assert.equal( saved[0].macroMonsterPriority, "strongest" );
	assert.equal( saved[0].macroBerserkMode, "unique" );
	assert.equal( saved[0].macroMunitionReturn, true );
	assert.equal( saved[0].macroStayInCenter, true );
	assert.equal( saved[0].macroDotLimit, false );
	const save = sent.find( row => row.command?.kind === "macro-save" && row.command.macro === 2 ).command.settings;
	assert.deepEqual( Array.from( save.hunt ), expected );
	f.state.gameplay.sroMacro = commitMacroSave( f.state.gameplay.sroMacro, 2, save );
	step();
	const reopened = show();
	for (
		const [key, label] of [ [ "5", "In 10 hours" ], [ "macroMunitionReturn", "On" ], [
			"macroBerserkMode",
			"Unique"
		], [ "macroMonsterPriority", "Strongest first" ] ]
	) {
		assert.ok( reopened.find( row => row.id === menu + key )?.label.endsWith( label ) );
	}
}
