/*
===========================================================================

unique-status-copy.ts - the Unique Status window's text

Port-only, not native (#4961). v1.150 has no such window, so every line
it says rides a UIIT_PORT_UNIQUE_STATUS_* key with its English here.

===========================================================================
*/

// Port key -> its English. The window's table carries no arguments.
const UNIQUE_STATUS_COPY = {
	UIIT_PORT_UNIQUE_STATUS_TITLE: "Unique Status",
	// The four tabs, in the order the window lays them out.
	UIIT_PORT_UNIQUE_STATUS_ALL: "All",
	UIIT_PORT_UNIQUE_STATUS_NOTIFY_LIST: "Notify list",
	// The status column's three states.
	UIIT_PORT_UNIQUE_STATUS_ALIVE: "Alive",
	UIIT_PORT_UNIQUE_STATUS_DEAD: "Dead",
	UIIT_PORT_UNIQUE_STATUS_WAITING: "Waiting",
	// The table's columns.
	UIIT_PORT_UNIQUE_STATUS_UNIQUE: "Unique",
	UIIT_PORT_UNIQUE_STATUS_LEVEL: "Lv",
	UIIT_PORT_UNIQUE_STATUS_STATUS: "Status",
	UIIT_PORT_UNIQUE_STATUS_DIED: "Died",
	UIIT_PORT_UNIQUE_STATUS_KILLED_BY: "Killed by",
	// An empty list.
	UIIT_PORT_UNIQUE_STATUS_EMPTY: "No unique states yet - the shard's feed may be off.",
	UIIT_PORT_UNIQUE_STATUS_EMPTY_TAB: "Nothing on this tab.",
	// The three notify toggles.
	UIIT_PORT_UNIQUE_STATUS_SPAWNS: "When it appears",
	UIIT_PORT_UNIQUE_STATUS_DEATHS: "Also when it dies",
	UIIT_PORT_UNIQUE_STATUS_BROWSER: "Browser notifications",
	UIIT_PORT_UNIQUE_STATUS_FOOTER: "Times are server time.",
	UIIT_PORT_UNIQUE_STATUS_SAVE: "Save"
} as const;

/*
================
uniqueStatusCopy

The text of a Unique Status key; "" for any other key.
================
*/
export function uniqueStatusCopy( key: string ): string {
	return Object.hasOwn( UNIQUE_STATUS_COPY, key ) ?
		UNIQUE_STATUS_COPY[key as keyof typeof UNIQUE_STATUS_COPY] :
		"";
}
