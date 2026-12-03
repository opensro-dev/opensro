/*
===========================================================================

resourceBuildPosture.mjs - what an asset build may take from the build before it

Two things let `pnpm assets build` skip work, and they answer to different
facts:

	the whole-build fingerprint, recorded only when a build completes. An
	unfinished earlier run may have overwritten outputs it recorded, so
	it is not trusted after one;

	the lane memo (laneMemo.mjs), recorded the moment each lane finishes.
	It recovers by lane: a lane whose own run did not finish (its running
	marker) runs again, and a lane whose outputs moved runs again. Every
	other lane replays, whatever became of the build around it.

The entry script used to read one `force` for both: after an unfinished
run it switched the fingerprint off and, with the same word, every lane's
replay. A build that failed in its last lane then ran every lane again.
On 2026-12-02 a staging build failed in the npc lane; the next run, with
one Go fix and seven finished lanes on record, spent 533 s running those
seven again before it reached the lane that had failed (#5087).

Only SRO_FORCE_RESOURCE_BUILD=1 forces the lanes.

===========================================================================
*/

// Rebuild everything, whatever is recorded.
export const FORCE_ENV = "SRO_FORCE_RESOURCE_BUILD";
// "0" runs every lane and records none.
export const LANE_MEMO_ENV = "SRO_LANE_MEMO";
const ENV_ON = "1";
const ENV_OFF = "0";

/*
================
resourceBuildPosture

From the environment and whether the last resource build was left
unfinished: trustFingerprint, whether the whole build may be skipped on a
matching fingerprint, and laneMemo, the lane memo's options (undefined
when it is switched off). An unfinished run costs the fingerprint and
nothing else.
================
*/
export function resourceBuildPosture( env, unfinished ) {
	const forced = env[FORCE_ENV] === ENV_ON;
	return {
		trustFingerprint: !forced && !unfinished,
		laneMemo: env[LANE_MEMO_ENV] === ENV_OFF ? undefined : { force: forced }
	};
}
