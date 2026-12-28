/*
===========================================================================

frame-work.ts - the presentation budget: target rate, CPU overload
hysteresis and the shared optional-work allowance

One policy owns the frame budget. The effective target is the validated
display cadence, or the player's frame limit when that is slower (zero is
display-paced). The CPU budget, the recovery threshold and the optional
allowance are shares of that target's period, so a 9 ms frame is headroom
at 60 Hz and an overload at 240 Hz. A frame held back for the GPU had the
whole wait to work in, so its budget is a share of that instead.

The runtime supplies every visible RAF callback and each frame's measured
CPU time. This owner never changes saved graphics preferences or admits
gameplay events.

===========================================================================
*/
const MS_PER_SECOND = 1000;
// Assumed display cadence until a cadence has been validated.
const DEFAULT_PERIOD_MS = MS_PER_SECOND / 60;
// Shorter gaps are two callbacks in one refresh, not a refresh rate.
const MIN_PERIOD_MS = MS_PER_SECOND / 500;
// A display slower than this still gets a 30 Hz budget.
const MAX_PERIOD_MS = MS_PER_SECOND / 30;
// Gaps this close to a cadence are the same refresh: RAF timestamps wobble
// around vsync, and 144 against 165 Hz still differ by 0.88 ms.
const CADENCE_JITTER_MS = .5;
// A cadence is validated by this many matching gaps inside one window.
const CADENCE_CONFIRMATIONS = 3;
// Matching gaps must fall inside one window, so stale gaps never confirm.
const CADENCE_WINDOW_MS = 2000;
// A slower cadence also waits until the old one has not been seen for this
// long, so a monitor change is settled and not one stray idle stretch.
const CADENCE_RESETTLE_MS = 10000;
// Weight of the newest gap in the observed callback rate (diagnostics).
const CALLBACK_SMOOTHING = .1;
// CPU time a frame may use before it counts toward overload.
const CPU_BUDGET_SHARE = .72;
// A frame under this share counts toward restoring detail.
const RECOVERY_SHARE = .55;
// Optional work a frame may admit, inside the CPU budget, not on top of it.
const OPTIONAL_WORK_SHARE = .1;
// Weight of the newest frame in the mandatory-work reserve.
const MANDATORY_SMOOTHING = .1;
const REDUCE_AFTER_MS = 1000;
const RESTORE_AFTER_MS = 5000;
const MAX_OBSERVATION_GAP_MS = 250;
const MAX_LEVEL = 2;
const RECENT_FRAME_LIMIT = 32;
const LONG_FRAME_MS = 50;

/*
================
FrameWorkStats

The diagnostics the frame owner publishes with its telemetry.
================
*/
export interface FrameWorkStats {
	level: number;
	longFrames: number;
	callbackHz: number;
	displayHz: number;
	cadenceValidated: boolean;
	targetFps: number;
	cpuBudgetMs: number;
	optionalLimitMs: number;
	optionalSpentMs: number;
	recent: { atMs: number; cpuMs: number; level: number; }[];
}

