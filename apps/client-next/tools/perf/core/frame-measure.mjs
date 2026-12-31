/*
===========================================================================

frame-measure.mjs - one timed window of frames and its statistics

measure opens a window on the page's frame probe (frame-probe.mjs), lets
a scenario drive its input for the window's length, and turns the frames
the probe kept into the row a benchmark prints: frame rate and interval
percentiles, main-thread and world time, the CPU budget figures
(frame-budget.mjs), long-frame incidents, per-frame counters and the
renderer's pose work. A combat window is then held to its workload: the
effects it claims must have been drawn.

===========================================================================
*/
import { cpuFrameStats, poseWorkWindow } from "./frame-budget.mjs";

const MS_PER_SECOND = 1000;
// A window drops its first frames' intervals and rows: they straddle the
// window's opening.
const WARMUP_FRAMES = 2;
// The interval percentiles a row reports.
const P50 = .5, P95 = .95, P99 = .99;
// Per-frame counter averages are rounded to this many decimals.
const COUNT_DECIMALS = 2;
// The share of a combat window's frames that must draw effect actors and
// live particles. A busy crowd recasts its imbues continuously (the PC's
// drag windows drew ~20 effect actors on average), so a lower share means
// the effects were not drawn, not that combat paused.
export const COMBAT_FRAME_SHARE = 0.9;

/*
================
openWindow

Clears the probe's kept frames and starts counting intervals.
================
*/
function openWindow( page ) {
	return page.evaluate( () => {
		globalThis.__benchRows.length = 0;
		globalThis.__benchMovement.length = 0;
		globalThis.__benchInputs.length = 0;
		globalThis.__benchLongFrames = { callbacks: 0, intervals: 0, frames: [] };
		globalThis.__benchIntervals = [];
		globalThis.__benchLoop = true;
		globalThis.__benchLastFrame = undefined;
	} );
}

/*
================
closeWindow

Stops counting and reads what the window kept, past its warm-up frames.
================
*/
function closeWindow( page ) {
	return page.evaluate( warmup => {
		globalThis.__benchLoop = false;
		return {
			intervals: globalThis.__benchIntervals.slice( warmup ),
			rows: globalThis.__benchRows.slice( warmup ),
			movement: globalThis.__benchMovement,
			inputs: globalThis.__benchInputs,
			longFrames: globalThis.__benchLongFrames,
			timeOriginMs: performance.timeOrigin,
			lastFrameMs: globalThis.__benchLastFrame
		};
	}, WARMUP_FRAMES );
}

/*
================
poseWorkOf

The renderer's pose work counters (characters.ts stats().poseWork), or
null when the page has no bench runtime or its renderer has none.
================
*/
function poseWorkOf( page ) {
	return page.evaluate( () => globalThis.__benchRuntime?.characterStats?.().poseWork ?? null );
}

/*
================
mean
================
*/
function mean( list ) {
	return list.reduce( ( a, b ) => a + b, 0 ) / Math.max( 1, list.length );
}

/*
================
quantile

The q-quantile of an ascending list (nearest rank).
================
*/
function quantile( sorted, q ) {
	return sorted[Math.floor( (sorted.length - 1) * q )];
}

/*
================
countTotals

Every counter summed over rows.
================
*/
function countTotals( rows ) {
	const totals = {};
	for ( const [, , counts] of rows ) {
		for ( const key in counts ) totals[key] = (totals[key] ?? 0) + counts[key];
	}
	return totals;
}

/*
================
perFrame

totals averaged over frames, rounded to COUNT_DECIMALS.
================
*/
function perFrame( totals, frames ) {
	const averages = {};
	for ( const key in totals ) {
		averages[key] = Number( (totals[key] / Math.max( 1, frames )).toFixed( COUNT_DECIMALS ) );
	}
	return averages;
}

