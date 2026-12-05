/*
===========================================================================

frame-budget.mjs - the CPU frame budget a benchmark row must meet

A frame-rate number alone hides the frames that miss. This module turns a
measured window into the figures the 240 Hz definition of done names
(fullplan P0.4): the main thread's CPU time per frame as mean, p50, p95,
p99 and maximum, and the share of frames that missed at least one
presentation opportunity. It then judges rows against a budget, so a run
fails on a regression instead of printing it.

A missed opportunity is an interval longer than MISSED_INTERVAL_FACTOR
display periods. The display period is the frame limit's when one is set,
else the window's median interval (the display's own cadence when the
page is paced).

===========================================================================
*/

// An interval this many display periods long missed at least one
// presentation opportunity (1.5: past half a period late).
const MISSED_INTERVAL_FACTOR = 1.5;
// The percentiles a row reports.
const P50 = .5;
const P95 = .95;
const P99 = .99;
// Milliseconds in a second.
const MS_PER_SECOND = 1000;
// The budget's figures, in the order --cpu-budget lists them.
const BUDGET_FIELDS = [ "cpuMean", "cpuP95", "cpuP99" ];

/*
================
quantile

The q-quantile of an ascending list (nearest rank, as measure() does).
================
*/
function quantile( sorted, q ) {
	return sorted[Math.floor( (sorted.length - 1) * q )];
}

/*
================
cpuFrameStats

The main thread's CPU ms per frame (cpu, one entry a frame) as mean and
percentiles, and the share of intervals (ms between presented frames)
that missed a presentation opportunity. frameLimit, when positive, fixes
the display period; otherwise the median interval is the period. A
window without probe rows has no CPU figures (NaN): the budget reports
them as not measured.
================
*/
export function cpuFrameStats( cpu, intervals, frameLimit = 0 ) {
	const sorted = [ ...cpu ].sort( ( a, b ) => a - b );
	const byInterval = [ ...intervals ].sort( ( a, b ) => a - b );
	const period = frameLimit > 0 ? MS_PER_SECOND / frameLimit : quantile( byInterval, P50 ) ?? 0;
	let missed = 0;
	for ( const interval of intervals ) {
		if ( interval > period * MISSED_INTERVAL_FACTOR ) missed++;
	}
	return {
		cpuMean: sorted.length ? sorted.reduce( ( sum, ms ) => sum + ms, 0 ) / sorted.length : NaN,
		cpuP50: quantile( sorted, P50 ) ?? NaN,
		cpuP95: quantile( sorted, P95 ) ?? NaN,
		cpuP99: quantile( sorted, P99 ) ?? NaN,
		cpuMax: sorted.at( -1 ) ?? NaN,
		missedShare: intervals.length ? missed / intervals.length : 0
	};
}

/*
================
parseBudget

A --cpu-budget list ("3,3.5,4": mean, p95, p99 ms) and a missed-share
limit as one budget, or null when no figure is given.
================
*/
export function parseBudget( cpuBudget, missedBudget ) {
	if ( !cpuBudget.length && !(missedBudget > 0) ) return null;
	if ( cpuBudget.length && cpuBudget.length !== BUDGET_FIELDS.length ) {
		throw Error( "--cpu-budget takes mean,p95,p99 ms" );
	}
	const budget = { missedShare: missedBudget > 0 ? missedBudget : Infinity };
	BUDGET_FIELDS.forEach( ( field, i ) => {
		const value = cpuBudget.length ? Number( cpuBudget[i] ) : Infinity;
		if ( !(value > 0) ) throw Error( `--cpu-budget ${field} must be a positive number of ms` );
		budget[field] = value;
	} );
	return budget;
}

/*
================
budgetFailures

Every figure of every row past the budget, as "row: figure measured >
limit" lines; empty when all rows meet it. A figure the row lacks fails:
an unmeasured window never meets a budget.
================
*/
export function budgetFailures( rows, budget ) {
	const failures = [];
	for ( const row of rows ) {
		for ( const field of [ ...BUDGET_FIELDS, "missedShare" ] ) {
			if ( budget[field] === Infinity ) continue;
			if ( !Number.isFinite( row[field] ) ) {
				failures.push( `${row.name}: ${field} not measured` );
				continue;
			}
			if ( row[field] <= budget[field] ) continue;
			failures.push( `${row.name}: ${field} ${row[field].toFixed( 3 )} > ${budget[field]}` );
		}
	}
	return failures;
}

/*
================
poseWorkWindow

The pose work of one measurement window: the counters' growth from
before to after, and the pose age as the window ended. Null when either
reading is missing.
================
*/
export function poseWorkWindow( before, after ) {
	if ( !before || !after ) return null;
	return {
		held: after.held - before.held,
		deferred: after.deferred - before.deferred,
		mandatory: after.mandatory - before.mandatory,
		mandatoryMs: after.mandatoryMs - before.mandatoryMs,
		ageMaxMs: after.ageMaxMs,
		ageMeanMs: after.ageMeanMs
	};
}
