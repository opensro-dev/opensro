/*
===========================================================================

attendance-window.ts - the Attendance Calendar, later skin panel step

Port-only, not native (v1.696 interface, #5118): the attendance window
under the later skin, over the v1.150 state and click ids. False keeps the
v1.150 window for this frame (the layout is still loading or no feed has
arrived). The window admission stays the coordinator's.

===========================================================================
*/
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { drawV1696Attendance, type V1696AttendanceInput } from "./v1696-attendance-window";

/*
================
AttendancePanelPaint

The coordinator's window admission, lent per draw.
================
*/
export interface AttendancePanelPaint {
	beginWindow(): readonly [number, number, number, number];
	endWindow( admission: readonly [number, number, number, number] ): void;
}

/*
================
drawV1696AttendancePanel

Draws the later attendance window inside its admitted paths. False when
nothing drew, leaving the v1.150 window for this frame; the admitted common
paths are dropped first.
================
*/
export function drawV1696AttendancePanel(
	frame: UiAuthoredFrame,
	paint: AttendancePanelPaint,
	input: V1696AttendanceInput
): boolean {
	const admission = paint.beginWindow();
	const drawn = drawV1696Attendance( frame, input );
	if ( !drawn ) {
		// Nothing drew: drop the admitted common paths before v1.150 admits its own.
		frame.paths.length = admission[3];
		return false;
	}
	paint.endWindow( admission );
	return true;
}
