/*
===========================================================================

pvp-duel-target.test.mjs - the target window stands below the duel pill

Owner, 2026-12-12: "when you are in queue, the monster window should be
below it". The PvP queue pill and the target window both stand at the
screen's top center; queued or in a round, the production HUD (ui-fixture) drops the
target window a gap below the pill. Otherwise it keeps its native top
(y 7).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );

const SIZES = [ [ 1024, 768 ], [ 1920, 1080 ] ];
// The target window's frame art and its native top (target-window-hud.ts).
const TARGET_FRAME = "/ifcommon/window_all.texture", NATIVE_TOP = 7;
// The pill (pvp-duel-overlay.ts): its top, height and the gap under it.
const PILL_TOP = 6, PILL_HEIGHT = 50, GAP = 4;
// A fighter's round has the surrender button under the pill (#7238).
const BUTTON_HEIGHT = 24;
const SETTLE_STEPS = 40, STEP_MS = 50;
const WAITED_MS = 42_000, ESTIMATE_MS = 60_000;
// A round in progress (the clipboard of 2026-12-12: the score pill over the target).
const ROUND_LEFT_MS = 61_000, LEASH_RADIUS = 500;

/*
================
targetTop

Where the target window's frame stands with the player queued, in a
round ("match") or neither.
================
*/
function targetTop( width, height, state ) {
	const f = uiFixture();
	try {
		f.state.width = width;
		f.state.height = height;
		f.state.entities.push( { ...f.state.entities[0], gid: 2, name: "Alice" } );
		f.ui.event( { kind: "experimental-preferences", value: experimentalOptions( { pvpQueue: true } ) } );
		const queue = state === "queued" ? { mode: 1, sinceMs: Date.now() - WAITED_MS, estimateMs: ESTIMATE_MS } : null;
		const match = state !== "match" ? null : {
			mode: 1,
			phase: "fight",
			phaseEndsAtMs: Date.now() + ROUND_LEFT_MS,
			round: 1,
			ours: 0,
			theirs: 0,
			region: 1,
			x: 0,
			z: 0,
			radius: LEASH_RADIUS,
			fighters: []
		};
		const pvpDuel = {
			available: true,
			standings: [],
			queue,
			match,
			leashForfeitAtMs: null,
			result: null,
			resultRevision: 0,
			board: null,
			revision: 1
		};
		Object.assign( f.state.gameplay, { target: 2, pvpQueue: true, pvpDuel } );
		for ( let i = 0; i < SETTLE_STEPS; i++ ) f.ui.step( f.state, 1000 + i * STEP_MS );
		const frame = (f.scenes.at( -1 )?.quads ?? []).find( q =>
			q.texture.endsWith( TARGET_FRAME ) && Math.abs( q.rect[0] + q.rect[2] / 2 - width / 2 ) <= 1
		);
		assert.ok( frame, "the target window draws" );
		return frame.rect[1];
	} finally {
		f.dispose();
	}
}

for ( const [width, height] of SIZES ) {
	test(`${width}x${height}: queued or in a round, the target window stands a gap below the pill`, () => {
		assert.equal( targetTop( width, height, "queued" ), PILL_TOP + PILL_HEIGHT + GAP );
		assert.equal(
			targetTop( width, height, "match" ),
			PILL_TOP + PILL_HEIGHT + GAP + BUTTON_HEIGHT + GAP,
			"the score pill"
		);
		assert.equal( targetTop( width, height, "none" ), NATIVE_TOP, "neither: the native top" );
	});
}
