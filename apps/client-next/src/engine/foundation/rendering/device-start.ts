/*
===========================================================================

device-start.ts - where a GPU device's start stands, and when it has stalled

A device starts in three legs, each a promise the browser owes the page:
the adapter (navigator.gpu.requestAdapter), the device
(adapter.requestDevice), and the pipelines every resource owner compiles
before the first frame. A rejection or a device loss fails the start and
the renderer recovers or reports it. A promise that never settles does
neither: the session ran on with the world drawn black and nothing said
(#5174).

Two reports of that black world (2026-12-01) carried the adapter's
features and limits and not one GPU buffer, so the start had stopped
between the adapter and the device; and the reports could not say more,
because they held no word of the renderer's own state. This module names
the leg a start has reached, bounds each leg, words the failure of a
start that outlived its bound, and shapes the state a bug report carries
from now on.

===========================================================================
*/

// The legs of a device start, in the order a start takes them; the first
// is where a start stands while nothing has answered yet.
export const DEVICE_START_STAGES = [ "adapter", "device", "pipelines" ] as const;
export type DeviceStartStage = typeof DEVICE_START_STAGES[number];

// The phases of a device owner (contracts/runtime.ts RuntimePhase), as the
// shared bug report may name them.
export const DEVICE_PHASES = [ "starting", "running", "failed", "disposed" ] as const;

// How long a start may stand in each leg, counted from the device owner's
// creation, before it is stuck rather than slow. The two requests are the
// browser asking its GPU process, answered in milliseconds: twenty seconds
// is far past any healthy answer, and it is the leg the #5174 reports
// stopped in. No report shows a pipeline build that hung, and a first
// build on a slow GPU compiles every shader cold, so that leg gets a bound
// only so that a build which never ends still ends loudly: two minutes,
// an inference, to be corrected from the start ages bug reports now carry.
const START_STALL_MS = {
	adapter: 20000,
	device: 20000,
	pipelines: 120000
} as const;

// How many stalled starts in a row are replaced before the failure is
// final. A replacement asks the browser for a fresh adapter and device,
// which answers a GPU process that came back; a machine where two more
// requests also go unanswered gets the failure within a minute instead of
// minutes of black (an inference: the reports cannot say whether a
// replacement helps, and the renderer state they now carry will).
const STALLED_STARTS_REPLACED = 2;

// What a start stalled in each leg was waiting on, for the failure a
// player and a bug report read.
const STALLED_WAITING_ON = {
	adapter: "the browser never answered the request for a GPU adapter",
	device: "the browser never answered the request for a GPU device",
	pipelines: "the GPU pipeline build never finished"
} as const;

/*
================
RendererStartState

The renderer's own state as a bug report carries it: the current device
owner's phase (its own, "failed" even while a replacement is still due),
the leg its start reached or failed in, how many devices this page has
started (1 until a loss or a stall replaced one), and the current one's
age. Enumerations and numbers only: the shared report takes no free text
(bug-report/archive.ts), and these four tell a request that never
answered (starting, old) from one that keeps being refused (failed, or
many young devices) and from a loss mid-session (more than one device).
================
*/
export interface RendererStartState {
	readonly devicePhase: typeof DEVICE_PHASES[number];
	readonly startStage: DeviceStartStage;
	readonly devicesStarted: number;
	readonly deviceAgeMs: number;
	// Last encoded scene on this device. The HUD canvas can be much larger.
	readonly sceneWidth?: number;
	readonly sceneHeight?: number;
	readonly sceneScalePercent?: number;
}

/*
================
createStartWatch

The clock of the renderer's device starts: when the current device owner
was created, how many this page has started, and how many starts in a
row have stalled. The renderer tells it of each replacement and of each
running frame, and asks it on frames where the device is still starting.
================
*/
export function createStartWatch( createdAtMs: number ) {
	let startedAtMs = createdAtMs, devicesStarted = 1, stalledInARow = 0;
	return {
		/*
		================
		replaced

		A fresh device owner took over, for a loss or a stall.
		================
		*/
		replaced( nowMs: number ) {
			startedAtMs = nowMs;
			devicesStarted += 1;
		},
		/*
		================
		running

		A device that reaches a frame ends the run of stalls.
		================
		*/
		running() {
			stalledInARow = 0;
		},
		/*
		================
		stalled

		Whether a start still standing in this leg has outlived the
		leg's bound (START_STALL_MS above).
		================
		*/
		stalled: ( stage: DeviceStartStage, nowMs: number ) => nowMs - startedAtMs >= START_STALL_MS[stage],
		/*
		================
		replaceStalled

		Count the stall just found; true while it may still be answered
		with a replacement (STALLED_STARTS_REPLACED above).
		================
		*/
		replaceStalled() {
			stalledInARow += 1;
			return stalledInARow <= STALLED_STARTS_REPLACED;
		},
		devicesStarted: () => devicesStarted,
		ageMs: ( nowMs: number ) => Math.round( nowMs - startedAtMs )
	};
}

/*
================
startStallError

The failure of a start that outlived its bound with the recovery budget
spent, naming the leg it never left.
================
*/
export function startStallError( stage: DeviceStartStage ): Error {
	return new Error( `Renderer start stalled: ${STALLED_WAITING_ON[stage]}` );
}
