/*
===========================================================================

remote-high-speed-motion.test.mjs - a fast peer never teleports on a re-aim

Observer-side regression for the high-walking-speed report
(BR-261206-1855-4237). A goal ack rebases the peer's logical pose onto
the walker's position when the goal was accepted; presentation normally
glides over that correction along the certified walking chain. When the
re-aim connector crosses ground the clip cannot certify, the chain does
not cover the drawn pose, and the correction was discarded in one frame:
the body teleported by (latency x speed), a stride at normal speeds and
a blink at boosted ones. The drawn body must stay within its recovery
gait on every frame and still settle on the goal.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { createEntityMotion } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/entities/motion/motion.ts"
);
const { createPosePresentation } = await import( "../../src/engine/runtime/characters/pose-presentation.ts" );
const { createPresentationSamples } = await import( "../../src/engine/runtime/characters/presentation-samples.ts" );

// The observed peer and its spawn region (arbitrary harness identities).
const REGION = 0x0101;
const GID = 1;
// Boosted run speed in presented units per second (a GM-style multiplier).
const RUN_SPEED = 1000;
// Frame and worker-step cadence in milliseconds.
const FRAME_MS = 16;
// A single clip call longer than this cannot be certified (its straight
// span crosses an obstacle); short stepped calls still certify, as with
// the production navigation clip.
const CONNECTOR_LIMIT = 130;
// The presentation recovery gait: drawn travel per second may reach this
// multiple of the walk speed (presentation-poses' recovery budget).
const RECOVERY_FACTOR = 1.5;
// Largest legal drawn travel in one frame.
const MAX_FRAME_STEP = RUN_SPEED * RECOVERY_FACTOR * FRAME_MS / 1000 + 0.01;
// The drawn body must settle this close to the goal, in presented units.
const ARRIVAL_TOLERANCE = 2;
// Settle budget in milliseconds after the re-aim.
const SETTLE_MS = 8000;

/*
================
goalAck

One sourced goal ack: the walker's presented pose when the goal was
accepted, then the new goal.
================
*/
function goalAck( from, goal ) {
	const payload = Buffer.alloc( 28 );
	payload.writeUInt32LE( GID, 0 );
	payload[4] = 1;
	payload.writeUInt16LE( REGION, 5 );
	payload.writeInt16LE( goal.x, 7 );
	payload.writeInt16LE( goal.z, 11 );
	payload[13] = 1;
	payload.writeUInt16LE( REGION, 14 );
	payload.writeFloatLE( from.x, 16 );
	payload.writeFloatLE( from.z, 24 );
	return { opcode: 0xb738, payload };
}

test("a boosted peer glides through an uncertifiable re-aim without teleporting", () => {
	const clip = ( from, to ) => Math.hypot( to.x - from.x, to.z - from.z ) > CONNECTOR_LIMIT ? null : to;
	const motion = createEntityMotion( undefined, clip );
	const presentation = createPosePresentation();
	presentation.origin( 0 );
	let entity = {
		regionId: REGION,
		x: 100,
		y: 0,
		z: 100,
		angle: 0,
		gid: GID,
		refObjId: 1,
		kind: "player",
		name: "Peer",
		heading: 0,
		movementMode: 3,
		walkSpeed: 20,
		runSpeed: RUN_SPEED
	};
	const receive = ( packet, now ) => {
		const movementPath = motion.receive( packet.payload, entity, now );
		entity = { ...entity, movementPath, movementRevision: (entity.movementRevision ?? 0) + 1 };
	};
	const draw = at => {
		const { samples, logicalPose } = createPresentationSamples( [ entity ], null );
		presentation.samples( samples );
		return presentation.pose( GID, logicalPose( entity ), at / 1000 );
	};
	receive( goalAck( { x: 100, z: 100 }, { x: 1600, z: 100 } ), 0 );
	let previous;
	let travelled = 0;
	for ( let now = 0; now <= SETTLE_MS; now += FRAME_MS ) {
		// The re-aim: accepted when the walker stood at x 350, delivered
		// once the observer's presented body has already run past it.
		if ( now === 400 ) receive( goalAck( { x: 350, z: 100 }, { x: 1600, z: 1600 } ), 400 );
		for ( const row of motion.step( now ) ) entity = { ...entity, ...row };
		const shown = draw( now );
		if ( previous ) {
			const step = Math.hypot( shown.x - previous.x, shown.z - previous.z );
			assert.ok( step <= MAX_FRAME_STEP, `drawn peer teleported ${step} units at ${now}ms` );
		}
		travelled = Math.max( travelled, shown.x, shown.z );
		previous = shown;
	}
	assert.ok( travelled > 1000, "peer must actually travel at boosted speed" );
	assert.equal( entity.moving, false, "peer must stop after the final goal" );
	assert.ok( Math.abs( entity.x - 1600 ) <= ARRIVAL_TOLERANCE, "logical peer must settle on the final goal" );
	assert.ok( Math.abs( entity.z - 1600 ) <= ARRIVAL_TOLERANCE, "logical peer must settle on the final goal" );
	assert.equal( presentation.moving( GID ), false, "drawn peer must stop after the final goal" );
	const miss = Math.hypot( defined( previous ).x - 1600, defined( previous ).z - 1600 );
	assert.ok( miss <= ARRIVAL_TOLERANCE, `drawn peer must settle on the final goal, missed by ${miss}` );
});
