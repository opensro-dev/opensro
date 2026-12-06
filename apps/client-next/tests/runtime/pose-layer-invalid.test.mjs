/*
===========================================================================

pose-layer-invalid.test.mjs - one actor's bad layer costs that actor only

Live 12-06 renderer_failed "Invalid animation layer": a layer request the
pose evaluator refuses threw out of the characters' prepare and failed the
renderer for every actor. The pose owner now keeps that actor's last pose
and reports the refused layers once per model.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createCharacters } = await import( "../../src/engine/runtime/renderer/characters/characters.ts" );
const { geometryFake } = await import( "../helpers/geometry-commands.mjs" );

/*
================
fixture

One bone, one clip, no primitives: enough to evaluate a pose.
================
*/
function fixture() {
	const c = createCharacters();
	c.model( "m", {
		nodes: [ { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ],
		images: [],
		clips: [ { name: "stand", duration: 1, channels: [] } ],
		primitives: []
	}, [] );
	const gpu = geometryFake();
	const actor = ( gid, layers ) => ({
		gid,
		model: "m",
		pose: { regionId: 1, x: gid, y: 0, z: 0, yaw: 0 },
		clip: "stand",
		time: 0,
		loop: true,
		scale: 1,
		layers
	});
	// No image uploads in this fixture; the draw a fake upload returns is
	// never read, it only has to carry the type.
	const images = {
		upload:
			() => /** @type {import("../../src/engine/runtime/renderer/internal/gpu-contract.ts").ImageDraw} */ (/** @type {unknown} */ ({})),
		release() {}
	};
	const step = rows => {
		c.actors( rows );
		return c.prepare( gpu, images, 1 );
	};
	return { c, actor, step };
}

test("a refused layer keeps the actor's pose, reports once, and fails nothing", () => {
	const { c, actor, step } = fixture();
	const good = { clip: "stand", time: 0, weight: 1, lane: "timed", loop: true };
	// Snapshots hold a bad time or weight (actor-snapshots.ts copyLayers); a
	// lane outside the contract is what still reaches the evaluator.
	const bad = { ...good, lane: "bogus" };
	assert.doesNotThrow( () => step( [ actor( 1, [ good ] ), actor( 2, [ bad ] ) ] ) );
	assert.doesNotThrow( () => step( [ actor( 1, [ good ] ), actor( 2, [ bad ] ) ] ) );
	const reports = c.takeDegradations().filter( row => row.code === "pose-layer-invalid" );
	assert.equal( reports.length, 1, "once per model" );
	assert.match( reports[0].message, /on m: stand@0x1\/bogus/ );
});
