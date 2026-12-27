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
const { visualSample, VISUAL_SAMPLE_LIMIT } = await import( "../../src/engine/runtime/bug-report/visual-sample.ts" );

const MODEL = effectProgramModel( "system/system_raretype_a_step3.efp" );
const CHECKSUM = crc32( Buffer.from( MODEL ) );
const LOCAL = { regionId: 0x8005, x: 0, z: 0 };
const RIDER = { gid: 11, mountedOn: 42, model: "rider", name: "private" };
const GRAPH = { graphsAlive: 9, graphsHeld: 2, graphsTicks: 99 };
const AGE = 1.234;
const EFFECT = {
	gid: -57,
	pose: LOCAL,
	attachment: { gid: RIDER.gid, worn: true },
	model: MODEL,
	loop: true,
	time: AGE
};

/*
================
sampleRider
================
*/
function sampleRider( effect ) {
	return visualSample( [ effect, RIDER ], LOCAL, GRAPH );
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
	const newEffect = { ...EFFECT, gid: -58, time: 0, loop: false, deferredParticle: { lodHidden: true } };
	assert.deepEqual( sampleRider( newEffect ).visualRows, [ -58, RIDER.gid, RIDER.mountedOn, CHECKSUM, 0, 0, 1, 1 ] );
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
