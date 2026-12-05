/*
===========================================================================

frame-budget.test.mjs - the CPU frame budget a benchmark row must meet

The figures come from synthetic windows with known answers, so a change to
a percentile, the missed-presentation rule or the verdict shows here
without a browser.

===========================================================================
*/
import test from "node:test";
import assert from "node:assert/strict";
import { budgetFailures, cpuFrameStats, parseBudget } from "../../tools/perf/core/frame-budget.mjs";

// The display period of a 240 Hz frame limit, in ms.
const PERIOD_240 = 1000 / 240;
// The definition of done for 240 Hz: mean, p95, p99 CPU ms.
const DONE_240 = [ "3", "3.5", "4" ];

/*
================
frames

count CPU frame times of ms each, with tail appended (the slow frames).
================
*/
function frames( count, ms, tail = [] ) {
	return [ ...Array( count ).fill( ms ), ...tail ];
}

test("CPU frame figures are the mean and nearest-rank percentiles of the main thread's time", () => {
	// 100 frames: 1..100 ms, so each percentile names a known frame.
	const cpu = Array.from( { length: 100 }, ( _, i ) => i + 1 );
	const stats = cpuFrameStats( cpu, frames( 100, PERIOD_240 ), 240 );
	assert.equal( stats.cpuMean, 50.5 );
	assert.equal( stats.cpuP50, 50 );
	assert.equal( stats.cpuP95, 95 );
	assert.equal( stats.cpuP99, 99 );
	assert.equal( stats.cpuMax, 100 );
	assert.equal( stats.missedShare, 0 );
	// A window without probe rows has no CPU figures, which a budget fails.
	const blank = cpuFrameStats( [], frames( 10, PERIOD_240 ), 240 );
	assert.ok( Number.isNaN( blank.cpuMean ) && Number.isNaN( blank.cpuP99 ) );
	assert.equal( blank.missedShare, 0 );
});

test("an interval past one and a half display periods missed a presentation", () => {
	// 98 on time, one a period and a half (not missed), one two periods.
	const intervals = frames( 98, PERIOD_240, [ PERIOD_240 * 1.5, PERIOD_240 * 2 ] );
	assert.equal( cpuFrameStats( frames( 100, 1 ), intervals, 240 ).missedShare, .01 );
	// Without a frame limit the median interval is the display's period.
	assert.equal( cpuFrameStats( frames( 100, 1 ), intervals ).missedShare, .01 );
	// A 120 Hz limit makes the same two-period interval on time.
	assert.equal( cpuFrameStats( frames( 100, 1 ), intervals, 120 ).missedShare, 0 );
});

test("the budget fails each figure past it, and a figure not measured", () => {
	const budget = parseBudget( DONE_240, .01 );
	const met = { name: "still", cpuMean: 2.5, cpuP95: 3.4, cpuP99: 4, missedShare: .01 };
	const slow = { name: "crowd", cpuMean: 3.2, cpuP95: 3.4, cpuP99: 5.5, missedShare: .02 };
	assert.deepEqual( budgetFailures( [ met ], budget ), [] );
	assert.deepEqual( budgetFailures( [ met, slow ], budget ), [
		"crowd: cpuMean 3.200 > 3",
		"crowd: cpuP99 5.500 > 4",
		"crowd: missedShare 0.020 > 0.01"
	] );
	assert.deepEqual( budgetFailures( [ { name: "blank" } ], parseBudget( DONE_240, 0 ) ), [
		"blank: cpuMean not measured",
		"blank: cpuP95 not measured",
		"blank: cpuP99 not measured"
	] );
});

test("a budget needs all three CPU figures, each positive; none given is no budget", () => {
	assert.equal( parseBudget( [], 0 ), null );
	assert.deepEqual( parseBudget( [], .01 ), {
		missedShare: .01,
		p99: Infinity,
		minFps: 0,
		cpuMean: Infinity,
		cpuP95: Infinity,
		cpuP99: Infinity
	} );
	assert.throws( () => parseBudget( [ "3", "3.5" ], 0 ), /mean,p95,p99/ );
	assert.throws( () => parseBudget( [ "3", "x", "4" ], 0 ), /positive/ );
});

test("a row counts its slow frames, intervals past one 500 fps frame", () => {
	// 97 frames at 1.9 ms, one exactly 2 ms (not slow), two past it.
	const intervals = frames( 97, 1.9, [ 2, 2.1, 9 ] );
	assert.equal( cpuFrameStats( frames( 100, 1 ), intervals ).slowFrames, 2 );
});

test("a budget can cap the frame-interval p99 and floor the frame rate", () => {
	const budget = parseBudget( [], 0, { frameP99: 2, minFps: 500 } );
	const met = { name: "field", fps: 510, p99: 1.9, missedShare: 0 };
	const slow = { name: "crowd", fps: 420, p99: 3.4, missedShare: 0 };
	assert.deepEqual( budgetFailures( [ met ], budget ), [] );
	assert.deepEqual( budgetFailures( [ met, slow ], budget ), [ "crowd: fps 420.0 < 500", "crowd: p99 3.400 > 2" ] );
	// Either limit alone is a budget; neither is none.
	assert.ok( parseBudget( [], 0, { frameP99: 2 } ) );
	assert.ok( parseBudget( [], 0, { minFps: 500 } ) );
	assert.equal( parseBudget( [], 0, {} ), null );
});