/*
================
measure

Runs one scenario for ms while drive does its input, and returns its frame
statistics. The rAF loop records frame intervals; the frame probe records
main-thread frame and world time. windowMs is the page-clock span the
counted intervals cover. The CPU frame figures (frame-budget.mjs) take
frameLimit, the player's presentation limit (0 for none), as the display
period when one is set.
================
*/
export async function measure( page, name, ms, drive, frameLimit = 0, keepRows = false ) {
	await openWindow( page );
	const poseBefore = await poseWorkOf( page );
	const started = Date.now();
	await drive( () => Date.now() - started < ms );
	const poseWork = poseWorkWindow( poseBefore, await poseWorkOf( page ) );
	const { intervals, rows, movement, inputs, longFrames, timeOriginMs, lastFrameMs } = await closeWindow( page );
	const sorted = [ ...intervals ].sort( ( a, b ) => a - b ), cpu = rows.map( row => row[0] );
	// Rare incidents survive in the totals before the per-frame averages
	// round them away; the totals cover the retained rows, counted below.
	const totals = countTotals( rows );
	return {
		name,
		timeOriginMs,
		poseWork,
		frames: intervals.length,
		fps: MS_PER_SECOND / mean( intervals ),
		// The span the counted intervals cover (page performance.now() ms):
		// fps is frames over exactly this span.
		windowMs: { start: lastFrameMs - intervals.reduce( ( a, b ) => a + b, 0 ), end: lastFrameMs },
		p50: quantile( sorted, P50 ),
		p95: quantile( sorted, P95 ),
		p99: quantile( sorted, P99 ),
		max: sorted.at( -1 ),
		main: mean( cpu ),
		...cpuFrameStats( cpu, intervals, frameLimit ),
		world: mean( rows.map( row => row[1] ) ),
		// Incidents cover the full window even when average timings use the
		// frame tail.
		callbacksOver50Ms: longFrames.callbacks,
		intervalsOver50Ms: longFrames.intervals,
		longFrames: longFrames.frames,
		opening: longFrames.opening ?? null,
		movement,
		inputs,
		counts: perFrame( totals, rows.length ),
		countTotals: totals,
		countedFrames: rows.length,
		stageRows: keepRows ? rows : undefined,
		workload: workloadEvidence( rows, timeOriginMs )
	};
}

/*
================
emptySecond
================
*/
function emptySecond() {
	return { frames: 0, effectFrames: 0, particleFrames: 0 };
}

/*
================
workloadEvidence

Which counted frames drew the combat workload (an effect actor, a live
particle), in total and per second of the window, with the window's first
frame on the page and wall clocks. A window average says effects existed
somewhere in it; this says when, so a capture taken at a known wall time
can be matched to the frames around it.
================
*/
export function workloadEvidence( rows, timeOriginMs ) {
	const startPageMs = rows[0]?.[3] ?? 0, timeline = [];
	let effectFrames = 0, particleFrames = 0;
	for ( const [, , counts, at] of rows ) {
		const second = Math.max( 0, Math.floor( ((at ?? startPageMs) - startPageMs) / MS_PER_SECOND ) );
		const slot = timeline[second] ??= emptySecond();
		const effects = (counts["effect-actors"] ?? 0) > 0, particles = (counts.particles ?? 0) > 0;
		slot.frames++;
		slot.effectFrames += effects ? 1 : 0;
		slot.particleFrames += particles ? 1 : 0;
		effectFrames += effects ? 1 : 0;
		particleFrames += particles ? 1 : 0;
	}
	for ( let i = 0; i < timeline.length; i++ ) timeline[i] ??= emptySecond();
	return {
		startPageMs,
		startWallMs: timeOriginMs + startPageMs,
		frames: rows.length,
		effectFrames,
		particleFrames,
		timeline
	};
}

/*
================
verifyCombatWorkload

Refuses a combat window whose frames did not draw its workload: server
receipts prove casts were accepted, not that the client drew their effects.
================
*/
export function verifyCombatWorkload( workload, name ) {
	const need = Math.ceil( workload.frames * COMBAT_FRAME_SHARE );
	if ( workload.frames > 0 && workload.effectFrames >= need && workload.particleFrames >= need ) return;
	throw Error(
		`${name}: combat workload missing: effect actors in ${workload.effectFrames}, particles in ${workload.particleFrames} ` +
			`of ${workload.frames} frames (need ${need} each)`
	);
}