/*
================
createCadence

The display's refresh period, measured from RAF spacing. RAF fires on
vsync, so its gaps are whole refreshes; a 2026-12-05 trace at 240 Hz drew
every frame 1 to 4 refreshes apart, 107 of 1,488 one refresh apart. The
shortest cluster of matching gaps is the period.

The callback cadence an overloaded loop observes is not the display's: a
240 Hz display missing every other refresh gives 8.33 ms gaps, as 120 Hz
does. A faster cadence is adopted as soon as it is confirmed, since RAF
cannot outrun the display. A gap slower than the current cadence counts
only as proof of idling: the loop finished its work and still waited more
than one current period, which RAF never does while that refresh exists.
An overloaded loop's work fills its gaps, so it can never lengthen its own
budget; a slower monitor still proves itself whenever the loop idles.
================
*/
function createCadence() {
	let period = DEFAULT_PERIOD_MS, validated = false, lastSeen = 0, callbackGap = DEFAULT_PERIOD_MS;
	let windowStart: number | undefined, clusterSum = 0, clusterCount = 0;
	/*
	================
	adopt
	================
	*/
	const adopt = ( now: number, candidate: number ) => {
		const faster = candidate < period - CADENCE_JITTER_MS;
		const slower = candidate > period + CADENCE_JITTER_MS;
		if ( validated && slower && now - lastSeen < CADENCE_RESETTLE_MS ) return;
		if ( !validated || faster || slower ) lastSeen = now;
		period = Math.min( MAX_PERIOD_MS, candidate );
		validated = true;
	};
	return {
		/*
		================
		observe

		idle is how long the loop waited after its previous callback's work.
		================
		*/
		observe( now: number, gap: number, idle: number ) {
			if ( gap < MIN_PERIOD_MS || gap > MAX_OBSERVATION_GAP_MS ) return;
			callbackGap += (gap - callbackGap) * CALLBACK_SMOOTHING;
			if ( Math.abs( gap - period ) <= CADENCE_JITTER_MS ) lastSeen = now;
			if ( gap > period + CADENCE_JITTER_MS && idle <= period + CADENCE_JITTER_MS ) return;
			if ( windowStart === undefined || now - windowStart >= CADENCE_WINDOW_MS ) {
				windowStart = now;
				clusterSum = clusterCount = 0;
			}
			const mean = clusterCount ? clusterSum / clusterCount : gap;
			if ( gap < mean - CADENCE_JITTER_MS ) clusterSum = clusterCount = 0;
			if ( gap > mean + CADENCE_JITTER_MS ) return;
			clusterSum += gap;
			clusterCount++;
			if ( clusterCount >= CADENCE_CONFIRMATIONS ) adopt( now, clusterSum / clusterCount );
		},
		/*
		================
		period
		================
		*/
		period() {
			return period;
		},
		/*
		================
		stats
		================
		*/
		stats() {
			return {
				callbackHz: MS_PER_SECOND / callbackGap,
				displayHz: MS_PER_SECOND / period,
				cadenceValidated: validated
			};
		}
	};
}

