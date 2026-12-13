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
	for ( const group of [ ...MACRO_HUNT_GROUPS, ...MACRO_HUNT_CHECKS ] ) {
		/** @type {{ value: number }[]} */
		const choices = "choices" in group ?
			/** @type {{ value: number }[]} */ (group.choices) :
			[ { value: 1 }, { value: 0 } ];
		for ( const { value } of choices ) {
			assert.ok( choose( String( group.byte ) ) );
			assert.ok( choose( `${group.byte}:${value}` ) );
			expected[group.byte] = value;
			assert.deepEqual( Array.from( hud.state().draft?.hunt ?? [] ), expected );
		}
	}
	assert.deepEqual( hud.state().huntPreferenceDraft, {} );
});
const policies = await import( "../../src/engine/foundation/gameplay/sro-macro-hunt.ts" );
test("policy and binary menus stage only allowed preferences without changing native bytes", () => {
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
		macroMonsterPriority: policies.HUNT_MONSTER_PRIORITIES,
		...Object.fromEntries( MACRO_HUNT_PREFERENCES.map( ( { key } ) => [ key, [ true, false ] ] ) )
	};
	for ( const [key, values] of Object.entries( options ) ) {
		for ( const value of values ) {
			assert.ok( choose( key ) );
			assert.equal( choose( key + ":invalid" ), false );
			assert.ok( choose( key + ":" + (typeof value === "boolean" ? Number( value ) : value) ) );
			assert.equal( hud.state().huntPreferenceDraft[key], value );
		}
	}
	assert.deepEqual( hud.state().draft?.hunt, live.hunt );
	hud.click( "sro-macro:cancel", live );
	assert.deepEqual( hud.state().huntPreferenceDraft, {} );
});
