/*
===========================================================================

unique-history-copy.ts - the Unique History window's text

The port adds the window (#4961). Its Unique heading uses the original
v1.150 monster label. The remaining text comes from this table.

===========================================================================
*/

// Port key -> its English. The window's table carries no arguments.
export const UNIQUE_HISTORY_COPY = {
	UIIT_PORT_UNIQUE_HISTORY_TITLE: "Unique History",
	UIIT_PORT_UNIQUE_HISTORY_KILLED_BY: "Killed by",
	UIIT_PORT_UNIQUE_HISTORY_TIME: "Time",
	UIIT_PORT_UNIQUE_HISTORY_WAITING: "Waiting for the shard's answer - its history feed may be off.",
	UIIT_PORT_UNIQUE_HISTORY_EMPTY: "No unique kills recorded yet.",
	UIIT_PORT_UNIQUE_HISTORY_FOOTER: "Times are server time."
} as const;
