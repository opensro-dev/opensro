/*
===========================================================================

unique-history.ts - the Unique History window's text (port-only)

Port-only, not native (#4961). The pure half of the Unique History
window (unique-history-hud.ts owns the state, ui.ts the drawing): how
one kill's time reads in server time. The clock words are the Unique
Status window's (unique-status.ts) so the two windows agree. Nothing
here knows the wire or the canvas, and nothing here knows a respawn
time.

===========================================================================
*/
import { uniqueStatusAgo, uniqueStatusClock } from "./unique-status";

/*
================
uniqueHistoryWhen

A kill's server time of day and how long ago it was, in the window's
short form: "HH:MM (x min ago)". copy is the HUD's text lookup.
================
*/
export function uniqueHistoryWhen(
	atMs: number,
	serverNowMs: number,
	copy: ( key: string ) => string
): string {
	return `${uniqueStatusClock( atMs )} (${uniqueStatusAgo( atMs, serverNowMs, copy )})`;
}
