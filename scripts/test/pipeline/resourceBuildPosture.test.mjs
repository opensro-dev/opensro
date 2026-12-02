/*
===========================================================================

resourceBuildPosture.test.mjs - a failed asset build resumes at the lane that failed

An unfinished run costs the next build the whole-build fingerprint and
nothing else: the lanes that finished replay (laneMemoKill.test.mjs holds
the lane memo's own side). Only SRO_FORCE_RESOURCE_BUILD=1 forces them.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { FORCE_ENV, LANE_MEMO_ENV, resourceBuildPosture } from "../../build/shared/resourceBuildPosture.mjs";

test("a clean last build may be skipped whole, and its lanes replay", () => {
	assert.deepEqual( resourceBuildPosture( {}, false ), { trustFingerprint: true, laneMemo: { force: false } } );
});

test("an unfinished last build is not skipped whole, and its finished lanes still replay", () => {
	assert.deepEqual( resourceBuildPosture( {}, true ), { trustFingerprint: false, laneMemo: { force: false } } );
});

test("only the force switch runs every lane again", () => {
	assert.deepEqual( resourceBuildPosture( { [FORCE_ENV]: "1" }, false ), {
		trustFingerprint: false,
		laneMemo: { force: true }
	} );
	assert.deepEqual( resourceBuildPosture( { [FORCE_ENV]: "0" }, true ).laneMemo, { force: false } );
});

test("the lane memo can be switched off", () => {
	assert.equal( resourceBuildPosture( { [LANE_MEMO_ENV]: "0" }, false ).laneMemo, undefined );
	assert.equal( resourceBuildPosture( { [LANE_MEMO_ENV]: "0" }, false ).trustFingerprint, true );
});
