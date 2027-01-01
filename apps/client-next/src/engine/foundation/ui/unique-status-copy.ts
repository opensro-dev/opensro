/*
===========================================================================

unique-status-copy.ts - the Unique Status window's text

Port-only, not native (#4961). The original table supplies Unique and Lv.
The killer and time labels are shared with Unique History.

===========================================================================
*/

// Port key -> its English. tooltipFormat fills the %s arguments in order.
export const UNIQUE_STATUS_COPY = {
	UIIT_PORT_UNIQUE_STATUS_TITLE: "Unique Status",
	// The four tabs, in the order the window lays them out.
	UIIT_PORT_UNIQUE_STATUS_ALL: "All",
	UIIT_PORT_UNIQUE_STATUS_NOTIFY_LIST: "Notify list",
	// The status column's three states.
	UIIT_PORT_UNIQUE_STATUS_ALIVE: "Alive",
	UIIT_PORT_UNIQUE_STATUS_DEAD: "Dead",
	UIIT_PORT_UNIQUE_STATUS_WAITING: "Waiting",
	// The table's columns.
	UIIT_PORT_UNIQUE_STATUS_STATUS: "Status",
	UIIT_PORT_UNIQUE_STATUS_DIED: "Died",
	// An empty list.
	UIIT_PORT_UNIQUE_STATUS_EMPTY: "No unique states yet - the shard's feed may be off.",
	UIIT_PORT_UNIQUE_STATUS_EMPTY_TAB: "Nothing on this tab.",
	// The four notify toggles.
	UIIT_PORT_UNIQUE_STATUS_SPAWNS: "When it appears",
	UIIT_PORT_UNIQUE_STATUS_DEATHS: "Also when it dies",
	UIIT_PORT_UNIQUE_STATUS_SOUND: "Play a sound",
	UIIT_PORT_UNIQUE_STATUS_BROWSER: "Browser notifications",
	// The same toggle while the browser lets no notice through.
	UIIT_PORT_UNIQUE_STATUS_BROWSER_BLOCKED: "Browser notifications: blocked. Allow them in this site's settings.",
	UIIT_PORT_UNIQUE_STATUS_BROWSER_ASK: "Browser notifications: not allowed yet. Press Save to ask again.",
	UIIT_PORT_UNIQUE_STATUS_BROWSER_MISSING: "Browser notifications: this browser has none.",
	// The notice a Save answers with.
	UIIT_PORT_UNIQUE_STATUS_BROWSER_ON: "Browser notifications are on.",
	UIIT_PORT_UNIQUE_STATUS_SAVE: "Save",
	// The relative time both unique windows print (uniqueStatusAgo).
	UIIT_PORT_UNIQUE_STATUS_JUST_NOW: "just now",
	UIIT_PORT_UNIQUE_STATUS_MIN_AGO: "%s min ago",
	UIIT_PORT_UNIQUE_STATUS_H_AGO: "%s h ago",
	UIIT_PORT_UNIQUE_STATUS_H_MIN_AGO: "%s h %s min ago",
	UIIT_PORT_UNIQUE_STATUS_D_AGO: "%s d ago"
} as const;
