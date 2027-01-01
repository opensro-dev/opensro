/*
===========================================================================

siege-engine-rest.test.mjs - a stopped catapult or ram stands still

Neither engine's model authors a stand motion. The native client fades the
walk out and starts nothing, so the engine rests in its bind pose; taking the
first clip instead would keep its wheels rolling on the spot.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { clipFacts } = await import( "../../src/engine/runtime/characters/presentation-catalog.ts" );
const { changeLocomotion, locomotionLayers } = await import(
	"../../src/engine/foundation/animation/locomotion-blend.ts"
);

const ENGINE_CLIPS = [ "walk", "attack1", "hit1", "death", "run", "deathLoop" ];
// Past every fade.
const SETTLED_SECONDS = 1;

test("a body that walks but has no stand falls back to its bind pose", () => {
	assert.equal( clipFacts( ENGINE_CLIPS ).fallback, "" );
	assert.equal( clipFacts( [ "stand", ...ENGINE_CLIPS ] ).fallback, "stand" );
	// A death model has neither: it still takes its first clip.
	assert.equal( clipFacts( [ "death", "deathLoop" ] ).fallback, "death" );
});

test("the walk fades out and nothing plays after it", () => {
	const walking = changeLocomotion( undefined, "walk", true, 0, "walk" );
	const stopped = changeLocomotion( walking, clipFacts( ENGINE_CLIPS ).fallback, true, 1, "stand" );
	assert.deepEqual( locomotionLayers( stopped, 1 ).map( layer => layer.clip ), [ "walk" ] );
	assert.deepEqual( locomotionLayers( stopped, 1 + SETTLED_SECONDS ), [] );
});
