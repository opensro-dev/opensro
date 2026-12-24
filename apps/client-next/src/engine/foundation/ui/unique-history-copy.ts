/*
===========================================================================

unique-history-copy.ts - the Unique History window's text

Port-only, not native (#4961). v1.150 has no such window, so every line
it says rides a UIIT_PORT_UNIQUE_HISTORY_* key with its English here.

===========================================================================
*/

// Port key -> its English. The window's table carries no arguments.
const UNIQUE_HISTORY_COPY = {
	UIIT_PORT_UNIQUE_HISTORY_TITLE: "Unique History",
	UIIT_PORT_UNIQUE_HISTORY_UNIQUE: "Unique",
	UIIT_PORT_UNIQUE_HISTORY_KILLED_BY: "Killed by",
	UIIT_PORT_UNIQUE_HISTORY_TIME: "Time",
	UIIT_PORT_UNIQUE_HISTORY_WAITING: "Waiting for the shard's answer - its history feed may be off.",
	UIIT_PORT_UNIQUE_HISTORY_EMPTY: "No unique kills recorded yet.",
	UIIT_PORT_UNIQUE_HISTORY_FOOTER: "Times are server time."
} as const;

/*
================
uniqueHistoryCopy

The text of a Unique History key; "" for any other key.
================
*/
export function uniqueHistoryCopy( key: string ): string {
	return Object.hasOwn( UNIQUE_HISTORY_COPY, key ) ?
		UNIQUE_HISTORY_COPY[key as keyof typeof UNIQUE_HISTORY_COPY] :
		"";
}