/*
================
createFrameWork

Only displayed, visible intervals contribute to sustained overload. One
slow callback or a hidden-tab gap cannot change the player's detail level.
Optional work, unlike the detail level, is refused within the frame: once
the elapsed CPU time plus the expected mandatory remainder reaches the
budget, no further optional unit starts.

The frame's CPU time is measured here: from begin, less every span the
frame spent suspended on an await (suspend/resume), when the main thread
was free and no frame work ran.
================
*/
export function createFrameWork( clock: () => number = () => performance.now() ) {
	let level = 0, over = 0, headroom = 0, last: number | undefined;
	let interval = 0, cpuStart = 0, optionalSpent = 0, mandatoryMs = 0;
	// Awaited time inside the frame, and when the open suspension began.
	let suspendedMs = 0, suspendedAt: number | undefined;
	let longFrames = 0, lastDisplay: number | undefined, limitPeriod = 0;
	// A refresh since the last frame was held for the GPU, and the period that gave this one.
	let held = false, heldPeriod = 0;
	// When the last visible callback's own work ended, in RAF time.
	let workEnd = 0;
	const cadence = createCadence();
	const recent: { atMs: number; cpuMs: number; level: number; }[] = [];
	/*
	================
	targetPeriod

	A frame limit, or a wait for the GPU, only ever lengthens the display's
	period.
	================
	*/
	const targetPeriod = () => Math.max( cadence.period(), limitPeriod, heldPeriod );
	/*
	================
	resetHysteresis
	================
	*/
	const resetHysteresis = () => {
		over = headroom = 0;
	};
	/*
	================
	cpuElapsed

	The frame's CPU time so far: since begin, less the awaited spans.
	================
	*/
	const cpuElapsed = () => {
		const open = suspendedAt === undefined ? 0 : clock() - suspendedAt;
		return clock() - cpuStart - suspendedMs - open;
	};
	return {
		/*
		================
		display

		Every RAF callback, admitted or paced out. A hidden or maintenance
		callback breaks the chain, so a background gap is never a refresh.
		================
		*/
		display( now: number, visible: boolean ) {
			if ( visible && lastDisplay !== undefined && now > lastDisplay ) {
				cadence.observe( now, now - lastDisplay, now - workEnd );
			}
			lastDisplay = visible ? now : undefined;
			workEnd = now;
		},
		/*
		================
		hold

		This refresh stays undrawn because the GPU is behind (frame-queue.ts).
		Without it a fast display's budget would read the GPU's overload as
		the CPU's.
		================
		*/
		hold() {
			held = true;
		},
		/*
		================
		setFrameLimit

		The pacing owner's normalized limit; zero means display-paced. A new
		target restarts the overload and recovery observations.
		================
		*/
		setFrameLimit( limit: number ) {
			const next = Number.isFinite( limit ) && limit > 0 ? MS_PER_SECOND / limit : 0;
			if ( next === limitPeriod ) return;
			limitPeriod = next;
			resetHysteresis();
		},
		/*
		================
		begin
		================
		*/
		begin( now: number, visible: boolean ) {
			interval = visible && last !== undefined && now >= last && now - last <= MAX_OBSERVATION_GAP_MS ?
				now - last :
				0;
			if ( !interval ) resetHysteresis();
			heldPeriod = held ? Math.min( MAX_PERIOD_MS, interval ) : 0;
			held = false;
			last = visible ? now : undefined;
			cpuStart = clock();
			optionalSpent = suspendedMs = 0;
			suspendedAt = undefined;
		},
		/*
		================
		suspend

		The frame awaits (a deferred particle query's readback): the main
		thread is free until resume, and that span is not frame work.
		================
		*/
		suspend() {
			suspendedAt ??= clock();
		},
		/*
		================
		resume
		================
		*/
		resume() {
			if ( suspendedAt === undefined ) return;
			suspendedMs += clock() - suspendedAt;
			suspendedAt = undefined;
		},
		/*
		================
		cpuMs

		The frame's CPU time since begin, awaited spans excluded.
		================
		*/
		cpuMs() {
			return cpuElapsed();
		},
		/*
		================
		recordCpu
		================
		*/
		recordCpu( cpuMs: number ) {
			if ( !Number.isFinite( cpuMs ) || cpuMs < 0 ) return;
			// From the callback's RAF time, not its later start, and through
			// its awaited spans: idling is understated, never invented.
			if ( last !== undefined ) workEnd = Math.max( workEnd, last + cpuMs + suspendedMs );
			if ( !interval ) return;
			if ( cpuMs > LONG_FRAME_MS ) {
				longFrames++;
				recent.push( { atMs: last!, cpuMs, level } );
				if ( recent.length > RECENT_FRAME_LIMIT ) recent.shift();
			}
			const mandatory = Math.max( 0, cpuMs - optionalSpent );
			mandatoryMs += (mandatory - mandatoryMs) * MANDATORY_SMOOTHING;
			const period = targetPeriod();
			over = cpuMs > period * CPU_BUDGET_SHARE ? over + interval : 0;
			headroom = cpuMs < period * RECOVERY_SHARE ? headroom + interval : 0;
			if ( over >= REDUCE_AFTER_MS ) {
				level = Math.min( MAX_LEVEL, level + 1 );
				resetHysteresis();
			} else if ( headroom >= RESTORE_AFTER_MS ) {
				level = Math.max( 0, level - 1 );
				resetHysteresis();
			}
		},
		/*
		================
		level
		================
		*/
		level() {
			return level;
		},
		/*
		================
		stats
		================
		*/
		stats(): FrameWorkStats {
			const period = targetPeriod();
			return {
				level,
				longFrames,
				...cadence.stats(),
				targetFps: MS_PER_SECOND / period,
				cpuBudgetMs: period * CPU_BUDGET_SHARE,
				optionalLimitMs: period * OPTIONAL_WORK_SHARE,
				optionalSpentMs: optionalSpent,
				recent: recent.map( row => ({ ...row }) )
			};
		},
		/*
		================
		remaining

		The optional allowance left, bounded by the frame's CPU budget: the
		elapsed time and the mandatory work still expected both come first.
		================
		*/
		remaining() {
			const period = targetPeriod(), elapsed = cpuElapsed();
			const mandatoryLeft = Math.max( 0, mandatoryMs - (elapsed - optionalSpent) );
			const frameRoom = period * CPU_BUDGET_SHARE - elapsed - mandatoryLeft;
			return Math.max( 0, Math.min( period * OPTIONAL_WORK_SHARE - optionalSpent, frameRoom ) );
		},
		/*
		================
		spend

		Call after each resumable optional unit. No subsequent unit starts
		once the allowance is exhausted; resident poses remain usable.
		================
		*/
		spend( ms: number ) {
			optionalSpent += Math.max( 0, ms );
		}
	};
}
