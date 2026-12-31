/*
===========================================================================

attendance-window.ts - the Attendance Calendar, later skin panel step

Port-only, not native (v1.696 interface, #5118): the attendance window
under the later skin, over the v1.150 state and click ids. False keeps the
v1.150 window for this frame (the layout is still loading or no feed has
arrived). The window admission stays the coordinator's.

===========================================================================
*/
import type { UiAuthoredFrame, WindowPaint } from "../frame/frame-contract";
import { drawV1696Attendance, type V1696AttendanceInput } from "./v1696-attendance-window";

/*
================
AttendancePanelPaint

The coordinator's window admission, lent per draw.
================
*/
export type AttendancePanelPaint = Pick<WindowPaint, "beginWindow" | "endWindow">;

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
	draw: AttendancePanelPaint,
	input: V1696AttendanceInput
): boolean {
	const admission = draw.beginWindow( frame );
	const drawn = drawV1696Attendance( frame, input );
	if ( !drawn ) {
		// Nothing drew: drop the admitted common paths before v1.150 admits its own.
		frame.paths.length = admission[3];
		return false;
	}
	draw.endWindow( frame, admission );
	return true;
}
