/*
===========================================================================

attendance-notice.ts - the attendance reward notice's DOM

Port-only, custom (wave 1 slice 9). One small box under the Features
button, shown while ui.ts's semantics carry a notice
(foundation/ui/attendance-notice.ts): the tier's rewards, a Receive
button that sends the notice's id to ui.ts as an ordinary activate, and
a dismiss that hides that tier until another one waits.

===========================================================================
*/
import type { UiAttendanceNotice } from "@/engine/contracts/ui";

// The Receive button's text.
const RECEIVE_LABEL = "Receive";
// The dismiss button's text and its accessible name.
const DISMISS_GLYPH = "\u00d7";
const DISMISS_LABEL = "Dismiss";

/*
================
AttendanceNoticeBox
================
*/
export interface AttendanceNoticeBox {
	present( notice: UiAttendanceNotice | undefined ): void;
}

/*
================
createAttendanceNotice

The box hangs in the HUD tool chip (or the body without one); choose
receives the notice's activate id.
================
*/
export function createAttendanceNotice(
	chip: HTMLElement | null,
	choose: ( id: string ) => void,
	signal: AbortSignal
): AttendanceNoticeBox {
	const box = document.createElement( "div" );
	box.className = "sro-attendance-notice";
	box.setAttribute( "role", "status" );
	box.hidden = true;
	const line = document.createElement( "span" );
	line.className = "sro-attendance-notice__line";
	const receive = document.createElement( "button" );
	receive.type = "button";
	receive.className = "sro-attendance-notice__receive";
	receive.textContent = RECEIVE_LABEL;
	const dismiss = document.createElement( "button" );
	dismiss.type = "button";
	dismiss.className = "sro-attendance-notice__dismiss";
	dismiss.textContent = DISMISS_GLYPH;
	dismiss.setAttribute( "aria-label", DISMISS_LABEL );
	box.append( line, receive, dismiss );
	(chip ?? document.body).append( box );
	let shown: UiAttendanceNotice | undefined;
	let dismissed = "";

	receive.addEventListener( "click", () => {
		if ( shown ) choose( shown.id );
	}, { signal } );
	dismiss.addEventListener( "click", () => {
		dismissed = shown?.id ?? "";
		shown = undefined;
		box.hidden = true;
	}, { signal } );

	return {
		/*
		================
		present

		Shows the notice unless the player dismissed that tier; touches the
		DOM only when the notice changed.
		================
		*/
		present( notice ) {
			const next = notice && notice.id !== dismissed ? notice : undefined;
			if ( next?.id === shown?.id && next?.text === shown?.text ) return;
			shown = next;
			box.hidden = !next;
			if ( next ) line.textContent = next.text;
		}
	};
}
