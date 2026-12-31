/*
===========================================================================

party-settings-hud.test.mjs - the sharing rules chosen for the next party

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createPartySettingsHud } = await import( "../../src/engine/runtime/ui/hud/party-settings-hud.ts" );
const { EXP_SHARE, ITEM_SHARE, JOIN_ANYONE } = await import( "../../src/engine/foundation/ui/party-options.ts" );

/*
================
pressed
================
*/
function pressed( ...ids ) {
	const hud = createPartySettingsHud();
	for ( const id of ids ) assert.equal( hud.press( id ), true, id );
	return hud;
}

test("a party starts with no sharing and an open invitation", () => {
	const hud = createPartySettingsHud();
	assert.deepEqual( [ hud.chosen(), hud.draft() ], [ JOIN_ANYONE, null ] );
	assert.equal( hud.press( "party-invite" ), false );
});
test("the box works on a draft, and OK keeps it", () => {
	const hud = pressed( "party-settings", "party-setting:1:0", "party-setting:2:0" );
	assert.deepEqual( [ hud.chosen(), hud.draft() ], [ JOIN_ANYONE, EXP_SHARE | ITEM_SHARE | JOIN_ANYONE ] );
	hud.press( "party-setting:1:1" );
	hud.press( "party-setting:4:0" );
	hud.press( "party-settings-ok" );
	assert.deepEqual( [ hud.chosen(), hud.draft() ], [ ITEM_SHARE, null ] );
	hud.press( "party-settings" );
	assert.equal( hud.draft(), ITEM_SHARE );
});
test("picking the lit line again changes nothing", () => {
	const hud = pressed( "party-settings", "party-setting:1:0", "party-setting:1:0", "party-setting:2:1" );
	assert.equal( hud.draft(), EXP_SHARE | JOIN_ANYONE );
});
test("Cancel and closing the window drop the draft", () => {
	const hud = pressed( "party-settings", "party-setting:1:0", "party-settings-cancel" );
	assert.deepEqual( [ hud.chosen(), hud.draft() ], [ JOIN_ANYONE, null ] );
	hud.press( "party-settings" );
	hud.press( "party-setting:2:0" );
	hud.close();
	assert.deepEqual( [ hud.chosen(), hud.draft() ], [ JOIN_ANYONE, null ] );
});
test("a closed box takes no choice", () => {
	const hud = pressed( "party-setting:1:0", "party-settings-ok" );
	assert.deepEqual( [ hud.chosen(), hud.draft() ], [ JOIN_ANYONE, null ] );
});
