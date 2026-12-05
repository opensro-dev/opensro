/*
===========================================================================

attendance-button.ts - the attendance calendar's button beside the minimap

Port-only, not native (#3255): v1.150 has no attendance calendar. Built
the way the consignment market's button is (market-button.ts): one DOM
button in the page shell's tool row (index.html #fps-chip) beside the
minimap, shown from the UI's semantics (attendanceButton) while the
Experimental attendance row is on. platform.ts owns its click, which
toggles the Attendance Calendar window through its window route. The
button is the calendar's only way in: it has no System menu row. A dot marks a day not yet checked in.

===========================================================================
*/

// The window route the click sends (ui.ts toggle-window:<panel>).
export const ATTENDANCE_TOGGLE_ID = "toggle-window:Attendance Calendar";
const LABEL = "Attendance calendar";
const DUE_LABEL = "Attendance calendar - today is not checked in";

/*
================
createAttendanceButton

Port-only, not native (#3255): the calendar's button in the FPS chip,
gilded like the market's so it reads as a game button. Hidden until the
semantics show it; the dot child shows while today is due.
================
*/
export function createAttendanceButton( chip: HTMLElement | null ): HTMLButtonElement {
	const button = document.createElement( "button" );
	button.id = "attendance-toggle";
	button.className = "sro-fps-chip__toggle sro-market-toggle sro-attendance-toggle";
	button.type = "button";
	button.title = LABEL;
	button.setAttribute( "aria-label", LABEL );
	button.hidden = true;
	// A calendar page: two rings over a sheet with a header band.
	button.innerHTML = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">' +
		'<path d="M2 4h12v10H2z" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
		'<path d="M2 4h12v3H2z" fill="currentColor"/>' +
		'<path d="M5 2v3M11 2v3" stroke="currentColor" stroke-width="1.5"/></svg>' +
		'<span class="sro-attendance-toggle__dot" hidden></span>';
	if ( chip ) chip.insertBefore( button, chip.firstChild );
	else document.body.append( button );
	return button;
}

/*
================
presentAttendanceButton

Shows, hides and dots the button from the semantics' attendanceButton,
touching the DOM only where it changed.
================
*/
export function presentAttendanceButton( button: HTMLButtonElement, state: "due" | "done" | undefined ) {
	if ( button.hidden !== (state === undefined) ) button.hidden = state === undefined;
	const dot = button.querySelector<HTMLElement>( ".sro-attendance-toggle__dot" );
	const due = state === "due";
	if ( dot && dot.hidden === due ) dot.hidden = !due;
	const label = due ? DUE_LABEL : LABEL;
	if ( button.title !== label ) {
		button.title = label;
		button.setAttribute( "aria-label", label );
	}
}
