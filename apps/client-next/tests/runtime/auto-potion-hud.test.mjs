/*
===========================================================================

auto-potion-hud.test.mjs - the Auto Potion window's draft and its clicks

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createAutoPotionHud } = await import( "../../src/engine/runtime/ui/hud/auto-potion-hud.ts" );
const { createCompanionPotions } = await import( "../../src/engine/runtime/ui/hud/companion-potions.ts" );
const { autoPotionEntry, autoPotionWord } = await import( "../../src/engine/foundation/gameplay/auto-potion.ts" );

const SAVED = {
	hp: autoPotionWord( { enabled: true, percent: 60, slot: 1 } ),
	mp: autoPotionWord( { enabled: false, percent: 30, slot: 2 } ),
	cure: autoPotionWord( { enabled: false, percent: 0, slot: 0 } ),
	timing: 0x8a
};
const DELAY_ON = 128;

/*
================
openWindow
================
*/
function openWindow() {
	/** @type {import("../../src/engine/contracts/gameplay.ts").GameplayCommand[]} */
	const sent = [];
	const companion = createCompanionPotions( null );
	const hud = createAutoPotionHud( { companion, saved: () => SAVED, send: command => sent.push( command ) } );
	hud.begin();
	return { hud, companion, sent };
}
/*
================
row
================
*/
function row( id, rect ) {
	return { id, label: id, rect, kind: /** @type {const} */ ("button") };
}

test("a gauge that is off takes no percent, and one turned on again starts from its saved percent", () => {
	const { hud } = openWindow();
	hud.edit( "potion-percent:mp", "80" );
	hud.press( "potion-step:mp:1" );
	assert.equal( hud.state().draft.mp, SAVED.mp );
	hud.press( "potion-enable:mp" );
	hud.edit( "potion-percent:mp", "80" );
	hud.press( "potion-enable:mp" );
	hud.press( "potion-enable:mp" );
	assert.deepEqual( autoPotionEntry( hud.state().draft.mp ), { enabled: true, percent: 30, slot: 2 } );
});
test("a percent stays a whole number from 1 to 100", () => {
	const { hud } = openWindow();
	for ( const value of [ "0", "101", "4.5", "x" ] ) assert.equal( hud.edit( "potion-percent:hp", value ), true );
	assert.equal( autoPotionEntry( hud.state().draft.hp ).percent, 60 );
	hud.edit( "potion-percent:hp", "100" );
	hud.press( "potion-step:hp:1" );
	assert.equal( autoPotionEntry( hud.state().draft.hp ).percent, 100 );
	hud.edit( "potion-percent:hp", "1" );
	hud.press( "potion-step:hp:-1" );
	assert.equal( autoPotionEntry( hud.state().draft.hp ).percent, 1 );
});
test("the delay moves by half a second between 0.5 and 9.5 and keeps its switch", () => {
	const { hud } = openWindow();
	hud.press( "potion-time-up" );
	assert.equal( hud.state().draft.timing, DELAY_ON | 15 );
	for ( let i = 0; i < 30; i++ ) hud.press( "potion-time-up" );
	assert.equal( hud.state().draft.timing, DELAY_ON | 95 );
	hud.press( "potion-delay" );
	for ( let i = 0; i < 30; i++ ) hud.press( "potion-time-down" );
	assert.equal( hud.state().draft.timing, 5 );
});
test("one list is open at a time, scrolls six rows and closes on a choice or another tab", () => {
	const { hud } = openWindow();
	hud.press( "potion-combo:hp:page" );
	hud.press( "potion-combo:hp:key" );
	assert.equal( hud.state().combo, "potion-combo:hp:key" );
	for ( let i = 0; i < 9; i++ ) hud.press( "potion-combo-down" );
	assert.equal( hud.state().comboOffset, 6 );
	hud.press( "potion-combo:mp:key" );
	assert.equal( hud.state().comboOffset, 0 );
	hud.press( "potion-choice:mp:key:10" );
	assert.equal( hud.state().combo, "" );
	assert.equal( autoPotionEntry( hud.state().draft.mp ).slot, 10 );
	hud.press( "potion-combo:hp:key" );
	hud.press( "potion-tab:companion" );
	assert.deepEqual( [ hud.state().combo, hud.state().tab ], [ "", "companion" ] );
	hud.press( "potion-combo:hp:key" );
	hud.press( "potion-combo:hp:key" );
	assert.equal( hud.state().combo, "" );
});
test("the wheel and the thumb move the open list only", () => {
	const { hud } = openWindow();
	const controls = [
		row( "potion-choice:hp:key:1", [ 100, 50, 41, 18 ] ),
		row( "potion-combo-thumb", [ 141, 66, 16, 16 ] )
	];
	assert.equal( hud.drag( "potion-combo-thumb", 8, controls ), false );
	hud.press( "potion-combo:hp:key" );
	assert.equal( hud.wheel( 156, 55, 1, controls ), true );
	assert.equal( hud.wheel( 157, 55, 1, controls ), false );
	assert.equal( hud.wheel( 120, 68, 1, controls ), false );
	assert.equal( hud.state().comboOffset, 1 );
	assert.equal( hud.drag( "potion-combo-thumb", 8, controls ), true );
	assert.equal( hud.state().comboOffset, 3 );
	assert.equal( hud.drag( "potion-combo-thumb", 8, [ { ...controls[1], disabled: true } ] ), false );
	assert.equal( hud.drag( "window-drag:Auto Potion", 8, controls ), false );
});
test("vigor and companion rows change the companions' draft, and OK saves both", () => {
	const { hud, companion, sent } = openWindow();
	hud.press( "potion-enable:vigorHp" );
	hud.press( "potion-step:vigorHp:1" );
	hud.edit( "companion-potion-percent:attack", "75" );
	hud.press( "companion-potion-step:transport:-1" );
	hud.press( "companion-potion-enable:cure" );
	hud.press( "potion-choice:companionHp:page:2" );
	const { companion: draft } = hud.state();
	assert.deepEqual( autoPotionEntry( draft.vigorHp ), { enabled: true, percent: 51, slot: 1 } );
	assert.equal( autoPotionEntry( draft.attack ).percent, 75 );
	assert.equal( autoPotionEntry( draft.transport ).percent, 49 );
	assert.equal( autoPotionEntry( draft.bindings.cure ).enabled, true );
	assert.equal( autoPotionEntry( draft.bindings.hp ).slot, 21 );
	assert.notEqual( companion.state().saved, draft );
	assert.equal( hud.press( "potion-save" ), "close" );
	assert.equal( companion.state().saved, draft );
	assert.deepEqual( sent, [ { kind: "auto-potion-save", settings: hud.state().draft } ] );
});
test("opening the window again drops what was not saved", () => {
	const { hud } = openWindow();
	hud.press( "potion-enable:hp" );
	hud.press( "potion-combo:hp:page" );
	hud.begin();
	assert.equal( hud.state().draft.hp, SAVED.hp );
	assert.equal( hud.state().combo, "" );
});
test("another window's click or field is left alone", () => {
	const { hud } = openWindow();
	assert.equal( hud.press( "potion-cancel" ), null );
	assert.equal( hud.press( "option-ok" ), null );
	assert.equal( hud.edit( "pet-name", "50" ), false );
});
