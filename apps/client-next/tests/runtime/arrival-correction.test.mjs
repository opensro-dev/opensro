/*
===========================================================================

arrival-correction.test.mjs - a peer stopped near its goal settles at its gait

Observer-side regression for the drifting player report
(BR-261223-2024-20C2). The last lookahead before a goal covers less ground
than a full window. Published with the full window's time it read as a crawl,
and a server stop that arrived then was recovered at that crawl: the body
stood still and slid over the ground for many seconds.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createEntityMotion } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/entities/motion/motion.ts"
);
const { createPosePresentation } = await import( "../../src/engine/runtime/characters/pose-presentation.ts" );
const { createPresentationSamples } = await import( "../../src/engine/runtime/characters/presentation-samples.ts" );

const REGION = 0x0101;
const GID = 1;
const RUN_SPEED = 50;
const FRAME_MS = 16;
const GOAL_X = 200;
const LANE_Z = 100;
const FRAMES_TO_GOAL = 125;
const FRAME_TRAVEL = RUN_SPEED * FRAME_MS / 1000;
// How far behind the drawn body the server stopped the walker.
const CORRECTION = 12;
const SETTLE_TOLERANCE = 0.1;
// A stop near the goal may take this much longer than one in mid-walk.
const SETTLE_SLACK_MS = 3 * FRAME_MS;
const WATCH_MS = 10_000;
// The frame of a stop in the middle of the walk.
const MID_WALK_FRAME = 60;
// Frames before the goal that the last lookahead window spans.
const LAST_WINDOW_FRAMES = 7;
// Shares of one frame's travel left to walk on the last frame.
const REMAINDERS = [ 0.02, 0.1, 0.3, 0.6, 0.9 ];

/*
================
goalAck
================
*/
function goalAck( startX ) {
	const payload = Buffer.alloc( 28 );
	payload.writeUInt32LE( GID, 0 );
	payload[4] = 1;
	payload.writeUInt16LE( REGION, 5 );
	payload.writeInt16LE( GOAL_X, 7 );
	payload.writeInt16LE( LANE_Z, 11 );
	payload[13] = 1;
	payload.writeUInt16LE( REGION, 14 );
	payload.writeFloatLE( startX, 16 );
	payload.writeFloatLE( LANE_Z, 24 );
	return payload;
}

/*
================
settleTime

Milliseconds the drawn body still moves after a stop delivered once the
walker took frames steps. The walk ends remainder of a frame after its last
whole step.
================
*/
function settleTime( frames, remainder ) {
	const startX = GOAL_X - (FRAMES_TO_GOAL + remainder) * FRAME_TRAVEL;
	const motion = createEntityMotion( undefined, ( _from, to ) => to );
	const presentation = createPosePresentation();
	presentation.origin( 0 );
	let entity = {
		gid: GID,
		refObjId: 1,
		kind: "player",
		name: "Peer",
		regionId: REGION,
		x: startX,
		y: 0,
		z: LANE_Z,
		heading: 0,
		movementMode: 3,
		movementRevision: 1,
		walkSpeed: 20,
		runSpeed: RUN_SPEED
	};
	entity = { ...entity, moving: true, movementPath: motion.receive( goalAck( startX ), entity, 0 ) };
	const draw = now => {
		const { samples, logicalPose } = createPresentationSamples( [ entity ], null );
		presentation.samples( samples );
		return presentation.pose( GID, logicalPose( entity ), now / 1000 );
	};
	let now = 0;
	for ( ; now <= frames * FRAME_MS; now += FRAME_MS ) {
		for ( const row of motion.step( now ) ) entity = { ...entity, ...row };
		draw( now );
	}
	const stop = { regionId: REGION, x: entity.x - CORRECTION, y: 0, z: LANE_Z, angle: entity.heading };
	entity = { ...entity, ...motion.correct( entity, stop ), movementRevision: entity.movementRevision + 1 };
	const stoppedAt = now;
	for ( ; now < stoppedAt + WATCH_MS; now += FRAME_MS ) {
		if ( Math.abs( draw( now ).x - stop.x ) <= SETTLE_TOLERANCE ) return now - stoppedAt;
	}
	return Infinity;
}

test("a peer stopped just before its goal settles at its gait, not a crawl", () => {
	const slow = [];
	for ( const remainder of REMAINDERS ) {
		const limit = settleTime( MID_WALK_FRAME, remainder ) + SETTLE_SLACK_MS;
		for ( let before = 0; before < LAST_WINDOW_FRAMES; before++ ) {
			const settled = settleTime( FRAMES_TO_GOAL - before, remainder );
			if ( settled > limit ) {
				slow.push( `${before + remainder} frames before the goal: ${settled} > ${limit} ms` );
			}
		}
	}
	assert.deepEqual( slow, [] );
});
