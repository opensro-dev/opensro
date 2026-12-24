/*
===========================================================================

fortress-copy.ts - the fortress manager's text v1.150 has no row for

The Cave of Discipline (#5880), the fortress introduction (#5341) and the
blessing (#4980) come from later clients, so the shipped text catalogue
answers none of their keys. ui.ts hudCopy asks here for all three.

===========================================================================
*/
import type { FortressBlessing } from "@/engine/foundation/gameplay/fortress-blessing";
import { fortressWarFormat } from "@/engine/foundation/ui/fortress-war-apply";

// The Cave of Discipline window's copy (port-only, #5880): the later
// client's manager window is the reference but its text rows are not in
// the v1.150 catalogue, so the window speaks the port's English. The
// price line names both payers of the entry door's charge: the entrant's
// own 600,000 gold and their guild's 3,000 guild points (#4981).
const FORTRESS_DUNGEON_COPY = {
	UIIT_PORT_FORTRESS_DUNGEON: "Cave of Discipline",
	UIIT_PORT_FORTRESS_DUNGEON_WAITING: "Asking the manager...",
	UIIT_PORT_FORTRESS_DUNGEON_OPEN: "The cave is open.",
	UIIT_PORT_FORTRESS_DUNGEON_CLOSED: "The cave is closed.",
	UIIT_PORT_FORTRESS_DUNGEON_CREATIONS: "Created today: %d",
	UIIT_PORT_FORTRESS_DUNGEON_INSIDE: "Players inside: %d",
	UIIT_PORT_FORTRESS_DUNGEON_PRICE: "Entry costs you 600,000 gold and your guild 3,000 GP.",
	UIIT_PORT_FORTRESS_DUNGEON_FREE: "You already paid for this opening: re-entry is free.",
	UIIT_PORT_FORTRESS_DUNGEON_CREATE: "Create",
	UIIT_PORT_FORTRESS_DUNGEON_ENTER: "Enter",
	// The cave doors' refusals (#6794): the v1.150 notice table routes
	// none of the cave's own codes, so the lines live here.
	UIIT_PORT_FORTRESS_DUNGEON_ERR_QUERY: "The manager declined your request.",
	UIIT_PORT_FORTRESS_DUNGEON_ERR_ALLY: "Only the owning guild or its union may enter.",
	UIIT_PORT_FORTRESS_DUNGEON_ERR_ROLE: "Your guild role cannot open the cave.",
	UIIT_PORT_FORTRESS_DUNGEON_ERR_MISSING: "The cave is not available right now.",
	UIIT_PORT_FORTRESS_DUNGEON_ERR_DAILY: "The day's cave creations are used up.",
	UIIT_PORT_FORTRESS_DUNGEON_ERR_OPEN: "A cave is already open in this fortress.",
	UIIT_PORT_FORTRESS_DUNGEON_ERR_FAILED: "The cave could not be opened. Try again.",
	UIIT_PORT_FORTRESS_DUNGEON_ERR_CONDITION: "You don't meet the entry requirements.",
	UIIT_PORT_FORTRESS_DUNGEON_ERR_FULL: "The cave is full. Try again later.",
	UIIT_PORT_FORTRESS_DUNGEON_ERR_WAR: "The cave's doors are closed right now."
} as const;
// The fortress introduction window's copy (port-only, #5341): the
// text lives on a later client, so the window speaks the port's
// English like the cave window beside it.
const FORTRESS_INTRO_COPY = {
	UIIT_PORT_FORTRESS_INTRO: "Fortress Introduction",
	UIIT_PORT_FORTRESS_INTRO_WAITING: "Asking the manager...",
	UIIT_PORT_FORTRESS_INTRO_EMPTY: "No introduction has been written yet.",
	UIIT_PORT_FORTRESS_INTRO_EDIT: "Edit",
	UIIT_PORT_FORTRESS_INTRO_PROMPT: "Write the fortress introduction."
} as const;
// The blessing's rows and notices (#4980), the later client's own text.
const FORTRESS_BLESSING_COPY = {
	UIIT_STT_FORTRESS_BUFF: "Fortress War Blessing Buff",
	UIIT_MSG_FORTRESS_BUFF_SELECT: "Which blessing buff will you receive?",
	UIIT_STT_FORTRESS_BUFF_NAME: "%s Buff (%d Gold, %d GP req'd)",
	UIIT_MSG_FORTRESS_BUFF: "You have received the Fortress War Blessing Buff.",
	UIIT_MSG_FORTRESS_ERR_NOT_FOUND_BLESS_BUFF: "No blessing buff found.",
	UIIT_MSG_FORTRESS_ERR_CANT_ENGAGE_BLESS_BUFF: "The blessing buff failed to take effect."
} as const;

/*
================
fortressCopy

The text of one of those keys; "" for any other.
================
*/
export function fortressCopy( key: string ): string {
	const copy: Readonly<Record<string, string>> = {
		...FORTRESS_DUNGEON_COPY,
		...FORTRESS_INTRO_COPY,
		...FORTRESS_BLESSING_COPY
	};
	return copy[key] ?? "";
}

/*
================
fortressBlessingLabel

A blessing's talk row: its skill's name and both prices.
================
*/
export function fortressBlessingLabel( name: string, blessing: FortressBlessing ): string {
	return fortressWarFormat( FORTRESS_BLESSING_COPY.UIIT_STT_FORTRESS_BUFF_NAME, [
		name,
		blessing.gold,
		blessing.points
	] );
}
