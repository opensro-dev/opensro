/*
===========================================================================

feature-menu.ts - the entries of the feature menu beside the minimap

Port-only, not native (#5856): the original's Escape menu holds Options,
Game Guide, Restart and Exit and nothing else (system-menu.ts). Every
port-only window a player opens by choice opens from one button beside
the minimap instead, its dropdown listing what this world offers right
now. (Windows the world opens - the arena's and Styria Clash's sign-ups,
Magic Pang - stay with their NPCs and prompts.) The later client's Collection
Book and Title windows are listed here only on the v1.150 interface: with
the v1.696 interface on, its under menu bar opens them, where the later
client does (CNIFUnderMenuBar buttons 104 and 127, handler E37E90).

This module only decides the entries; platform/feature-menu.ts draws them.

===========================================================================
*/
import { PVP_KINGS_PANEL } from "@/engine/foundation/gameplay/pvp-duel";
import type { UiFeatureMenuEntry } from "@/engine/contracts/ui";
import { CRAFT_RECIPES_PANEL } from "@/engine/foundation/ui/craft-list";

// The click each entry sends (ui.ts window routes and the market's toggle).
const ATTENDANCE_PANEL = "Attendance Calendar";
export const ATTENDANCE_TOGGLE_ID = "toggle-window:Attendance Calendar"; // "toggle-window:" + ATTENDANCE_PANEL
export const MARKET_TOGGLE_ID = "market-toggle";
const EVENT_CALENDAR_PANEL = "Event Calendar";
// The calendar's entry reads as what it lists: every scheduled event, the
// fortress war and its registration included (the #3520 schedule feed).
// The original's fortress war schedule window stays with the fortress
// official, the NPC it asks.
const EVENT_SCHEDULE_LABEL = "Event Schedule";
const UNIQUE_STATUS_PANEL = "Unique Status";
const JOB_HONOR_PANEL = "Job Honor Rank";
// Port-only, not native (#5994): the v1.696 Temple area Point window.
const TEMPLE_REPUTATION_PANEL = "Temple area Point";
const UNIQUE_HISTORY_PANEL = "Unique History";
// Port-only, later-native (#4575): the recipes the character learned.
const CRAFTING_LABEL = "Craft";
const DYNAMIC_RANKING_PANEL = "Dynamic Ranking";

// The Achievements entry opens the Title window on its Achievement page
// (#6176, ui.ts routes the id; again while that page shows closes it).
export const ACHIEVEMENTS_OPEN_ID = "achievements-open";
const ACHIEVEMENTS_LABEL = "Achievements";
const CHANGELOG_PANEL = "Changelog";
const COLLECTION_BOOK_PANEL = "Collection Book";
const TITLE_PANEL = "Title";

/*
================
FeatureMenuState

What the entries are decided from, each already combined with its
Experimental row and, where it has one, the shard's switch. attendance is
the calendar's state (absent: its row is off); news is the shard's
SRO_MAIN_MENU set (achievements and changelog, which also lists the Event
Calendar); laterBar says the v1.696 under menu bar stands and carries the
Collection Book and Title.
================
*/
export interface FeatureMenuState {
	readonly world: boolean;
	readonly panel: string;
	readonly attendance?: "due" | "done";
	readonly consignment: boolean;
	readonly marketOpen: boolean;
	readonly eventCalendar: boolean;
	readonly uniqueStatus: boolean;
	readonly uniqueHistory: boolean;
	readonly dynamicRanking: boolean;
	// The PvP Kings board: the player's row and a shard that answered
	// the duel status (SRO_PVP_QUEUE).
	readonly pvpKings?: boolean;
	readonly jobHonor: boolean;
	// Port-only (#5994): the Temple area Point window, off unless turned on.
	readonly templeReputation?: boolean;
	// The shard crafts (SRO_CRAFTING); its later bar has an entry of its own.
	readonly crafting?: boolean;
	readonly news: boolean;
	readonly collectionBook: boolean;
	readonly laterBar: boolean;
	// Whether the Title window shows its Achievement page.
	readonly achievementPage?: boolean;
	// Port-only, custom: unread badge on Changelog when a new release arrived.
	readonly changelogDue?: boolean;
}

/*
================
toggleEntry

A panel window's entry: the click toggles it, and it reads open while
the panel is up.
================
*/
function toggleEntry(
	state: FeatureMenuState,
	panel: string,
	icon: UiFeatureMenuEntry["icon"],
	label = panel
): UiFeatureMenuEntry {
	return { id: "toggle-window:" + panel, label, icon, open: state.panel === panel };
}

/*
================
featureMenuEntries

The dropdown's entries in the order they list, or undefined (no button)
outside the world or with nothing to offer.
================
*/
export function featureMenuEntries( state: FeatureMenuState ): readonly UiFeatureMenuEntry[] | undefined {
	if ( !state.world ) return undefined;
	const entries: UiFeatureMenuEntry[] = [];
	if ( state.attendance ) {
		entries.push( { ...toggleEntry( state, ATTENDANCE_PANEL, "attendance" ), due: state.attendance === "due" } );
	}
	if ( state.eventCalendar || state.news ) {
		entries.push( toggleEntry( state, EVENT_CALENDAR_PANEL, "calendar", EVENT_SCHEDULE_LABEL ) );
	}
	if ( state.consignment ) {
		entries.push( { id: MARKET_TOGGLE_ID, label: "Consignment Market", icon: "market", open: state.marketOpen } );
	}
	if ( state.uniqueStatus ) entries.push( toggleEntry( state, UNIQUE_STATUS_PANEL, "unique" ) );
	if ( state.uniqueHistory ) entries.push( toggleEntry( state, UNIQUE_HISTORY_PANEL, "history" ) );
	if ( state.dynamicRanking ) entries.push( toggleEntry( state, DYNAMIC_RANKING_PANEL, "ranking" ) );
	if ( state.pvpKings ) entries.push( toggleEntry( state, PVP_KINGS_PANEL, "pvp" ) );
	if ( state.jobHonor ) entries.push( toggleEntry( state, JOB_HONOR_PANEL, "honor" ) );
	if ( state.templeReputation ) entries.push( toggleEntry( state, TEMPLE_REPUTATION_PANEL, "temple" ) );
	if ( state.news ) {
		entries.push(
			{
				id: ACHIEVEMENTS_OPEN_ID,
				label: ACHIEVEMENTS_LABEL,
				icon: "achievements",
				open: state.panel === TITLE_PANEL && state.achievementPage === true
			},
			{ ...toggleEntry( state, CHANGELOG_PANEL, "changelog" ), due: state.changelogDue === true }
		);
	}
	if ( !state.laterBar ) {
		if ( state.crafting ) entries.push( toggleEntry( state, CRAFT_RECIPES_PANEL, "crafting", CRAFTING_LABEL ) );
		if ( state.collectionBook ) entries.push( toggleEntry( state, COLLECTION_BOOK_PANEL, "collection" ) );
		entries.push( toggleEntry( state, TITLE_PANEL, "title" ) );
	}
	return entries.length ? entries : undefined;
}

/*
================
sameFeatureMenu
================
*/
export function sameFeatureMenu(
	a: readonly UiFeatureMenuEntry[] | undefined,
	b: readonly UiFeatureMenuEntry[] | undefined
): boolean {
	if ( a === b ) return true;
	if ( !a || !b || a.length !== b.length ) return false;
	return a.every( ( entry, index ) => {
		const other = b[index]!;
		return entry.id === other.id && entry.label === other.label && entry.icon === other.icon &&
			!!entry.due === !!other.due && !!entry.open === !!other.open;
	} );
}
