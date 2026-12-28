/*
===========================================================================

frame-work.test.mjs - the presentation budget follows the display and limit

Runs the shipping frame-work owner against synthetic RAF clocks: the display
cadence is validated from callback spacing, overload and recovery scale with
the target period, and optional work stays inside the frame's CPU budget.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
const { createFrameWork } = await import( "../../src/engine/runtime/frame-work.ts" );

const MS_PER_SECOND = 1000;
// frame-work.ts's policy, as shares of the target period.
const CPU_BUDGET_SHARE = .72;
const RECOVERY_SHARE = .55;
const OPTIONAL_WORK_SHARE = .1;
const MAX_LEVEL = 2;
// Display rates and the frame-work default before a cadence is validated.
const HZ_30 = 30;
const HZ_60 = 60;
const HZ_80 = 80;
const HZ_120 = 120;
const HZ_144 = 144;
const HZ_240 = 240;
const HZ_360 = 360;
// Callbacks of a 240 Hz display a 60 FPS limit admits: one in four.
const PACED_ADMIT_EVERY = HZ_240 / HZ_60;
const DISPLAY_RATES = [ HZ_60, HZ_120, HZ_144, HZ_240, HZ_360 ];
const FRAME_LIMITS = [ HZ_60, HZ_120, HZ_240, 0 ];
// RAF timestamps wobble by up to a tenth of a millisecond around vsync. Four
// phases share no factor with the 15 refreshes of OVERLOADED_GAPS, so every
// gap length meets every phase.
const JITTER_MS = [ -.1, .05, .1, -.05 ];
// Measured rates carry the jitter: they match the display within 1%.
const RATE_TOLERANCE = .01;
const EXACT_TOLERANCE = 1e-9;
// Refreshes between callbacks of a loop drawing ~10 ms frames at 240 Hz,
// the spread of the 2026-12-05 trace (1 to 4 refreshes apart).
const OVERLOADED_GAPS = [ 1, 3, 2, 3, 4, 2 ];
// The acceptance frame: headroom at 60 Hz, an overload at 240 Hz.
const ACCEPTANCE_CPU_MS = 9;
// Frame costs as shares of the period: light, between recovery and budget,
// over budget, under recovery.
const LIGHT_SHARE = .3;
const MIDDLE_SHARE = (CPU_BUDGET_SHARE + RECOVERY_SHARE) / 2;
const OVER_SHARE = .8;
const UNDER_SHARE = .5;
// Run lengths: enough to validate a cadence, to reduce once (frame-work's
// 1 s), to restore once (5 s), to pass the 10 s resettle, and in between.
const SETTLE_MS = 500;
const REDUCE_MS = 1100;
const RESTORE_MS = 5100;
const ACCEPTANCE_MS = 1500;
const STEADY_MS = 3000;
const BEFORE_RESETTLE_MS = 9000;
const PAST_RESETTLE_MS = 12000;
const SUSTAINED_MS = 15000;
const LONG_STEADY_MS = 10000;
const TWO_RESTORES_MS = 10500;
// Frame costs that fill two and three 240 Hz refreshes, and a 60 Hz overload.
const TWO_REFRESH_CPU_MS = 6;
const THREE_REFRESH_CPU_MS = 10;
const OVERLOAD_CPU_MS = 20;
// A hidden tab's background stretch and the visible refreshes between them.
const HIDDEN_MS = 1000;
const VISIBLE_REFRESHES = 4;
const HIDDEN_GAPS = 40;
// The mandatory frame the optional-work test runs, and its late margin.
const MANDATORY_CPU_MS = 5;
const OPTIONAL_UNIT_MS = 1;
const LATE_MARGIN_MS = .25;
const OVERLOADED_GAP_MS = 12.5;
// A frame limit change partway through an overload, and the rest of it.
const BEFORE_LIMIT_MS = 900;
const AFTER_LIMIT_MS = 300;
const REST_MS = 800;
// The suspension test's clock: work, the await's end, more work, next frame.
const WORK_BEFORE_AWAIT_MS = 3;
const AWAIT_END_MS = 9;
const WORK_AFTER_AWAIT_MS = 10;
const NEXT_FRAME_MS = 16;

/*
================
assertRate
================
*/
function assertRate( actual, expected ) {
	assert.ok( Math.abs( actual - expected ) <= expected * RATE_TOLERANCE, `${actual} against ${expected}` );
}

