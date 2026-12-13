/*
===========================================================================

sro-macro-potion-window.mjs - replay the Auto-Potion editor on both skins

===========================================================================
*/
import "./native-source-loader.mjs";
import assert from "node:assert/strict";
import { fontAtlas } from "./ui-fixture.mjs";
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
	// Measure the final HUD controls and glyphs, not the painter's input rectangles.
	const geometry = character => {
		const shell = authored ? "v1696-macro-options" : "SroMacroOptions";
		assert.ok( out.controls.some( c => c.id === "window-drag:" + shell ) );
		const [left, top] = cell( "page:character" ).rect;
		const right = left + (authored ? 644 : 412);
		const bottom = top - 8 + (authored ? 240 : 205);
		const controls = out.controls.filter( c => /^sro-macro:(page|item|check|percent|slider):/.test( c.id ) );
		for ( const c of controls ) {
			const [x, y, w, h] = c.rect;
			assert.ok( x >= left && y >= top && x + w <= right && y + h <= bottom, c.id );
			for ( const dx of [ 0, w / 2, w - 1 ] ) {
				for ( const dy of [ 0, h / 2, h - 1 ] ) {
					assert.equal( topmostControlAt( out.controls, x + dx, y + dy )?.id, c.id );
				}
			}
			if ( c.id.startsWith( "sro-macro:check:" ) ) assert.ok( f.hasText( c.label ), c.label );
		}
		const center = id => {
			const [, y, , h] = cell( id ).rect;
			return y + h / 2;
		};
		const keys = character ? [ 0, 1, "hp", "mp" ] : [ 4, 5 ];
		const [track, , width] = cell( "slider:" + keys[0] ).rect;
		const centers = keys.map( key => {
			const id = "slider:" + key, mid = center( id );
			const [x, , w] = cell( id ).rect;
			assert.deepEqual( [ x, w ], [ track, width ] );
			assert.equal( center( `percent:${key}:-1` ), mid );
			assert.equal( center( `percent:${key}:1` ), mid );
			if ( typeof key === "number" ) assert.equal( center( "item:" + key ), mid );
			assert.ok(
				f.scenes.at( -1 ).quads.some( q =>
					q.texture.includes( "com_scroll_button" ) &&
					q.rect[0] >= x && q.rect[0] + q.rect[2] <= x + w && q.rect[1] + q.rect[3] / 2 === mid
				)
			);
			// Count glyphs in this row only: ordinary HP/MP captions must not mask a clipped Vigor label.
			const glyphs = ( left, right ) =>
				f.scenes.at( -1 ).quads.filter( q => {
					const [gx, gy, gw, gh] = q.rect;
					return q.texture === fontAtlas.image && gx >= left && gx + gw <= right && gy >= mid - 12 &&
						gy + gh <= mid + 12;
				} ).length;
			assert.equal( glyphs( x + w, cell( `percent:${key}:1` ).rect[0] ), cell( id ).value.length + 1 );
			if ( typeof key === "string" ) {
				const [cx, , cw] = cell( "check:9" ).rect;
				assert.equal( glyphs( cx + cw + 6, cell( `percent:${key}:-1` ).rect[0] ), 2 );
			}
			return mid;
		} );
		const pitch = centers[1] - centers[0];
		assert.ok( pitch >= 34 );
		centers.forEach( ( y, i ) => assert.equal( y, centers[0] + i * pitch ) );
		for ( const slot of character ? [ 0, 1, 9, 2, 3 ] : [ 4, 5, 6, 7, 8 ] ) {
			const item = center( "item:" + slot );
			if ( slot < 6 || slot === 9 ) assert.equal( center( "check:" + slot ), item );
			else assert.ok( cell( "check:" + slot ).rect[1] >= item + 16 );
			if ( character ? slot === 2 || slot === 3 : slot >= 6 ) assert.equal( item, centers.at( -1 ) + pitch );
		}
		if ( character ) assert.equal( center( "item:9" ), (centers[2] + centers[3]) / 2 );
	};
	geometry( true );
	slide( "hp", 67 );
	slide( "mp", 26 );
	slide( 0, 49 );
	slide( 1, 41 );
	click( "page:pet" );
	click( "check:4" );
	click( "check:5" );
	out = step();
	geometry( false );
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
