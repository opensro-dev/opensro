/*
===========================================================================

fortress-grant.test.mjs - the fortress position grant window's choices

Client CIFGuildFortressGrant_OnCreate (5F4FB0) labels each title with its
free places and disables the manager radios for a guild that owns no
fortress. The window itself is driven in fortress-production.test.mjs.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const production = await import( "../../src/engine/foundation/gameplay/fortress-production.ts" );

test("the grant window counts each title's free places and needs a fortress for the managers", () => {
	// Client 5F4FB0: "%s (%d)" with limit - holders (4/1/1/1/10); with no
	// fortress owned the battle, production and training radios disable.
	const roles = [ 1, 2, 2, 4, 32, 32, 32, 0 ];
	assert.deepEqual( production.fortressGrantChoices( roles, true ), [
		{ remaining: 2, enabled: true },
		{ remaining: 0, enabled: true },
		{ remaining: 1, enabled: true },
		{ remaining: 1, enabled: true },
		{ remaining: 7, enabled: true }
	] );
	assert.deepEqual( production.fortressGrantChoices( [], false ).map( choice => choice.enabled ), [
		true,
		false,
		false,
		false,
		true
	] );
});
