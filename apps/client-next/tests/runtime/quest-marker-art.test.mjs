/*
===========================================================================

quest-marker-art.test.mjs - the Experimental quest marker colours

Port-only. The option picks a v1.696 (or build-derived) marker model by
the server's marker state and the quest's category: "?" for an offer,
"!" for a report, in the category's colour; grey "?" in progress; red
"?" too low. Any other state keeps the native record's own model.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const art = await import( "../../src/engine/foundation/gameplay/quest-marker-art.ts" );

const OFFER = 1, GOING = 2, REPORT = 3, TOO_LOW = 4;

test("an offer shows the category's question mark", () => {
	assert.equal( art.questMarkerResource( OFFER, undefined ), "res/etc/quest_mark_y.bsr" );
	assert.equal( art.questMarkerResource( OFFER, "daily" ), "res/etc/quest_mark_b.bsr" );
	assert.equal( art.questMarkerResource( OFFER, "weekly" ), "res/etc/port_quest_mark_p.bsr" );
	assert.equal( art.questMarkerResource( OFFER, "seasonal" ), "res/etc/port_quest_mark_o.bsr" );
});

test("a report shows the category's exclamation mark", () => {
	assert.equal( art.questMarkerResource( REPORT, undefined ), "res/etc/ex_mark_y.bsr" );
	assert.equal( art.questMarkerResource( REPORT, "daily" ), "res/etc/ex_mark_b.bsr" );
	assert.equal( art.questMarkerResource( REPORT, "weekly" ), "res/etc/port_ex_mark_p.bsr" );
	assert.equal( art.questMarkerResource( REPORT, "seasonal" ), "res/etc/port_ex_mark_o.bsr" );
});

test("in progress is grey and too low is red, whatever the category", () => {
	for ( const category of /** @type {const} */ ([ undefined, "daily", "weekly" ]) ) {
		assert.equal( art.questMarkerResource( GOING, category ), "res/etc/quest_mark_g.bsr" );
		assert.equal( art.questMarkerResource( TOO_LOW, category ), "res/etc/quest_mark_r.bsr" );
	}
	assert.equal( art.questMarkerResource( 0, "daily" ), undefined );
	assert.equal( art.questMarkerResource( 9, undefined ), undefined );
});

test("the categories file decodes by quest id and refuses a bad shape", () => {
	const categories = art.decodeQuestMarkerCategories( {
		format: "sro-quest-marker-categories",
		version: 1,
		categories: { 30001: "daily", 30002: "weekly" }
	} );
	assert.equal( categories.get( 30001 ), "daily" );
	assert.equal( categories.get( 30002 ), "weekly" );
	assert.equal( categories.get( 1 ), undefined );
	assert.throws( () => art.decodeQuestMarkerCategories( { format: "x", version: 1, categories: {} } ), /categories/ );
	assert.throws(
		() =>
			art.decodeQuestMarkerCategories( {
				format: "sro-quest-marker-categories",
				version: 1,
				categories: { 1: "monthly" }
			} ),
		/categories/
	);
	assert.throws(
		() =>
			art.decodeQuestMarkerCategories( {
				format: "sro-quest-marker-categories",
				version: 1,
				categories: { x: "daily" }
			} ),
		/categories/
	);
});

test("turning the row on or off republishes the gameplay plane at once", async () => {
	const { createGameplay } = await import(
		"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
	);
	const { experimentalOptions, experimentalGameplay } = await import(
		"../../src/engine/foundation/ui/experimental-options.ts"
	);
	const g = createGameplay( () => {} );
	g.bootstrap( {} );
	g.take();
	assert.equal( g.take(), null, "nothing changed since the last take" );
	g.experimental( experimentalGameplay( experimentalOptions( { questMarkerColors: true } ) ) );
	assert.equal( g.take()?.questMarkerColors, true, "the row's change alone publishes the plane" );
	g.experimental( experimentalGameplay( experimentalOptions( { questMarkerColors: false } ) ) );
	const off = g.take();
	assert.ok( off, "turning it off publishes too" );
	assert.equal( off.questMarkerColors, undefined );
	g.dispose();
});
