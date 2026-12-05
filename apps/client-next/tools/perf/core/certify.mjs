/*
===========================================================================

certify.mjs - the drag milestone's certification preset (fps-bench --certify)

The owner's drag milestone (2026-12-05) is fps-bench's own goal, 500 FPS
stable, in the field, Jangan and 32-peer crowd drag benchmarks. This module
owns what "certified" means: the frame rate every row must reach, its CPU
budget, its frame-interval p99, the scenarios a certification runs, and the
options it refuses because their overhead or cadence would change the
figures. frame-budget.mjs judges the rows against it.

===========================================================================
*/

// The milestone's frame rate: every certified row reaches it.
export const CERTIFY_FPS = 500;
const MS_PER_SECOND = 1000;
// A row's frame-interval p99 is at most one milestone frame (2 ms).
export const CERTIFY_FRAME_P99_MS = MS_PER_SECOND / CERTIFY_FPS;
// Main-thread CPU ms per frame (mean, p95, p99, as --cpu-budget): the PM
// review's shares of the frame (2.4, 2.8 and 3.2 ms of its 3.333 ms draft
// frame), kept at 500 FPS: 1.44, 1.68 and 1.92 ms.
const CPU_MEAN_SHARE = 0.72, CPU_P95_SHARE = 0.84, CPU_P99_SHARE = 0.96;
export const CERTIFY_CPU_BUDGET = [ CPU_MEAN_SHARE, CPU_P95_SHARE, CPU_P99_SHARE ]
	.map( share => String( share * CERTIFY_FRAME_P99_MS ) );
// A certification runs drag unless the command line names scenarios.
const CERTIFY_SCENARIOS = [ "drag" ];
// Options whose overhead (profilers, counters) or cadence (pacing, a frame
// limit) a certification run must not carry.
const REFUSED_OPTIONS = [
	"cpu",
	"heap",
	"trace",
	"gpuProcess",
	"counts",
	"spans",
	"paced",
	"memory",
	"gpuTime",
	"frameLimit"
];
const ERROR_PREFIX = "--certify runs uncapped without profilers; drop";

/*
================
applyCertification

Fills the milestone's budget and scenarios where the command line names
none; allScenarios is the default --only list, which a certification
narrows to drag. Throws on an option that would change the figures.
================
*/
export function applyCertification( options, allScenarios ) {
	const refused = REFUSED_OPTIONS.filter( name => options[name] );
	if ( refused.length ) throw Error( `${ERROR_PREFIX} ${refused.join( ", " )}` );
	if ( !options.cpuBudget.length ) options.cpuBudget = CERTIFY_CPU_BUDGET;
	if ( !options.frameP99 ) options.frameP99 = CERTIFY_FRAME_P99_MS;
	if ( options.only === allScenarios ) options.only = CERTIFY_SCENARIOS;
}
