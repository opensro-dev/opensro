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

const CPU_BUDGET_SHARE = .72;
const RECOVERY_SHARE = .55;
const OPTIONAL_WORK_SHARE = .1;
const MAX_LEVEL = 2;
// RAF timestamps wobble by up to a tenth of a millisecond around vsync. Four
// phases share no factor with the 15 refreshes of OVERLOADED_GAPS, so every
// gap length meets every phase.
const JITTER_MS = [ -.1, .05, .1, -.05 ];

// Measured rates carry the jitter: they match the display within 1%.
const RATE_TOLERANCE = .01;
// Refreshes between callbacks of a loop drawing ~10 ms frames at 240 Hz,
// the spread of the 2026-12-05 trace (1 to 4 refreshes apart).
const OVERLOADED_GAPS = [ 1, 3, 2, 3, 4, 2 ];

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
createDisplay

A synthetic display whose RAF callbacks arrive `gaps` refreshes apart, in
turn. Each callback reaches frame-work's display hook and draws a frame
costing `cpuMs`; a hidden run breaks the chain as a background tab does.
================
*/
function createDisplay( work, hz, start = 0 ) {
	let refresh = 0, callback = 0;
	const at = () => start + refresh * 1000 / hz + JITTER_MS[refresh % JITTER_MS.length];
	return {
		run( { ms, gaps = [ 1 ], cpuMs = 0, visible = true } ) {
			const end = at() + ms;
			while ( at() < end ) {
				refresh += gaps[callback++ % gaps.length];
				work.display( at(), visible );
				work.begin( at(), visible );
				work.recordCpu( cpuMs );
			}
		},
		now: at
	};
}

test("9 ms frames are overload at 240 Hz and headroom at 60 Hz", () => {
	const fast = createFrameWork(), fastDisplay = createDisplay( fast, 240 );
	fastDisplay.run( { ms: 1500, gaps: OVERLOADED_GAPS, cpuMs: 9 } );
	assertRate( fast.stats().displayHz, 240 );
	assert.equal( fast.level(), 1 );

	const slow = createFrameWork(), slowDisplay = createDisplay( slow, 60 );
	slowDisplay.run( { ms: 10000, cpuMs: 9 } );
	assertRate( slow.stats().targetFps, 60 );
	assert.equal( slow.level(), 0 );
});

for ( const hz of [ 60, 120, 144, 240, 360 ] ) {
	test(`a ${hz} Hz display scales the CPU budget, recovery and optional allowance`, () => {
		const period = 1000 / hz;
		const work = createFrameWork(), display = createDisplay( work, hz );
		display.run( { ms: 500, cpuMs: period * .3 } );
		const stats = work.stats();
		assertRate( stats.targetFps, hz );
		assertRate( stats.cpuBudgetMs, period * CPU_BUDGET_SHARE );
		assertRate( stats.optionalLimitMs, period * OPTIONAL_WORK_SHARE );
		// Between recovery and budget: neither reduces nor restores.
		display.run( { ms: 3000, cpuMs: period * (CPU_BUDGET_SHARE + RECOVERY_SHARE) / 2 } );
		assert.equal( work.level(), 0 );
		display.run( { ms: 1100, cpuMs: period * .8 } );
		assert.equal( work.level(), 1 );
		display.run( { ms: 5100, cpuMs: period * .5 } );
		assert.equal( work.level(), 0 );
	});
}

for ( const limit of [ 60, 120, 240, 0 ] ) {
	test(`a ${limit || "uncapped"} FPS limit on a 360 Hz display sets the target`, () => {
		const work = createFrameWork(), display = createDisplay( work, 360 );
		work.setFrameLimit( limit );
		display.run( { ms: 500 } );
		assertRate( work.stats().targetFps, limit || 360 );
	});
}

test("a limit faster than the display keeps the display's period", () => {
	const work = createFrameWork(), display = createDisplay( work, 60 );
	work.setFrameLimit( 240 );
	display.run( { ms: 500 } );
	assertRate( work.stats().targetFps, 60 );
});