/*
================
assertNear
================
*/
function assertNear( actual, expected ) {
	assert.ok( Math.abs( actual - expected ) < EXACT_TOLERANCE, `${actual} against ${expected}` );
}

/*
================
createDisplay

A synthetic display whose RAF callbacks arrive `gaps` refreshes apart, in
turn. Each callback reaches frame-work's display hook; one in `admitEvery`
draws a frame costing `cpuMs`, as runtime.ts draws only the callbacks
frame pacing admits. A hidden run breaks the chain as a background tab does.
================
*/
function createDisplay( work, hz, start = 0 ) {
	let refresh = 0, callback = 0;
	const at = () => start + refresh * MS_PER_SECOND / hz + JITTER_MS[refresh % JITTER_MS.length];
	return {
		run( { ms, gaps = [ 1 ], cpuMs = 0, visible = true, admitEvery = 1 } ) {
			const end = at() + ms;
			while ( at() < end ) {
				refresh += gaps[callback++ % gaps.length];
				work.display( at(), visible );
				if ( callback % admitEvery !== 0 ) continue;
				work.begin( at(), visible );
				work.recordCpu( cpuMs );
			}
		},
		now: at
	};
}

test("9 ms frames are overload at 240 Hz and headroom at 60 Hz", () => {
	const fast = createFrameWork(), fastDisplay = createDisplay( fast, HZ_240 );
	fastDisplay.run( { ms: ACCEPTANCE_MS, gaps: OVERLOADED_GAPS, cpuMs: ACCEPTANCE_CPU_MS } );
	assertRate( fast.stats().displayHz, HZ_240 );
	assert.equal( fast.level(), 1 );

	const slow = createFrameWork(), slowDisplay = createDisplay( slow, HZ_60 );
	slowDisplay.run( { ms: LONG_STEADY_MS, cpuMs: ACCEPTANCE_CPU_MS } );
	assertRate( slow.stats().targetFps, HZ_60 );
	assert.equal( slow.level(), 0 );
});

for ( const hz of DISPLAY_RATES ) {
	test(`a ${hz} Hz display scales the CPU budget, recovery and optional allowance`, () => {
		const period = MS_PER_SECOND / hz;
		const work = createFrameWork(), display = createDisplay( work, hz );
		display.run( { ms: SETTLE_MS, cpuMs: period * LIGHT_SHARE } );
		const stats = work.stats();
		assertRate( stats.targetFps, hz );
		assertRate( stats.cpuBudgetMs, period * CPU_BUDGET_SHARE );
		assertRate( stats.optionalLimitMs, period * OPTIONAL_WORK_SHARE );
		// Between recovery and budget: neither reduces nor restores.
		display.run( { ms: STEADY_MS, cpuMs: period * MIDDLE_SHARE } );
		assert.equal( work.level(), 0 );
		display.run( { ms: REDUCE_MS, cpuMs: period * OVER_SHARE } );
		assert.equal( work.level(), 1 );
		display.run( { ms: RESTORE_MS, cpuMs: period * UNDER_SHARE } );
		assert.equal( work.level(), 0 );
	});
}

for ( const limit of FRAME_LIMITS ) {
	test(`a ${limit || "uncapped"} FPS limit on a 360 Hz display sets the target`, () => {
		const work = createFrameWork(), display = createDisplay( work, HZ_360 );
		work.setFrameLimit( limit );
		display.run( { ms: SETTLE_MS } );
		assertRate( work.stats().targetFps, limit || HZ_360 );
	});
}

test("a 60 FPS limit on a 240 Hz display keeps the cadence from callbacks pacing skips", () => {
	const work = createFrameWork(), display = createDisplay( work, HZ_240 );
	work.setFrameLimit( HZ_60 );
	display.run( { ms: LONG_STEADY_MS, cpuMs: ACCEPTANCE_CPU_MS, admitEvery: PACED_ADMIT_EVERY } );
	const stats = work.stats();
	assertRate( stats.displayHz, HZ_240 );
	assertRate( stats.targetFps, HZ_60 );
	// 9 ms fits a 60 FPS frame's budget, though not a 240 Hz refresh's.
	assert.equal( work.level(), 0 );
});

