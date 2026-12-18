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
	const pref = "sro-macro:hunt-preference:";
	const check = "sro-macro:hunt-check:";
	const keys = [ "0", "macroBerserkMode", "4", "5", "7", "macroMonsterPriority" ];
	const checks = [ pref + "macroStayInCenter", pref + "macroDotLimit", pref + "macroMunitionReturn" ];
	const show = ( dropdowns = true ) => {
		click( "sro-macro-icon" );
		step( o => o.controls.some( c => c.id === "sro-macro:options:2" ) );
		click( "sro-macro:options:2" );
		const selectors = keys.map( key =>
			dropdowns ?
				menu + key :
				(key.startsWith( "macro" ) ? pref : "sro-macro:hunt-group:") + key
		);
		const out = step( o =>
			o.controls.some( c => c.id === selectors[0] ) &&
			(!authored || o.controls.some( c => c.id === "window-drag:v1696-macro-options" ))
		);
		assert.equal( out.controls.filter( c => c.id.startsWith( menu ) ).length, dropdowns ? 6 : 0 );
		const later = out.controls.some( c => c.id === "window-drag:v1696-macro-options" );
		const bytes = later ? [ 3, 6, 8 ] : [ 3, 6, 8, 9, 10, 11 ];
		const rows = [ ...selectors, ...checks, ...bytes.map( byte => check + byte ) ].map( id =>
			defined( out.controls.find( c => c.id === id ) )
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
		const [left, top, width] = items[0].rect;
		const last = items.at( -1 ).rect;
		assert.ok(
			f.scenes.at( -1 ).quads.some( q =>
				q.texture === "" && q.color[3] === 1 && q.rect[0] === left && q.rect[1] === top &&
				q.rect[2] === width && q.rect[1] + q.rect[3] >= last[1] + last[3]
			),
			"opaque backing across every row and gap: " + id
		);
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
	const configure = macroHuntDropdowns =>
		f.ui.event( {
			kind: "experimental-preferences",
			value: experimentalOptions( {
				v1696Interface: authored,
				macroHuntDropdowns,
				macroHuntPolicies: true,
				macroPotionSliders: true
			} )
		} );
	// Start from a saved range, a hidden native Berserk choice, and a checked Spirit.
	const live = f.state.gameplay.sroMacro;
	const hunt = [ ...live.hunt ];
	hunt[0] = 2;
	hunt[2] = 1;
	hunt[11] = 1;
	f.state.gameplay.sroMacro = { ...live, hunt };
	configure( false );
	const original = show( false );
	click( "sro-macro:cancel" );
	step();
	configure( true );
	const initial = show();
	assert.deepEqual( initial.map( row => row.rect ), original.map( row => row.rect ) );
	assert.ok( initial[0].label.endsWith( "50 m" ) );
	click( pref + "macroMunitionReturn" );
	pick( "5", 10, 5 );
	click( "sro-macro:cancel" );
	step();
	assert.equal( saved.length, 0 );
	const values = rows => rows.map( row => [ row.label, row.selected ] );
	assert.deepEqual( values( show() ), values( initial ) );
	const expected = [ ...f.state.gameplay.sroMacro.hunt ];
	const choices = [ [ "0", 4, 5 ], [ "4", 3, 4 ], [ "5", 10, 5 ], [ "7", 1, 2 ], [
		"macroMonsterPriority",
		"strongest",
		3
	], [ "macroBerserkMode", "unique", 9 ] ];
	for ( const [key, value, count] of choices ) {
		pick( key, value, count );
		if ( Number.isInteger( Number( key ) ) ) expected[Number( key )] = key === "4" ? 2 : value;
	}
	for ( const row of initial.slice( keys.length ) ) {
		click( row.id );
		const changed = defined( step().controls.find( c => c.id === row.id ) );
		assert.equal( changed.selected, !row.selected, row.id );
		if ( row.id.startsWith( check ) ) {
			const byte = Number( row.id.slice( check.length ) );
			expected[byte] = expected[byte] ? 0 : 1;
		}
	}
	click( pref + "macroDotLimit" );
	assert.equal( saved.length, 0 );
	click( "sro-macro:save" );
	assert.equal( saved.length, 1 );
	assert.equal( saved[0].macroMonsterPriority, "strongest" );
	assert.equal( saved[0].macroBerserkMode, "unique" );
	assert.equal( saved[0].macroMunitionReturn, true );
	assert.equal( saved[0].macroPartyRevive, true );
	assert.equal( saved[0].macroStayInCenter, true );
	assert.equal( saved[0].macroDotLimit, false );
	const save = sent.find( row => row.command?.kind === "macro-save" && row.command.macro === 2 ).command.settings;
	assert.deepEqual( Array.from( save.hunt ), expected );
	f.state.gameplay.sroMacro = commitMacroSave( f.state.gameplay.sroMacro, 2, save );
	step();
	const reopened = show();
	assert.equal( reopened.find( row => row.id === pref + "macroMunitionReturn" )?.selected, true );
	for (
		const [key, label] of [ [ "4", "Auto-accept party" ], [ "5", "In 10 hours" ], [
			"macroBerserkMode",
			"Unique"
		], [ "macroMonsterPriority", "Strongest first" ] ]
	) {
		assert.ok( reopened.find( row => row.id === menu + key )?.label.endsWith( label ) );
	}
}
