/*
===========================================================================

native-cadence.ts - work the native client did once a frame, at its frame rate

Port-only, not native (owner 2026-11-28: frame rate may deviate from
native where an established engine practice pays). The native client ran
its per-frame work once per frame at about 60 frames a second. The port
renders far faster, and some of that work costs more than the rest of a
crowd frame, so its owners refresh it at most once per NATIVE_FRAME_MS -
the native refresh rate, whatever the frame rate - and keep the last
answer between (one frame of a 60 Hz client):

- the world cursor's hover pick (runtime.ts): a click never reads it;
  selection runs its own exact pick at the press;
- the interface's step (runtime.ts): any interface event steps it at once,
  and anchored labels are placed by the renderer every frame
  (character-labels.ts), so only its own 60 Hz content waits.

===========================================================================
*/

// The native client's frame time at 60 frames a second.
export const NATIVE_FRAME_MS = 16.666666666666668; // 1000 / 60

// Port-only, custom (#6049). Count all world rows, including drops.
// The fight spends CPU time both presenting these and preparing their draws.
const CROWD_ROWS = 128;
const CROWD_RESET_MS = 50;
const CROWD_MIN_FRAMES = 3;
const UI_LEAD_MS = 4;
const DEADLINE_TOLERANCE_MS = 0.25;

/*
================
createCrowdCadence

Prefer the frame after a UI step for publishing actor state. Stage draws
on the following frame, keeping the three CPU workloads apart. After
two UI intervals publish even if the UI step was delayed. A new world,
local movement or a newly selected target requires immediate preparation.
Hidden maintenance, entry and small scenes always publish.
================
*/
export function createCrowdCadence() {
	let local = 0, target = 0, region = 0, last = -Infinity, next = -Infinity, frames = 0;
	return {
		frame(
			now: number,
			eligible: boolean,
			count: number,
			gid: number,
			selected: number,
			origin: number,
			uiStepped = false
		) {
			if ( !eligible || count < CROWD_ROWS ) {
				last = -Infinity;
				return undefined;
			}
			const fresh = local !== gid || target !== selected || region !== origin || now < last ||
				now - last >= CROWD_RESET_MS;
			last = now;
			local = gid;
			target = selected;
			region = origin;
			frames++;
			const aligned = uiStepped && frames >= CROWD_MIN_FRAMES && now + UI_LEAD_MS >= next;
			if ( !fresh && !aligned && now + DEADLINE_TOLERANCE_MS < next + NATIVE_FRAME_MS ) {
				return "reuse" as const;
			}
			// A delayed HUD tick must not stack both actor passes on a busy
			// display frame. At a slow display cadence publish immediately.
			const split = !fresh && frames >= CROWD_MIN_FRAMES;
			frames = 0;
			next = now + NATIVE_FRAME_MS;
			return split ? "stage" as const : "refresh" as const;
		}
	};
}

/*
================
NativeCadence
================
*/
export interface NativeCadence {
	// True when the work must be done again at now (ms).
	due( now: number, busy?: boolean ): boolean;
	// Forgets the last refresh, so the next due() is true: its answer is
	// stale (hover was not allowed, or an interface event arrived).
	reset(): void;
}

/*
================
createNativeCadence
================
*/
export function createNativeCadence( intervalMs = NATIVE_FRAME_MS ): NativeCadence {
	let last = -Infinity, presented = -Infinity;
	return {
		due( now, busy = false ) {
			// A scheduled repaint may yield to a busy character pass for at
			// most one interval. reset() and a time reversal remain immediate.
			// Use elapsed time since the actual repaint for this bound.
			// A late step leaves the phase clock behind by up to one tick.
			// Using it here forced a second repaint on top of the upload.
			if ( now >= presented && (busy ? now - presented < 2 * intervalMs : now - last < intervalMs) ) return false;
			// Whole intervals keep the average at the interval; after a stall
			// (or a clock that stepped back) the cadence restarts at now.
			last = now - last < 2 * intervalMs && now >= presented ? last + intervalMs : now;
			presented = now;
			return true;
		},
		reset() {
			last = presented = -Infinity;
		}
	};
}