test("a limit faster than the display keeps the display's period", () => {
	const work = createFrameWork(), display = createDisplay( work, HZ_60 );
	work.setFrameLimit( HZ_240 );
	display.run( { ms: SETTLE_MS } );
	assertRate( work.stats().targetFps, HZ_60 );
});

test("sustained overload past the resettle time never lengthens the display cadence", () => {
	const work = createFrameWork(), display = createDisplay( work, HZ_240 );
	display.run( { ms: SETTLE_MS } );
	assertRate( work.stats().displayHz, HZ_240 );
	// Missing every other refresh for 15 s: 8.33 ms gaps, as a 120 Hz display
	// would give, but the frame's own work fills each one.
	const twoApart = createDisplay( work, HZ_120, display.now() );
	twoApart.run( { ms: SUSTAINED_MS, cpuMs: TWO_REFRESH_CPU_MS } );
	assertRate( work.stats().displayHz, HZ_240 );
	assertRate( work.stats().callbackHz, HZ_120 );
	assert.equal( work.stats().cadenceValidated, true );
	assert.equal( work.level(), MAX_LEVEL );
	// Three refreshes apart for another 15 s.
	const threeApart = createDisplay( work, HZ_80, twoApart.now() );
	threeApart.run( { ms: SUSTAINED_MS, cpuMs: THREE_REFRESH_CPU_MS } );
	assertRate( work.stats().displayHz, HZ_240 );
	assertRate( work.stats().targetFps, HZ_240 );
});

test("an overloaded 60 Hz start never reads as 30 Hz", () => {
	const work = createFrameWork(), display = createDisplay( work, HZ_30 );
	// Every frame takes 20 ms on a 60 Hz display: callbacks 33 ms apart.
	display.run( { ms: SUSTAINED_MS, cpuMs: OVERLOAD_CPU_MS } );
	assertRate( work.stats().displayHz, HZ_60 );
	assert.equal( work.stats().cadenceValidated, false );
});

test("a slower monitor proves itself whenever the loop idles", () => {
	const idle = createFrameWork(), before = createDisplay( idle, HZ_240 );
	before.run( { ms: SETTLE_MS } );
	const after = createDisplay( idle, HZ_60, before.now() );
	after.run( { ms: BEFORE_RESETTLE_MS } );
	assertRate( idle.stats().displayHz, HZ_240 );
	after.run( { ms: STEADY_MS } );
	assertRate( idle.stats().displayHz, HZ_60 );
	// Under load too: a 9 ms frame still leaves 7.7 ms of every 60 Hz refresh.
	const busy = createFrameWork(), busyBefore = createDisplay( busy, HZ_240 );
	busyBefore.run( { ms: SETTLE_MS } );
	const busyAfter = createDisplay( busy, HZ_60, busyBefore.now() );
	busyAfter.run( { ms: PAST_RESETTLE_MS, cpuMs: ACCEPTANCE_CPU_MS } );
	assertRate( busy.stats().displayHz, HZ_60 );
	// Until the move settled, 9 ms overloaded the 240 Hz budget; at 60 Hz it
	// is under the recovery share, so detail returns a level per 5 s.
	busyAfter.run( { ms: TWO_RESTORES_MS, cpuMs: ACCEPTANCE_CPU_MS } );
	assert.equal( busy.level(), 0 );
});

test("hidden-tab gaps neither reduce detail nor read as a refresh rate", () => {
	const work = createFrameWork(), display = createDisplay( work, HZ_240 );
	display.run( { ms: SETTLE_MS } );
	for ( let gap = 0; gap < HIDDEN_GAPS; gap++ ) {
		display.run( { ms: HIDDEN_MS, cpuMs: OVERLOAD_CPU_MS, visible: false } );
		display.run( { ms: VISIBLE_REFRESHES * MS_PER_SECOND / HZ_240, cpuMs: OVERLOAD_CPU_MS } );
	}
	assert.equal( work.level(), 0 );
	assertRate( work.stats().displayHz, HZ_240 );
});

