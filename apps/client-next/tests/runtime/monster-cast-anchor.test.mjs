/*
===========================================================================

monster-cast-anchor.test.mjs - a stopped monster must cast where it can be hit

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { entity, fixture } from "../helpers/presentation-fixture.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

test("a monster stop and cast in one delivery cannot strand its body at the start of the walk", () => {
	const ground = {
		resource: "ground.efp",
		damageEvent: false,
		startEvent: 0,
		phase: "READY",
		action: "AT_STOP",
		move: "MOV_NONE",
		bone: null,
		offset: [ 0, 0, 0 ],
		life: 10,
		sound: null,
		count: 1,
		scripts: []
	};
	const f = fixture(
		{ 7: { clips: [ "stand" ], phaseClips: [ [], [ "stand" ], [] ], stages: [ ground ] } },
		2,
		false,
		false,
		false,
		false,
		false,
		false,
		false,
		false,
		undefined,
		{ states: { stand: { durationMs: 1000, loop: true, trackEvents: [] } }, rules: [] }
	);
	f.warm();
	f.presentation.simulationOrigin( 0 );
	const from = { regionId: 1, x: 10, y: 20, z: 30, angle: 16384 };
	const cast = { token: 1, caster: 1, target: 0, skill: 7, damage: 0, fatal: false };
	const frame = ( x, seconds, casting, moving, movementRevision, angle = from.angle ) => {
		const path = { from, to: { ...from, x: 210 }, durationMs: 2000 };
		const player = entity( 1, {
			kind: "monster",
			x,
			angle,
			moving,
			movementMode: 3,
			movementRevision,
			movementPath: moving ? path : undefined,
			poseAtMs: seconds * 1000
		} );
		f.step( [ player ], seconds, {
			localGid: 2,
			pose: { ...from, x, angle },
			moving,
			movementRevision,
			movementPath: moving ? path : undefined,
			poseAtMs: seconds * 1000,
			inventory: [],
			vitals: [],
			casts: casting ? [ { ...cast, token: typeof casting === "number" ? casting : 1 } ] : []
		} );
		assert.equal( f.presentation.error(), null );
		return { ...f.actors.find( actor => actor.gid === 1 ).pose };
	};
	frame( 10, 1, false, true, 1 );
	frame( 20, 1.02, false, true, 1 );
	const burst = frame( 210, 1.04, 1, false, 2 );
	let seen = false;
	for ( let i = 1; i <= 8; ++i ) {
		frame( 210, 1.04 + i * 0.02, 1, false, 2 );
		const effect = f.actors.find( actor => actor.gid < 0 );
		if ( !effect ) continue;
		assert.equal( effect.pose.x, 210, "the attack effect must use the same stop" );
		seen = true;
	}
	assert.ok( seen, "the ground effect was presented" );
	const done = frame( 210, 3, false, false, 2 );
	f.dispose();
	assert.equal( done.x, 210, "after the cast the idle monster must be on its hitbox" );
	assert.equal( burst.x, 210, "the attack must start at the confirmed monster stop" );
});
