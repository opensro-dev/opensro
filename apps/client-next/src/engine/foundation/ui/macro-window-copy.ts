/*
===========================================================================

macro-window-copy.ts - the v1.696 macro window's own words

The later Auto-Potion, Auto-Skills and Auto-Hunt pages (v1696-macro-pages.ts)
lay their labels over the authored layout. Their headings, the two help
lines and the slot and slider control names ride UIIT_PORT_MACRO_* keys
with their English here.

===========================================================================
*/

// Port key -> its English. tooltipFormat fills the %s arguments in order.
const MACRO_WINDOW_COPY = {
	// The options heading per tab.
	UIIT_PORT_MACRO_HUNT_HEADING: "Auto-Hunt  /  Recovery and supplies",
	UIIT_PORT_MACRO_SKILL_HEADING: "Auto-Skills  /  Combat and buffs",
	// The two help lines under the heading.
	UIIT_PORT_MACRO_HUNT_HELP:
		"Auto-accept party lets your party revive you without asking. You still confirm Mutation. After two automatic revives in two minutes, you must confirm the next one. Choose Ask me first for manual approval.",
	UIIT_PORT_MACRO_SKILL_HELP: "Choose your attacks and buffs below. Save to apply your changes.",
	// An item slot's control name: filled or empty.
	UIIT_PORT_MACRO_CLEAR_POTION: "Clear the potion",
	UIIT_PORT_MACRO_DROP_POTION: "Drop a potion from the inventory",
	// A percent slider's two side buttons.
	UIIT_PORT_MACRO_DECREASE_PERCENT: "Decrease the percent",
	UIIT_PORT_MACRO_INCREASE_PERCENT: "Increase the percent",
	// The gear slot's words.
	UIIT_PORT_MACRO_WEAPON: "Weapon",
	UIIT_PORT_MACRO_SHIELD: "Shield"
} as const;

/*
================
macroWindowCopy

The text of a macro window key; "" for any other key.
================
*/
export function macroWindowCopy( key: string ): string {
	return Object.hasOwn( MACRO_WINDOW_COPY, key ) ?
		MACRO_WINDOW_COPY[key as keyof typeof MACRO_WINDOW_COPY] :
		"";
}
