/*
===========================================================================

fortress-war-relogin.test.mjs - the war application window opens after a re-login

The worker's clearState drops fortressApplication at logout, so the next
session numbers the official's answers from 1 again. The UI outlives the
session; its war HUD must not take the new session's first answer for
one it already saw (#5595). Native opens the window on every subtype 6
success (client 75518D -> 69EA10).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { createFortressWarHud } = await import( "../../src/engine/runtime/ui/hud/fortress-war-hud.ts" );

const OFFICIAL = 23;

test("the first answer after a re-login opens the window again", () => {
	const hud = createFortressWarHud();
	hud.request( OFFICIAL );
	hud.observe( 1 );
	assert.equal( hud.npc(), OFFICIAL );
	hud.close();
	// Logout and login: the worker has no application until the next answer.
	hud.observe( undefined );
	hud.request( OFFICIAL );
	hud.observe( 1 );
	assert.equal( hud.npc(), OFFICIAL );
});

test("an answer already seen does not reopen a closed window", () => {
	const hud = createFortressWarHud();
	hud.request( OFFICIAL );
	hud.observe( 1 );
	hud.close();
	hud.observe( 1 );
	assert.equal( hud.npc(), null );
});
