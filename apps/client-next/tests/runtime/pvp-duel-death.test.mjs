/*
===========================================================================

pvp-duel-death.test.mjs - a ranked duel's fallen see no rebirth box

Owner, 2026-12-12: a fighter killed in a duel saw the native rebirth
confirmation ("Resurrect at the present point" / "Rescued by other
player"). The duel stands its own fallen up when the round's pause ends
(server pvpduel_match.go), so while a match stands the production HUD
(ui-fixture) raises no box; the same death outside a duel still does.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";

// The box opens 3 s after the death state (864AE0); run past it.
const SETTLE_MS = 10_000, STEP_MS = 100;
// A paused round (the fallen lie through it) and the leash radius.
const PAUSE_LEFT_MS = 5_000, LEASH_RADIUS = 500;

/*
================
rebirthBoxShown

Whether the dead local player sees the rebirth box, in a duel's paused
round or outside any duel.
================
*/
function rebirthBoxShown( inDuel ) {
	const f = uiFixture();
	try {
		const match = !inDuel ? null : {
			mode: 1,
			phase: "reset",
			phaseEndsAtMs: Date.now() + PAUSE_LEFT_MS,
			round: 2,
			ours: 0,
			theirs: 1,
			region: 1,
			x: 0,
			z: 0,
			radius: LEASH_RADIUS,
			fighters: []
		};
		const pvpDuel = {
			available: true,
			standings: [],
			queue: null,
			match,
			leashForfeitAtMs: null,
			result: null,
			resultRevision: 0,
			board: null,
			revision: 1
		};
		const state = {
			...f.state,
			entities: [ { ...f.state.entities[0], appearanceState: [ 2, 0, 0 ] } ],
			gameplay: { ...f.state.gameplay, pvpDuel, vitals: [ { gid: 1, hp: 0, mp: 0, deathState: true } ] }
		};
		/** @type {any} */ let scene = null;
		for ( let now = 0; now <= SETTLE_MS; now += STEP_MS ) scene = f.ui.step( state, now ) ?? scene;
		assert.ok( scene, "the HUD drew" );
		return scene.controls.some( c => c.id === "rebirth-point" );
	} finally {
		f.dispose();
	}
}

test("a fighter fallen in a duel sees no rebirth box; the same death outside a duel does", () => {
	assert.equal( rebirthBoxShown( true ), false, "in the duel's pause" );
	assert.equal( rebirthBoxShown( false ), true, "outside a duel" );
});
