/*
===========================================================================

cacheSweep.mjs - the build caches are swept once a day, not once a build

A build cache drops what no build has used for fourteen days
(cacheRetention.mjs). Finding those entries means reading every record of
the shared action store and looking at every object in it, and the full
build did that as its last step, every time: 31 s and 55 s in the staging
builds of 2026-12-02 and 12-03, each to report "dropped 0 record(s) and 0
object(s)". An entry becomes removable once in fourteen days; asking
after every build asks hundreds of times for one answer.

dailySweep runs a sweep when the last one is a day old and says so when
it is not. The guarantee the per-build sweep gave stands, a day later at
most: an idle entry goes within fifteen days instead of fourteen, and a
cache never grows past what two weeks and a day of builds used. The
marker lives in the build state beside the generated tree; a tree that
has never swept sweeps on its first build.

===========================================================================
*/
import { stat, utimes } from "node:fs/promises";
import { buildStatePath } from "../../lib/generatedRoot.mjs";
import { writeStateFile } from "./stateFile.mjs";

// The marker of the last sweep, in the build state (state-layout.json).
const SWEEP_MARKER = "cache-sweep.json";
const HOUR_MS = 60 * 60 * 1000;
const MS_PER_SECOND = 1000;
// How old the last sweep must be before the next one runs.
const SWEEP_INTERVAL_MS = 24 * HOUR_MS;

/*
================
dailySweep

Runs sweep and marks it, unless the marker says one ran within the
interval; then nothing is read and the line says when the next is due.
options are { marker, now, log }, for tests. Returns the sweep's result,
or { skipped: true }. A sweep that throws leaves the marker as it was.
================
*/
export async function dailySweep( sweep, options = {} ) {
	const { marker = buildStatePath( SWEEP_MARKER ), now = Date.now(), log = console.log } = options;
	const last = await stat( marker ).catch( () => null );
	const age = last ? now - last.mtimeMs : SWEEP_INTERVAL_MS;
	if ( age >= 0 && age < SWEEP_INTERVAL_MS ) {
		const due = Math.ceil( (SWEEP_INTERVAL_MS - age) / HOUR_MS );
		log( `build caches: swept ${Math.floor( age / HOUR_MS )} h ago, next sweep in ${due} h (once a day)` );
		return { skipped: true };
	}
	const swept = await sweep();
	await writeStateFile( marker, `${JSON.stringify( { sweptAt: new Date( now ).toISOString() } )}\n` );
	// The marker's time is the sweep's, not the moment the file landed.
	await utimes( marker, now / MS_PER_SECOND, now / MS_PER_SECOND );
	return swept;
}
