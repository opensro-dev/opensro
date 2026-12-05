/*
===========================================================================

main-menu-view.ts - the Main Menu window as draw operations

Port-only, not native (#3256). The Main Menu is the shell the epic's
features open their windows from; #4961 built the shell and its first
entry (Unique History), and each later child adds its own entry here -
#4962's three (Event Schedule, Achievements, Changelog) among them,
and #4959's Grant Name, which opens the Title window.
An entry shows only while its own Experimental row is on - off, the
entry is absent - so the menu lists exactly what the player turned
on, plus Settings, which opens the native Option window. The window
is the "Main Menu" panel; its buttons carry the open-window ids ui.ts
already dispatches, so the menu needs no click routing of its own.
The third-party menu's three top-right shortcut buttons and three
bottom link buttons are not built: no child issue names them or what
they open. They belong to whichever child first needs them.

This module turns the shown entries into a flat list of draw
operations; the renderer (ui.ts) paints them with its ordinary
primitives between beginWindow and endWindow.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";

/*
================
MainMenuOp

One draw operation, in screen pixels. "box" is the window frame with
its title and close button; a "button" is a hit area as well as
pixels. ui.ts paints them with its ordinary window primitives.
================
*/
export type MainMenuOp =
	| { readonly kind: "box"; readonly title: string; readonly rect: UiRect; }
	| {
		readonly kind: "button";
		readonly id: string;
		readonly label: string;
		readonly rect: UiRect;
		readonly disabled: boolean;
		readonly selected: boolean;
	};

export const MAIN_MENU_WIDTH = 300;

const ENTRY_TOP = 44;
const ENTRY_PITCH = 30;
const ENTRY_HEIGHT = 24;

// The menu frame's height for the entries shown.
export function mainMenuHeight( entries: number ): number {
	return ENTRY_TOP + entries * ENTRY_PITCH + 14;
}

/*
================
MainMenuEntry

One listed feature: its button caption and the control id a click
sends (an open-window route ui.ts already dispatches).
================
*/
export interface MainMenuEntry {
	readonly key: string;
	readonly label: string;
	readonly action: string;
}

/*
================
MainMenuFlags

The Main Menu children's Experimental rows, one field per entry that
exists. A later child adds its field and its entry together.
================
*/
export interface MainMenuFlags {
	// #4959: the Grant Name entry, listed while the player's Grant
	// Name row is on and the shard runs it (SRO_GRANT_NAME; ui.ts
	// combines both). It opens the Title window (#3502).
	readonly grantName: boolean;
	// #4960: the player's Dynamic Ranking row alone lists the entry
	// (as Unique History's does); the shard's SRO_DYNAMIC_RANKING flag
	// gates whether an ask is ever answered, not the listing.
	readonly dynamicRanking: boolean;
	readonly uniqueHistory: boolean;
	// #4962: the shard runs the Main Menu entries (SRO_MAIN_MENU) and
	// the player turned their Experimental row on (ui.ts combines both).
	readonly mainMenu: boolean;
}

/*
================
mainMenuEntries

The entries the menu lists, in the epic's order (#3256): an entry
whose row is off is absent. Settings stands last, as the epic lists
it, and is always listed - it opens the native Option window.
================
*/
export function mainMenuEntries( flags: MainMenuFlags ): readonly MainMenuEntry[] {
	const entries: MainMenuEntry[] = [];
	// Port-only, not native (#4959): Grant Name stands first, as the
	// epic lists it; it opens the Title window, where earned titles
	// are granted and the worn one is chosen (#3502).
	if ( flags.grantName ) {
		entries.push( { key: "grantName", label: "Grant Name", action: "open-window:Title" } );
	}
	if ( flags.dynamicRanking ) {
		entries.push( { key: "dynamicRanking", label: "Dynamic Ranking", action: "open-window:Dynamic Ranking" } );
	}
	if ( flags.uniqueHistory ) {
		entries.push( { key: "uniqueHistory", label: "Unique History", action: "open-window:Unique History" } );
	}
	// Port-only, not native (#4962): Event Schedule hands off to the
	// existing Event Calendar window (#3922); Achievements and Changelog
	// are their own windows. They began as System-menu rows and moved
	// here when this shell landed, as #4962's PR promised.
	if ( flags.mainMenu ) {
		entries.push(
			{ key: "eventSchedule", label: "Event Schedule", action: "open-window:Event Calendar" },
			{ key: "achievements", label: "Achievements", action: "open-window:Achievements" },
			{ key: "changelog", label: "Changelog", action: "open-window:Changelog" }
		);
	}
	entries.push( { key: "settings", label: "Settings", action: "open-window:Option" } );
	return entries;
}

/*
================
mainMenuView

The whole window as operations: the frame, then one button per entry.
================
*/
export function mainMenuView( input: {
	readonly origin: UiRect;
	readonly entries: readonly MainMenuEntry[];
} ): readonly MainMenuOp[] {
	const px = input.origin[0], py = input.origin[1];
	const ops: MainMenuOp[] = [ {
		kind: "box",
		title: "Main Menu",
		rect: [ px, py, MAIN_MENU_WIDTH, mainMenuHeight( input.entries.length ) ]
	} ];
	input.entries.forEach( ( entry, i ) => {
		ops.push( {
			kind: "button",
			id: entry.action,
			label: entry.label,
			rect: [ px + 20, py + ENTRY_TOP + i * ENTRY_PITCH, MAIN_MENU_WIDTH - 40, ENTRY_HEIGHT ],
			disabled: false,
			selected: false
		} );
	} );
	return ops;
}
