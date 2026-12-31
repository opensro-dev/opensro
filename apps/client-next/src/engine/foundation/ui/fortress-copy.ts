/*
===========================================================================

fortress-copy.ts - the fortress manager's text v1.150 has no row for

The Cave of Discipline (#5880), the fortress introduction (#5341) and the
blessing (#4980) come from later clients, so the shipped text catalogue
answers none of their keys. The tax day is a line it never had.

===========================================================================
*/
import type { FortressBlessing } from "@/engine/foundation/gameplay/fortress-blessing";
import { fortressWarFormat } from "@/engine/foundation/ui/fortress-war-apply";

// Text key -> its English; port-copy.ts indexes it.
export const FORTRESS_COPY = {
	// The Cave of Discipline window's copy (port-only, #5880): the later
	// client's manager window is the reference but its text rows are not in
	// the v1.150 catalogue, so the window speaks the port's English. The
	// price line names both payers of the entry door's charge: the entrant's
	// own 600,000 gold and their guild's 3,000 guild points (#4981).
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
	UIIT_PORT_FORTRESS_DUNGEON_ERR_WAR: "The cave's doors are closed right now.",
	// The fortress introduction window's copy (port-only, #5341): the
	// text lives on a later client, so the window speaks the port's
	// English like the cave window beside it.
	UIIT_PORT_FORTRESS_INTRO: "Fortress Introduction",
	UIIT_PORT_FORTRESS_INTRO_WAITING: "Asking the manager...",
	UIIT_PORT_FORTRESS_INTRO_EMPTY: "No introduction has been written yet.",
	UIIT_PORT_FORTRESS_INTRO_EDIT: "Edit",
	UIIT_PORT_FORTRESS_INTRO_PROMPT: "Write the fortress introduction.",
	// The official's four buttons. The shipped captions ("Application for
	// defending") are up to 140 pixels wide on a 76-pixel button.
	UIIT_PORT_FORTRESS_JOIN_SIEGE: "Join siege",
	UIIT_PORT_FORTRESS_JOIN_DEFENSE: "Join defense",
	UIIT_PORT_FORTRESS_QUIT_SIEGE: "Quit siege",
	UIIT_PORT_FORTRESS_QUIT_DEFENSE: "Quit defense",
	// The war's dates. The shipped lines ("Application period for Fortress
	// War : 12 month 24 day ~ 12 month 26 day") are wider than their frame.
	UIIT_PORT_FORTRESS_MONTHS: "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec",
	UIIT_PORT_FORTRESS_APPLY_DAYS: "Applications: %s to %s",
	UIIT_PORT_FORTRESS_WAR_HOURS: "Fortress War: %s, %s to %s (server time)",
	UIIT_PORT_FORTRESS_WAR_DATE: "%s, %s %d, %s",
	// When taxes may be changed or collected: AllowSiegeTaxJob in the server's
	// schedule.cfg (fortress-tax.test.mjs holds the two together). The tax
	// window shows it, and the refusal outside it (fortress-tax-notice.ts)
	// names it.
	UIIT_PORT_FORTRESS_TAX_PERIOD: "Wednesdays (server time)",
	UIIT_PORT_FORTRESS_TAX_DAY: "Fortress taxes can only be changed or collected on %s.",
	// The blessing's rows and notices (#4980), the later client's own text.
	UIIT_STT_FORTRESS_BUFF: "Fortress War Blessing Buff",
	UIIT_MSG_FORTRESS_BUFF_SELECT: "Which blessing buff will you receive?",
	UIIT_STT_FORTRESS_BUFF_NAME: "%s Buff (%d Gold, %d GP req'd)",
	UIIT_MSG_FORTRESS_BUFF: "You have received the Fortress War Blessing Buff.",
	UIIT_MSG_FORTRESS_ERR_NOT_FOUND_BLESS_BUFF: "No blessing buff found.",
	UIIT_MSG_FORTRESS_ERR_CANT_ENGAGE_BLESS_BUFF: "The blessing buff failed to take effect."
} as const;

/*
================
fortressBlessingLabel

A blessing's talk row: its skill's name and both prices.
================
*/
export function fortressBlessingLabel( name: string, blessing: FortressBlessing ): string {
	return fortressWarFormat( FORTRESS_COPY.UIIT_STT_FORTRESS_BUFF_NAME, [
		name,
		blessing.gold,
		blessing.points
	] );
}
