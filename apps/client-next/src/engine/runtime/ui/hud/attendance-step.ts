/*
===========================================================================

attendance-step.ts - the Attendance Calendar panel step

Port-only, not native (#3255): draws the attendance window. The later skin
(v1.696 interface, #5118) goes first; while its layout is loading, or with
the skin off, the port's own window draws. ui.ts keeps the attendance state.

===========================================================================
*/
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { OpsWindow, UiAuthoredFrame } from "../frame/frame-contract";
import { ATTENDANCE_HEIGHT, ATTENDANCE_WIDTH, attendanceView, type AttendanceViewInput } from "./attendance-view";
import { type AttendancePanelPaint, drawV1696AttendancePanel } from "./attendance-window";
import type { V1696AttendanceInput } from "./v1696-attendance-window";

const PANEL = "Attendance Calendar";

/*
================
AttendanceStepPaint

The coordinator's window admission and its board window drawing.
================
*/
export interface AttendanceStepPaint {
	readonly admission: AttendancePanelPaint;
	drawOpsWindow( window: OpsWindow ): void;
}

/*
================
AttendanceStepView

One frame of the step: what both windows read, and whether the later skin
is on.
================
*/
export interface AttendanceStepView extends V1696AttendanceInput {
	readonly later: boolean;
	readonly tile: string;
	readonly state: AttendanceViewInput["state"];
}

/*
================
drawAttendanceStep
================
*/
export function drawAttendanceStep( frame: UiAuthoredFrame, paint: AttendanceStepPaint, view: AttendanceStepView ) {
	if ( view.later && drawV1696AttendancePanel( frame, paint.admission, view ) ) return;
	const { tile, state, itemName } = view;
	paint.drawOpsWindow( {
		name: PANEL,
		title: PANEL,
		size: [ ATTENDANCE_WIDTH, ATTENDANCE_HEIGHT ],
		closeId: panelCloseId( PANEL ),
		view: origin => attendanceView( { origin, tile, state, itemName } )
	} );
}
