/*
===========================================================================

panels.ts - every window the HUD opens as its current panel

The one list of panel names (uiPanels). setPanel and the HUD's current
panel are typed against it, so a window name that is not registered fails
the type check, and the panel sweep test (ui-panel-sweep.test.mjs) opens every entry through
the production HUD to prove each window publishes unique control ids.

panelCloseId names each panel window's close control after the window.
A shared default ("close") was unique only while one window showed; five
crashes (BUG-064, #499, #627, the shop beside its transport) came from two.

===========================================================================
*/
import type { UiControl, UiRect } from "@/engine/contracts/ui";

// The windows an NPC's interaction draws (the shop and the warehouse). The
// server holds the player at the keeper while either is open.
const NPC_WINDOWS = [ "Shop", "Storage" ] as const;

/*
================
uiPanels
================
*/
export function uiPanels() {
	return [
		"Academy",
		"Academy honor",
		"Academy Matching",
		"Actions",
		"Alchemy",
		"Attendance Calendar",
		"Auto Potion",
		"Battle Arena",
		"Blocking",
		"COS inventory",
		// Port-only, later-native (v1.696, SRO_CRAFTING): craft-list.ts.
		"Craft",
		"Craft lesson",
		"Craft recipes",
		"Cave of Discipline",
		"Changelog",
		"Character",
		"Chat",
		"Collection Book",
		"Dynamic Ranking",
		// Port-only, custom (SRO_PVP_QUEUE): the duel queue and its board.
		"PvP Queue",
		"PvP Kings",
		"Event Calendar",
		"Experimental",
		"Fortress war application",
		"Fortress war schedule",
		"Fortress Introduction",
		"Fortress tax",
		"Fortress map",
		"Fortress production",
		"Game Guide",
		"Guild",
		"Guild tools",
		"Inventory",
		"Job Honor Rank",
		"Job ranking",
		"Magic Pang",
		"Magic option",
		"Map",
		"Option",
		"Party",
		"Party Matching",
		"Quests",
		// Port-only, custom (SRO_SERVER_MISSIONS): the Server Mission panel.
		"Server Mission",
		"Shop",
		"Skills",
		"Skin change",
		"Stall network",
		"Storage",
		"Styria Clash",
		"System",
		"Temple area Point",
		"Title",
		"Unique History",
		"Unique Status"
	] as const;
}

export type UiPanel = ReturnType<typeof uiPanels>[number];

/*
================
isUiPanel

Admit a window name that arrives as text (an open-window control id).
================
*/
export function isUiPanel( name: string ): name is UiPanel {
	return (uiPanels() as readonly string[]).includes( name );
}

// The panel's close control: "close-window:" + its name, beside the
// select-window / open-window / toggle-window ids that name panels.
const CLOSE_WINDOW_PREFIX = "close-window:";

export type PanelCloseId = `${typeof CLOSE_WINDOW_PREFIX}${UiPanel}`;

/*
================
panelCloseId
================
*/
export function panelCloseId( panel: UiPanel ): PanelCloseId {
	return `${CLOSE_WINDOW_PREFIX}${panel}`;
}

/*
================
panelBody

A region as large as the panel's window, drawn under its other controls. It
is fitted and moved with them, so it says where the window is on the screen.
================
*/
export function panelBody( panel: UiPanel, rect: UiRect ): UiControl {
	return { id: panelBodyId( panel ), label: "", kind: "region", rect };
}

/*
================
panelBodyId
================
*/
export function panelBodyId( panel: UiPanel ): string {
	return panel + "-body";
}

/*
================
closedPanel

The panel a close control id names, or undefined for any other control.
================
*/
export function closedPanel( id: string ): UiPanel | undefined {
	if ( !id.startsWith( CLOSE_WINDOW_PREFIX ) ) return undefined;
	const name = id.slice( CLOSE_WINDOW_PREFIX.length );
	return isUiPanel( name ) ? name : undefined;
}

/*
================
releasesNpcWindow

Whether a switch from one panel to another, non-empty one must end the NPC
interaction (npc-close). One panel draws at a time, so any other window
hides the shop or the warehouse, and hiding either ends the interaction as
its close does (closePanelByPlayer). Without the release the server
kept the player held and refused every walk (interactionLocked,
BR-261213-2209-A796: the PvP Queue icon over an open warehouse). Closing to
no panel already sends it (the player's close); one NPC window replacing
the other is the server's own switch.
================
*/
export function releasesNpcWindow( from: string, next: string ): boolean {
	const windows: readonly string[] = NPC_WINDOWS;
	return windows.includes( from ) && next !== "" && !windows.includes( next );
}
