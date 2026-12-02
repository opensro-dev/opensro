/*
===========================================================================

timedStep.test.mjs - a timed step says when it starts, ends and fails

#5204: a build phase that takes time names itself and its seconds. One
logger serves the resource build, the pack-group refresh and the
standalone repack.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { timedStep } from "../../build/shared/timedStep.mjs";

/*
================
TestTimedStepLogsAndRecords
================
*/
test("a finished step logs start and done and is recorded with its seconds", async () => {
	const lines = [], recorded = [];
	const timed = timedStep( "probe", {
		log: line => lines.push( line ),
		record: ( step, s ) => recorded.push( [ step, s ] )
	} );

	assert.equal( await timed( "phase", async () => 7 ), 7 );

	assert.equal( lines[0], "[probe] phase: start" );
	assert.match( lines[1], /^\[probe\] phase: done \(\d+\.\ds\)$/ );
	assert.equal( recorded.length, 1 );
	assert.equal( recorded[0][0], "phase" );
	assert.ok( recorded[0][1] >= 0 );
});

/*
================
TestTimedStepFailureIsNotRecorded
================
*/
test("a failed step rethrows and is not recorded as done", async () => {
	const lines = [], recorded = [];
	const timed = timedStep( "probe", { log: line => lines.push( line ), record: step => recorded.push( step ) } );

	await assert.rejects(
		timed( "phase", async () => {
			throw new Error( "broken" );
		} ),
		/broken/
	);

	assert.deepEqual( lines, [ "[probe] phase: start" ] );
	assert.deepEqual( recorded, [] );
});
