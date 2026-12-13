import "./native-source-loader.mjs";
import assert from "node:assert/strict";
import { defined } from "./defined.mjs";
const { potionSlot } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );

export function recoveryBag( f ) {
	Object.assign( f.state.gameplay, {
		inventory: [ {
			slot: 13,
			refObjId: 7,
			typeFlags: 0x18ec,
			codename: "ITEM_ETC_ALL_POTION_05",
			name: "Vigor",
			quantity: 3,
			plus: 0,
			magic: []
		} ],
		equipmentSlotCount: 13,
		inventorySlotCount: 45
	} );
}
export function exerciseRecovery( { f, step, sent }, saved, authored, viaMenu = false ) {
	const activate = id => f.ui.event( { kind: "activate", id } );
	const click = id => activate( "sro-macro:" + id );
	const key = code => f.ui.event( { kind: "key", code } );
	const live = f.state.gameplay.sroMacro;
	live.potion = [ ...live.potion ];
	live.potion[4] = 64;
	live.potion[5] = 1;
	f.ui.event( {
		kind: "experimental-preferences",
		value: experimentalOptions( {
			unifiedPotionRecovery: true,
			sroMacro: viaMenu,
			v1696Interface: authored,
			macroVigor: { Player: { item: 7, on: true, hp: 70, mp: 30 } }
		} )
	} );
	step();
	key( "KeyI" );
	step();
	if ( viaMenu ) {
		activate( "sro-macro-icon" );
		step();
		click( "options:0" );
	} else key( "KeyT" );
	let out = step( o => o.controls.some( c => c.id === "recovery-enable" ) );
	const get = id => defined( out.controls.find( c => c.id === id ), id );
	const cell = id => get( "sro-macro:" + id );
	get( "window-drag:Auto Potion" );
	get( "recovery-enable" );
	get( "slot:13" );
	assert.ok( !out.controls.some( c => c.id.startsWith( "potion-combo" ) || c.id === "sro-macro:tab:1" ) );
	assert.equal( cell( "slider:0" ).value, "64" );
	assert.equal( cell( "slider:hp" ).value, "70" );
	assert.equal( cell( "slider:mp" ).value, "30" );
	for ( const row of [ 0, 1, 2, 3, 9 ] ) cell( "item:" + row );
	click( "item:9" );
	out = step();
	const [x, y] = cell( "item:9" ).rect;
	f.ui.event( { kind: "drag", id: "slot:13", dx: 16, dy: 16 } );
	f.ui.event( { kind: "drag-end", id: "slot:13", x: x + 8, y: y + 8 } );
	f.ui.event( { kind: "edit", id: cell( "slider:hp" ).id, value: "55" } );
	click( "page:pet" );
	out = step();
	for ( const row of [ 4, 5, 6, 7, 8 ] ) cell( "item:" + row );
	get( "companion-potion-percent:transport" );
	activate( "recovery-enable" );
	click( "save" );
	step();
	const commands = sent.map( m => m.command ).filter( c => c?.kind.startsWith( "macro-" ) );
	assert.deepEqual( commands.map( c => [ c.kind, c.macro ] ), [ [ "macro-save", 0 ], [ "macro-switch", 0 ] ] );
	assert.equal( commands[1].on, true );
	assert.equal( potionSlot( commands[0].settings.potion, 0 ).a, 64 );
	assert.deepEqual( saved.at( -1 )?.macroVigor?.Player, { item: 7, on: true, hp: 55, mp: 30 } );
	key( "KeyT" );
	out = step();
	cell( "item:9" );
	click( "cancel" );
	out = step();
	assert.ok( !out.controls.some( c => c.id === "recovery-enable" ) );
	assert.equal( sent.filter( m => m.command?.kind === "macro-save" ).length, 1 );
	if ( viaMenu ) {
		click( "options:1" );
		out = step();
		cell( "tab:0" );
		click( "tab:0" );
		out = step();
		get( "recovery-enable" );
		activate( "close-window:Auto Potion" );
		out = step();
		cell( "tab:0" );
		assert.ok( !out.controls.some( c => c.id === "recovery-enable" ) );
	}
}
