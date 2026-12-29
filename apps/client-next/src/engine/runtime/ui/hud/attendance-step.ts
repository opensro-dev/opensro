/*
===========================================================================

attendance-step.ts - the Attendance Calendar panel step

Port-only, not native (v1.696 interface, #5118): the later attendance
window and its v1.150 Class panel fallback (#3255), chosen by the skin.

===========================================================================
*/
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { drawV1696AttendancePanel } from "./attendance-window";
import type { V1696AttendanceInput } from "./v1696-attendance-window";

type AttendancePanelPaint = Parameters<typeof drawV1696AttendancePanel>[1];

/*
================
AttendanceStepView

One frame of the Attendance panel step.
================
*/
export interface AttendanceStepView {
	readonly frame: UiAuthoredFrame;
	readonly paint: AttendancePanelPaint;
	readonly enabled: boolean;
	readonly input: V1696AttendanceInput;
	drawClassic(): void;
}

/*
================
drawAttendanceStep
================
*/
export function drawAttendanceStep( view: AttendanceStepView ) {
	if ( view.enabled && drawV1696AttendancePanel( view.frame, view.paint, view.input ) ) return;
	view.drawClassic();
}
