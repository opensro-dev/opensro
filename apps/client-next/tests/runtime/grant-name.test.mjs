/*
===========================================================================

grant-name.test.mjs - the Main Menu's Grant Name entry (port-only)

The Main Menu lists its Grant Name entry only while the shard runs
it (SRO_GRANT_NAME, published at world entry; ui.ts combines that
with this row) and the player's Experimental Grant Name row is on;
the entry opens the Title window, where earned titles are granted
and the worn one is chosen (#3502). Off, the entry is absent, so no
title choice can be sent from the menu. Everything here is
port-only, not native (#4959).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { mainMenuEntries, mainMenuView } = await import(
	"../../src/engine/runtime/ui/hud/main-menu-view.ts"
);
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );

test("the row reads off by default and only on when turned on", () => {
	assert.equal( experimentalOptions( {} ).grantName, false );
	assert.equal( experimentalOptions( { grantName: true } ).grantName, true );
});

test("off, the Main Menu has no Grant Name entry; on, it opens the Title window", () => {
	const off = mainMenuEntries( { grantName: false, dynamicRanking: false, uniqueHistory: false, mainMenu: false } );
	assert.deepEqual( off.map( entry => entry.key ), [ "settings" ] );
	const ops = mainMenuView( { origin: [ 0, 0, 300, 100 ], entries: off } );
	assert.equal(
		ops.some( op => op.kind === "button" && op.id === "open-window:Title" ),
		false
	);

	const on = mainMenuEntries( { grantName: true, dynamicRanking: false, uniqueHistory: false, mainMenu: false } );
	assert.deepEqual( on.map( entry => entry.key ), [ "grantName", "settings" ] );
	assert.equal( on[0].label, "Grant Name" );
	assert.equal( on[0].action, "open-window:Title" );
});

test("Grant Name stands first, in the epic's order", () => {
	const all = mainMenuEntries( { grantName: true, dynamicRanking: true, uniqueHistory: true, mainMenu: true } );
	assert.deepEqual(
		all.map( entry => entry.key ),
		[ "grantName", "dynamicRanking", "uniqueHistory", "eventSchedule", "achievements", "changelog", "settings" ]
	);
	const ops = mainMenuView( { origin: [ 0, 0, 300, 100 ], entries: all } );
	const firstButton = ops.find( op => op.kind === "button" );
	assert.equal( firstButton?.id, "open-window:Title" );
});
