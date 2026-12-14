/*
===========================================================================
cast-stop-handoff.test.mjs - local stop/cast and the first click after WAIT
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { entity, fixture } from "../helpers/presentation-fixture.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createLocalMover } = await import( "../../src/engine/runtime/movement/local-mover.ts" );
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
const skill = { clips: [ "stand" ], phaseClips: [ [], [ "stand" ], [] ], stages: [ ground ] };
const animation = { states: { stand: { durationMs: 1000, loop: true, trackEvents: [] } }, rules: [] };

/*
================
replayStop

Replay a 100-unit/s approach followed by the two recorded stop points.
Keep the actual actor, camera, click origin and ground stage for every frame.
================
*/
function replayStop( before, stop, timing = "together" ) {
	const f = fixture(
		{ 7: skill },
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
		animation,
		undefined,
		{},
		{ rows: [ { codename: "NPC_1", soundProfileName: "NPC_1", heightFactor: 1 } ] }
	);
	f.warm();
	f.presentation.simulationOrigin( 0 );
	const cast = { token: 1, caster: 1, target: 2, skill: 7, damage: 0, fatal: false };
	const from = { ...before, z: before.z + 50 };
	const path = { from, to: before, durationMs: 500 };
	const frames = [];
	/*
 ================
 frame
 ================
 */
	function frame( seconds, pose, moving, casting ) {
		const revision = moving ? 1 : casting && timing === "settled" ? 3 : 2;
		const motion = {
			moving,
			movementMode: 3,
			movementRevision: revision,
			movementPath: moving ? path : undefined,
			poseAtMs: seconds * 1000
		};
		const player = entity( 1, { kind: "local-player", ...pose, heading: pose.angle, ...motion } );
		const target = entity( 2, { kind: "monster", ...stop, z: stop.z - 130 } );
		f.step( [ player, target ], seconds, {
			localGid: 1,
			pose,
			...motion,
			inventory: [],
			vitals: [],
			casts: casting ? [ cast ] : [],
			movementTransition: { reason: moving ? "input" : "correction", relocation: 0, eligible: true }
		} );
		assert.equal( f.presentation.error(), null );
		const actor = f.actors.find( a => a.gid === 1 );
		assert.ok( actor );
		const body = actor.pose;
		const fx = f.actors.find( a => a.gid < 0 )?.pose;
		const camera = f.presentation.cameraTarget()?.pose, drawn = f.presentation.drawnPose( 1 );
		assert.ok( camera && drawn );
		frames.push( { seconds, body, fx, drawn, camera } );
	}
	try {
		for ( let i = 0; i <= 25; i++ ) frame( 1 + i / 50, { ...before, z: from.z - 2 * i }, true, false );
		for ( let i = 1; i <= 35; i++ ) {
			const casting = timing === "together" || i > 1;
			frame( 1.5 + i / 50, timing === "settled" && !casting ? before : stop, false, casting );
		}
		return frames.slice( 26 );
	} finally {
		f.dispose();
	}
}

test("BR-261213-2050-4BE7: a new click starts where the camera saw the caster", () => {
	const frames = replayStop( { regionId: 25444, x: 1588.46, y: 197.1, z: 520.78, angle: 51359 }, {
		regionId: 25444,
		x: 1599.17,
		y: 198.97,
		z: 541.31,
		angle: 47680
	} );
	const last = frames.at( -1 );
	assert.ok( last );
	assert.equal( last.camera.x, last.body.x );
	assert.equal( last.drawn.x, last.body.x );
	assert.equal( last.drawn.z, last.body.z );
	assert.equal( last.drawn.y, last.body.y );
	// Replay the next ground click against a clear lane. The worker already
	// knows the confirmed stop, while the camera saw the held pose.
	const mover = createLocalMover();
	const world = {
		pose: { regionId: 25444, x: 1599.17, y: 198.97, z: 541.31, angle: 47680 },
		revision: 2,
		inputSeq: 363,
		speed: 100,
		speedFactor: 1,
		moving: false,
		walkPredictable: true,
		walkHeld: false,
		holding: false,
		turnRate: 0,
		originMs: 0,
		relocation: 0,
		navigationRequestId: 1,
		poseAtMs: undefined,
		aim: undefined,
		navigationOwner: undefined,
		view: {
			requestId: 1,
			navigation: {
				available: () => true,
				block: () => 0,
				floor: () => undefined,
				room: () => undefined,
				pick: query => query.ray.target,
				clip: ( _from, to ) => to,
				surface: pose => pose
			}
		}
	};
	const query = /** @type {any} */ ({
		originRegion: 25444,
		ray: { target: { regionId: 25444, x: 1482, y: 197, z: 505 } },
		terrainDepth: null
	});
	assert.ok( mover.click( { seq: 364, query, drawn: last.drawn, now: 6846 }, world ) );
	const first = mover.frame( 6862, world );
	assert.equal( first.kind, "walking" );
	assert.ok( Math.hypot( first.pose.x - last.body.x, first.pose.z - last.body.z ) <= 1.67 );
});

for ( const timing of [ "together", "split", "settled" ] ) {
	test( "BR-261213-2052-6105: caster and ground ring share a stop, " + timing, () => {
		const frames = replayStop( { regionId: 25445, x: 524, y: 182.93, z: 180, angle: 46674 }, {
			regionId: 25445,
			x: 526.6,
			y: 182.68,
			z: 187.35,
			angle: 46839
		}, timing );
		const active = frames.filter( x => x.fx );
		assert.ok( active.length );
		for ( const { body, fx, seconds } of active ) {
			assert.ok( fx );
			assert.ok( Math.hypot( body.x - fx.x, body.z - fx.z ) < 0.001, JSON.stringify( { seconds, body, fx } ) );
		}
	} );
}
