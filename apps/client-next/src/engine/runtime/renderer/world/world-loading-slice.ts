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