test("sustained overload past the resettle time never lengthens the display cadence", () => {
	const work = createFrameWork(), display = createDisplay( work, 240 );
	display.run( { ms: 500 } );
	assertRate( work.stats().displayHz, 240 );
	// Missing every other refresh for 15 s: 8.33 ms gaps, as a 120 Hz display
	// would give, but the frame's own work fills each one.
	display.run( { ms: 15000, cpuMs: 6 } );
	display.run( { ms: 0 } );
	const twoApart = createDisplay( work, 120, display.now() );
	twoApart.run( { ms: 15000, cpuMs: 6 } );
	assertRate( work.stats().displayHz, 240 );
	assertRate( work.stats().callbackHz, 120 );
	assert.equal( work.stats().cadenceValidated, true );
	assert.equal( work.level(), MAX_LEVEL );
	// Three refreshes apart for another 15 s.
	const threeApart = createDisplay( work, 80, twoApart.now() );
	threeApart.run( { ms: 15000, cpuMs: 10 } );
	assertRate( work.stats().displayHz, 240 );
	assertRate( work.stats().targetFps, 240 );
});

test("an overloaded 60 Hz start never reads as 30 Hz", () => {
	const work = createFrameWork(), display = createDisplay( work, 30 );
	// Every frame takes 20 ms on a 60 Hz display: callbacks 33 ms apart.
	display.run( { ms: 15000, cpuMs: 20 } );
	assertRate( work.stats().displayHz, 60 );
	assert.equal( work.stats().cadenceValidated, false );
});

test("a slower monitor proves itself whenever the loop idles", () => {
	const idle = createFrameWork(), before = createDisplay( idle, 240 );
	before.run( { ms: 500 } );
	const after = createDisplay( idle, 60, before.now() );
	after.run( { ms: 9000 } );
	assertRate( idle.stats().displayHz, 240 );
	after.run( { ms: 3000 } );
	assertRate( idle.stats().displayHz, 60 );
	// Under load too: a 9 ms frame still leaves 7.7 ms of every 60 Hz refresh.
	const busy = createFrameWork(), busyBefore = createDisplay( busy, 240 );
	busyBefore.run( { ms: 500 } );
	const busyAfter = createDisplay( busy, 60, busyBefore.now() );
	busyAfter.run( { ms: 12000, cpuMs: 9 } );
	assertRate( busy.stats().displayHz, 60 );
	// Until the move settled, 9 ms overloaded the 240 Hz budget; at 60 Hz it
	// is under the recovery share, so detail returns a level per 5 s.
	busyAfter.run( { ms: 10500, cpuMs: 9 } );
	assert.equal( busy.level(), 0 );
});

test("hidden-tab gaps neither reduce detail nor read as a refresh rate", () => {
	const work = createFrameWork(), display = createDisplay( work, 240 );
	display.run( { ms: 500 } );
	for ( let gap = 0; gap < 40; gap++ ) {
		display.run( { ms: 1000, cpuMs: 20, visible: false } );
		display.run( { ms: 4 * 1000 / 240, cpuMs: 20 } );
	}
	assert.equal( work.level(), 0 );
	assertRate( work.stats().displayHz, 240 );
});

test("optional work stays inside the frame's CPU budget and mandatory reserve", () => {
	let now = 0;
	const work = createFrameWork( () => now );
	const display = createDisplay( work, 60 );
	// Frames whose mandatory work costs 5 ms.
	display.run( { ms: 3000, cpuMs: 5 } );
	work.begin( display.now() + 1000 / 60, true );
	const { cpuBudgetMs, optionalLimitMs } = work.stats();
	assert.ok( Math.abs( work.remaining() - optionalLimitMs ) < 1e-9 );
	work.spend( 1 );
	assert.ok( Math.abs( work.remaining() - (optionalLimitMs - 1) ) < 1e-9 );
	// Late in the frame the budget, not the allowance, is the bound.
	now = cpuBudgetMs - .25;
	assert.ok( Math.abs( work.remaining() - .25 ) < 1e-9 );
	now = cpuBudgetMs;
	assert.equal( work.remaining(), 0 );
	// At 240 Hz a 10 ms mandatory frame leaves nothing to admit.
	const fast = createFrameWork( () => 0 ), fastDisplay = createDisplay( fast, 240 );
	fastDisplay.run( { ms: 3000, gaps: OVERLOADED_GAPS, cpuMs: 10 } );
	fast.begin( fastDisplay.now() + 12.5, true );
	assert.equal( fast.remaining(), 0 );
	assert.equal( fast.stats().optionalSpentMs, 0 );
});

test("a new frame limit restarts the overload observation", () => {
	const work = createFrameWork(), display = createDisplay( work, 60 );
	display.run( { ms: 900, cpuMs: 20 } );
	work.setFrameLimit( 120 );
	display.run( { ms: 300, cpuMs: 20 } );
	assert.equal( work.level(), 0 );
	display.run( { ms: 800, cpuMs: 20 } );
	assert.equal( work.level(), 1 );
});
