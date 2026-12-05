/*
===========================================================================

attendance-button.test.mjs - the calendar button beside the minimap

The page shell's DOM button (port-only, #3255): hidden without the
semantics, shown with them, its dot only while today is due. A plain
stand-in carries the few element fields the presenter touches.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const { ATTENDANCE_TOGGLE_ID, presentAttendanceButton } = await import(
	sourceFileUrl( "src/engine/runtime/platform/attendance-button.ts" ).href
);

/*
================
fakeButton

The element fields presentAttendanceButton reads and writes.
================
*/
function fakeButton() {
	const dot = { hidden: true };
	const attributes = new Map();
	return {
		dot,
		attributes,
		hidden: true,
		title: "Attendance calendar",
		querySelector: () => dot,
		setAttribute( name, value ) {
			attributes.set( name, value );
		}
	};
}

test("the button stands only with the semantics and dots a due day", () => {
	const button = fakeButton();
	presentAttendanceButton( button, undefined );
	assert.equal( button.hidden, true );

	presentAttendanceButton( button, "due" );
	assert.equal( button.hidden, false );
	assert.equal( button.dot.hidden, false );
	assert.match( button.attributes.get( "aria-label" ), /not checked in/ );

	presentAttendanceButton( button, "done" );
	assert.equal( button.hidden, false );
	assert.equal( button.dot.hidden, true );
	assert.equal( button.attributes.get( "aria-label" ), "Attendance calendar" );

	presentAttendanceButton( button, undefined );
	assert.equal( button.hidden, true );
});

test("the click toggles the calendar window", () => {
	assert.equal( ATTENDANCE_TOGGLE_ID, "toggle-window:Attendance Calendar" );
});
