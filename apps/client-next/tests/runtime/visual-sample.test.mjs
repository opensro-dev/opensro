/*
===========================================================================

visual-sample.test.mjs - replay evidence for mounted and worn effects

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32 } from "node:zlib";
const { effectProgramModel } = await import( "../../src/engine/foundation/assets/effect-programs.ts" );
const { radians } = await import( "../../src/engine/foundation/math/angles.ts" );
const { visualSample, VISUAL_SAMPLE_LIMIT } = await import( "../../src/engine/runtime/bug-report/visual-sample.ts" );

const MODEL = effectProgramModel( "system/system_raretype_a_step3.efp" );
const CHECKSUM = crc32( Buffer.from( MODEL ) );
const LOCAL = { regionId: 0x8005, x: 0, y: 0, z: 0, yaw: radians( 0 ) };
const BASE = { pose: LOCAL, scale: 1, time: 0, loop: true };
const RIDER = { ...BASE, gid: 11, mountedOn: 42, model: "rider", name: "private", clip: "stand" };
const GRAPH = { graphsAlive: 9, graphsHeld: 2, graphsTicks: 99 };
const FACTS = { ...GRAPH, graphsReady: true, graphsBuildMs: 200, graphsEarly: 0 };
const AGE = 1.234;
const EFFECT = {
	...BASE,
	gid: -57,
	clip: "effect",
	attachment: { gid: RIDER.gid, worn: true, bone: "hand", offset: /** @type {const} */ ([ 0, 0, 0 ]) },
	model: MODEL,
	time: AGE
};

/*
================
sampleRider
================
*/
function sampleRider( effect ) {
	return visualSample( [ effect, RIDER ], LOCAL, FACTS );
}

test("a rider change preserves effect identity and distinguishes a restart from a running loop", () => {
	const sample = sampleRider( EFFECT );
	assert.deepEqual( sample, {
		...GRAPH,
		attachedPrograms: 1,
		visualRows: [ EFFECT.gid, RIDER.gid, RIDER.mountedOn, CHECKSUM, 1234, 1, 1, 0 ]
	} );
	assert.deepEqual( visualSample( [ EFFECT ], LOCAL ).visualRows, [
		EFFECT.gid,
		RIDER.gid,
		0,
		CHECKSUM,
		1234,
		1,
		1,
		0
	] );
	const newEffect = { ...EFFECT, gid: -58, time: 0, loop: false, deferredParticle: { offset: 0, lodHidden: true } };
	assert.deepEqual( sampleRider( newEffect ).visualRows, [ -58, RIDER.gid, RIDER.mountedOn, CHECKSUM, 0, 0, 1, 1 ] );
});

test("nested particles identify the rider and mount through a staged model", () => {
	const stage = { ...EFFECT, gid: -71, model: "stage", attachment: { ...EFFECT.attachment, worn: false } };
	const child = { ...EFFECT, attachment: { ...EFFECT.attachment, gid: stage.gid } };
	const sample = visualSample( [ child, stage, RIDER ], LOCAL );
	assert.equal( sample.attachedPrograms, 1 );
	assert.deepEqual( sample.visualRows, [ child.gid, RIDER.gid, RIDER.mountedOn, CHECKSUM, 1234, 1, 1, 0 ] );
	assert.deepEqual(
		visualSample( [ child, stage ], LOCAL ).visualRows,
		visualSample( [ EFFECT ], LOCAL ).visualRows
	);
	const cycle = { ...stage, attachment: child.attachment };
	assert.deepEqual( visualSample( [ cycle, child ], LOCAL ).visualRows, [
		child.gid,
		stage.gid,
		0,
		CHECKSUM,
		1234,
		1,
		1,
		0
	] );
});

test("nearest attached programs survive a crowd and empty samples record departure", () => {
	const crowd = Array.from( { length: VISUAL_SAMPLE_LIMIT + 1 }, ( _, index ) => ({
		...EFFECT,
		gid: index + 1,
		pose: { ...LOCAL, x: index }
	}) ).reverse();
	const first = crowd[0];
	const sample = visualSample( crowd, LOCAL );
	assert.equal( sample.attachedPrograms, crowd.length );
	assert.equal( sample.visualRows.length, VISUAL_SAMPLE_LIMIT * sampleRider( EFFECT ).visualRows.length );
	assert.equal( sample.visualRows[0], 1 );
	assert.equal( crowd[0], first );
	assert.deepEqual(
		visualSample( [ RIDER, { ...EFFECT, attachment: undefined }, { ...EFFECT, model: "private" } ], LOCAL ),
		{
			attachedPrograms: 0,
			visualRows: []
		}
	);
});
