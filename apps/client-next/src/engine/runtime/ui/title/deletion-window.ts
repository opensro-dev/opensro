/*
===========================================================================

deletion-window.ts - how long a deleted character waits on the select screen

The select screen counts down from the deletion reservation to the instant
the server archives the character. The server names that instant
(deleteMaturesAt) from the shard's deletion window, so a one-day shard
(SRO_QUICK_CHARACTER_DELETE) counts one day; an older server that names
none keeps the native seven. The warning before a deletion names the same
wait: the shipped text says seven days, so another wait has its own text.

===========================================================================
*/

import { CHARACTER_DELETE_COPY } from "@/engine/foundation/ui/port-copy";

// The native deletion wait: the countdown's span when the server names no
// matured instant (an older server).
const NATIVE_DELETION_WINDOW_HOURS = 7 * 24;
const NATIVE_DELETION_WINDOW_MS = NATIVE_DELETION_WINDOW_HOURS * 3600000;

/*
================
deletionWindowMs

The countdown span from reservedAt to maturesAt, or the native seven days
when either is missing or the span is not positive.
================
*/
export function deletionWindowMs( reservedAt: number, maturesAt: number ): number {
	return Number.isFinite( reservedAt ) && Number.isFinite( maturesAt ) && maturesAt > reservedAt ?
		maturesAt - reservedAt :
		NATIVE_DELETION_WINDOW_MS;
}

/*
================
deletionWarning

The delete warning for a shard's wait, or undefined where the shipped
seven-day text is right (the native wait, or a server that names none).
================
*/
export function deletionWarning( hours: number | undefined ): string | undefined {
	if ( hours === undefined || hours === NATIVE_DELETION_WINDOW_HOURS ) return undefined;
	return CHARACTER_DELETE_COPY.UIIT_PORT_CHAR_DELETE_CONFIRM.replace( "%s", String( hours ) );
}