test("optional work stays inside the frame's CPU budget and mandatory reserve", () => {
	let now = 0;
	const work = createFrameWork( () => now );
	const display = createDisplay( work, HZ_60 );
	display.run( { ms: STEADY_MS, cpuMs: MANDATORY_CPU_MS } );
	work.begin( display.now() + MS_PER_SECOND / HZ_60, true );
	const { cpuBudgetMs, optionalLimitMs } = work.stats();
	assertNear( work.remaining(), optionalLimitMs );
	work.spend( OPTIONAL_UNIT_MS );
	assertNear( work.remaining(), optionalLimitMs - OPTIONAL_UNIT_MS );
	// Late in the frame the budget, not the allowance, is the bound.
	now = cpuBudgetMs - LATE_MARGIN_MS;
	assertNear( work.remaining(), LATE_MARGIN_MS );
	now = cpuBudgetMs;
	assert.equal( work.remaining(), 0 );
	// At 240 Hz a 10 ms mandatory frame leaves nothing to admit.
	const fast = createFrameWork( () => 0 ), fastDisplay = createDisplay( fast, HZ_240 );
	fastDisplay.run( { ms: STEADY_MS, gaps: OVERLOADED_GAPS, cpuMs: THREE_REFRESH_CPU_MS } );
	fast.begin( fastDisplay.now() + OVERLOADED_GAP_MS, true );
	assert.equal( fast.remaining(), 0 );
	assert.equal( fast.stats().optionalSpentMs, 0 );
});

test("a new frame limit restarts the overload observation", () => {
	const work = createFrameWork(), display = createDisplay( work, HZ_60 );
	display.run( { ms: BEFORE_LIMIT_MS, cpuMs: OVERLOAD_CPU_MS } );
	work.setFrameLimit( HZ_120 );
	display.run( { ms: AFTER_LIMIT_MS, cpuMs: OVERLOAD_CPU_MS } );
	assert.equal( work.level(), 0 );
	display.run( { ms: REST_MS, cpuMs: OVERLOAD_CPU_MS } );
	assert.equal( work.level(), 1 );
});

test("an awaited span inside the frame is not frame CPU time", () => {
	let now = 0;
	const work = createFrameWork( () => now );
	work.begin( 0, true );
	now = WORK_BEFORE_AWAIT_MS;
	work.suspend();
	now = AWAIT_END_MS;
	assert.equal( work.cpuMs(), WORK_BEFORE_AWAIT_MS );
	work.resume();
	now = WORK_AFTER_AWAIT_MS;
	const worked = WORK_BEFORE_AWAIT_MS + WORK_AFTER_AWAIT_MS - AWAIT_END_MS;
	assert.equal( work.cpuMs(), worked );
	work.resume();
	assert.equal( work.cpuMs(), worked, "a resume without a suspend changes nothing" );
	work.begin( NEXT_FRAME_MS, true );
	assert.equal( work.cpuMs(), 0, "begin forgets the last frame's suspension" );
});

/*
================
levelBehindGpu

The detail level after a loop on a 120 Hz display draws every third
refresh, the other two held for the GPU or simply missed.
================
*/
function levelBehindGpu( cpuMs, held ) {
	const work = createFrameWork( () => 0 ), refresh = MS_PER_SECOND / HZ_120;
	for ( let i = 0; i * refresh < STEADY_MS; i++ ) {
		work.display( i * refresh, true );
		if ( i % 3 ) {
			if ( held ) work.hold();
			continue;
		}
		work.begin( i * refresh, true );
		work.recordCpu( cpuMs );
	}
	return work.level();
}

test("a wait for the GPU is not read as CPU overload", () => {
	// 10 ms overruns one 120 Hz refresh and is headroom in the three it had.
	assert.equal( levelBehindGpu( THREE_REFRESH_CPU_MS, true ), 0 );
	assert.equal( levelBehindGpu( THREE_REFRESH_CPU_MS, false ), MAX_LEVEL );
	assert.equal( levelBehindGpu( OVERLOAD_CPU_MS, true ), MAX_LEVEL, "a CPU that fills the wait is overloaded" );
});
