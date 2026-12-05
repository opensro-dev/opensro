/*
===========================================================================

world-loading-slice.ts - the work a loading screen gives a scene each frame

While no world scene is drawn (world entry, a jump to another region, the
character select before its arrival) the frame presents a loading screen,
and no drawn frame's budget is at stake. The incoming scene's admission
then spends a fixed slice of each frame instead of the frame's optional
allowance (runtime/frame-work.ts). That allowance is a share of the
display period less the frame's mandatory work, so a frame whose
mandatory work fills it, as at 240 Hz on a busy field, leaves it at zero
and the scene never completes: under a CPU profiler a 903-group scene
stood pending for a whole minute.

The slice keeps the loading screen's own frames responsive: it is the
work of one frame at the native 60 Hz pace.

===========================================================================
*/
import type { FrameWork } from "@/engine/contracts/runtime";

// Work a loading frame gives the incoming scene, in ms.
const LOADING_SLICE_MS = 8;
// Work every drawn frame gives a scene loading behind it (a region
// crossing), in ms, however full the frame is. Walking re-walks every
// group each frame, so its optional allowance is usually zero; without a
// floor a crossing's scene admitted one group in seven seconds of walking
// and drew only once the player stood still (2026-12-06 recording). The
// per-frame group and byte caps (world-admission.ts) still bound it.
const CROSSING_FLOOR_MS = 2;

/*
================
createLoadingSlice

A FrameWork whose allowance is LOADING_SLICE_MS from begin.
================
*/
export function createLoadingSlice( clock: () => number = () => performance.now() ) {
	let started = 0;
	const slice: FrameWork & { begin(): FrameWork; } = {
		/*
		================
		begin

		This frame's slice starts now.
		================
		*/
		begin() {
			started = clock();
			return slice;
		},
		level: () => 0,
		remaining: () => Math.max( 0, LOADING_SLICE_MS - (clock() - started) ),
		spend: () => {}
	};
	return slice;
}

/*
================
createCrossingFloor

A FrameWork over a drawn frame's own allowance that never offers less
than CROSSING_FLOOR_MS of reported work per frame: the frame's spare time
when it has more, the floor when it has none. Spending counts against the
floor and is forwarded, so the frame's other optional work still sees
what admission used.
================
*/
export function createCrossingFloor() {
	let used = 0, frame: FrameWork | undefined;
	const floor: FrameWork & { begin( work: FrameWork | undefined ): FrameWork; } = {
		/*
		================
		begin

		This frame's allowance: its own, floored afresh.
		================
		*/
		begin( work: FrameWork | undefined ) {
			used = 0;
			frame = work;
			return floor;
		},
		level: () => frame?.level() ?? 0,
		remaining: () => Math.max( frame?.remaining() ?? 0, CROSSING_FLOOR_MS - used ),
		spend( ms: number ) {
			used += Math.max( 0, ms );
			frame?.spend( ms );
		}
	};
	return floor;
}
