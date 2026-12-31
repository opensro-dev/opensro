/*
===========================================================================

sro-macro-hunt-dropdowns.test.mjs - direct Auto-Hunt choices

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { createSroMacroHud, MACRO_HUNT_GROUPS, MACRO_HUNT_CHECKS, MACRO_HUNT_PREFERENCES } = await import(
	"../../src/engine/runtime/ui/hud/sro-macro-hud.ts"
);
const { defaultMacroSettings } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const menu = "sro-macro:hunt-preference:menu:";

test("direct native choices write the exact byte, including sparse Auto-Return hours, only after an admitted pick", () => {
	const live = { ...defaultMacroSettings(), available: 7 };
	const hud = createSroMacroHud();
	const saved = { ...experimentalOptions( {} ), macroHuntDropdowns: true, macroHuntPolicies: false };
	hud.click( "sro-macro:options:2", live );
	const expected = [ ...live.hunt ];
	const choose = id => hud.toggleHuntPreference( menu + id, saved );
	assert.equal( choose( "5:10" ), false );
	assert.equal( choose( "5" ), true );
	assert.equal( choose( "5:2" ), false );
	assert.equal( choose( "4:1" ), false );
	assert.deepEqual( hud.state().draft?.hunt, live.hunt );
	hud.click( "sro-macro:tab:1", live );
	hud.click( "sro-macro:tab:2", live );
	assert.equal( choose( "5:10" ), false );
	for ( const check of MACRO_HUNT_CHECKS ) assert.equal( choose( String( check.byte ) ), false );
	for ( const group of MACRO_HUNT_GROUPS ) {
		for ( const { value } of group.choices ) {
			assert.ok( choose( String( group.byte ) ) );
			assert.ok( choose( `${group.byte}:${value}` ) );
			expected[group.byte] = group.byte === 4 && value === 3 ? 2 : value;
			assert.deepEqual( Array.from( hud.state().draft?.hunt ?? [] ), expected );
		}
	}
	assert.deepEqual( hud.state().huntPreferenceDraft, { macroPartyRevive: true } );
	assert.ok( choose( "4" ) && choose( "4:2" ) );
	assert.equal( hud.state().huntPreferenceDraft.macroPartyRevive, false );
	assert.equal( hud.state().draft?.hunt[4], 2 );
});
const policies = await import( "../../src/engine/foundation/gameplay/sro-macro-hunt.ts" );
test("policy menus and local checks stage only allowed preferences without changing native bytes", () => {
	const live = { ...defaultMacroSettings(), available: 7 };
	const hud = createSroMacroHud();
	const saved = { ...experimentalOptions( {} ), macroHuntDropdowns: true, macroHuntPolicies: true };
	hud.click( "sro-macro:options:2", live );
	const choose = id => hud.toggleHuntPreference( menu + id, saved );
	assert.equal( choose( "2" ), false );
	assert.equal(
		hud.toggleHuntPreference( menu + "macroMonsterPriority", { ...saved, macroHuntPolicies: false } ),
		false
	);
	assert.equal( hud.toggleHuntPreference( menu + "0", { ...saved, macroHuntDropdowns: false } ), false );
	const options = {
		macroBerserkMode: policies.HUNT_BERSERK_MODES,
		macroMonsterPriority: policies.HUNT_MONSTER_PRIORITIES
	};
	for ( const [key, values] of Object.entries( options ) ) {
		for ( const value of values ) {
			assert.ok( choose( key ) );
			assert.equal( choose( key + ":invalid" ), false );
			assert.ok( choose( key + ":" + value ) );
			assert.equal( hud.state().huntPreferenceDraft[key], value );
		}
	}
	assert.deepEqual( hud.state().draft?.hunt, live.hunt );
	for ( const { key } of MACRO_HUNT_PREFERENCES ) {
		assert.equal( choose( key ), false );
		assert.ok( choose( "0" ) );
		assert.ok( hud.toggleHuntPreference( "sro-macro:hunt-preference:" + key, saved ) );
		assert.equal( hud.state().huntMenu, "" );
		assert.equal( hud.state().huntPreferenceDraft[key], !saved[key] );
	}
	hud.click( "sro-macro:cancel", live );
	assert.deepEqual( hud.state().huntPreferenceDraft, {} );
});
