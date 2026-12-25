/*
===========================================================================

macro-v150-copy.ts - the v1.150 macro windows' own words

Port-only, not native (#3907): the v1.150 client has no macro window, so
its title, section names, field captions, hints and control labels all
ride UIIT_PORT_MACRO_V150_* keys with their English here.

===========================================================================
*/

// Port key -> its English template. tooltipFormat fills the %s arguments
// in order.
const MACRO_V150_COPY = {
	// The menu and options windows.
	UIIT_PORT_MACRO_V150_TITLE: "SRO Macro",
	UIIT_PORT_MACRO_V150_SECTION_POTION: "Auto-Potion",
	UIIT_PORT_MACRO_V150_SECTION_SKILL: "Auto-Skills",
	UIIT_PORT_MACRO_V150_SECTION_HUNT: "Auto-Hunt",
	UIIT_PORT_MACRO_V150_ON: "ON",
	UIIT_PORT_MACRO_V150_OFF: "OFF",
	UIIT_PORT_MACRO_V150_UNAVAILABLE: "Unavailable",
	UIIT_PORT_MACRO_V150_OPTIONS: "Options",
	UIIT_PORT_MACRO_V150_SAVE: "Save",
	UIIT_PORT_MACRO_V150_CANCEL: "Cancel",
	// The potion tab's hint and its field captions.
	UIIT_PORT_MACRO_V150_POTION_HINT: "Drag an item from your bag to a slot. Click the slot to clear it.",
	UIIT_PORT_MACRO_V150_POTION_THRESHOLD: "Potion threshold",
	UIIT_PORT_MACRO_V150_TRANSPORT_THRESHOLD: "Transport HP threshold",
	UIIT_PORT_MACRO_V150_VIGOR: "Vigor %s",
	// The potion gauges' pages and check.
	UIIT_PORT_MACRO_V150_CHARACTER: "Character",
	UIIT_PORT_MACRO_V150_COMPANION: "Companion",
	UIIT_PORT_MACRO_V150_VIGOR_CHECK: "Vigor",
	// Item slots: the potion slot's two names and the gear slot's pair.
	UIIT_PORT_MACRO_V150_CLEAR_POTION: "Clear the potion",
	UIIT_PORT_MACRO_V150_DROP_POTION: "Drop a potion from the inventory",
	UIIT_PORT_MACRO_V150_WEAPON: "Weapon",
	UIIT_PORT_MACRO_V150_SHIELD: "Shield",
	UIIT_PORT_MACRO_V150_CLEAR_GEAR: "Clear the %s",
	UIIT_PORT_MACRO_V150_DROP_GEAR: "Drop a %s from the inventory",
	// The skills tab.
	UIIT_PORT_MACRO_V150_SKILL_HELP: "Choose learned skills, then assign the weapon and shield to use with them.",
	UIIT_PORT_MACRO_V150_ATTACK_SKILLS: "Attack skills",
	UIIT_PORT_MACRO_V150_BUFF_SKILLS: "Buff skills",
	UIIT_PORT_MACRO_V150_ACQUIRED_SKILLS: "Acquired Skills",
	UIIT_PORT_MACRO_V150_SKILLS_TO_USE: "Skills to Use",
	// The hunt tab's party-revive tip.
	UIIT_PORT_MACRO_V150_PARTY_REVIVE_TIP: "Party only. Up to 2 revives per 2 min. Mutation always asks.",
	// The scroll rails' control names.
	UIIT_PORT_MACRO_V150_SCROLL_UP: "Scroll up",
	UIIT_PORT_MACRO_V150_SCROLL_DOWN: "Scroll down"
} as const;

/*
================
macroV150Copy

The text of a v1.150 macro key; "" for any other key.
================
*/
export function macroV150Copy( key: string ): string {
	return Object.hasOwn( MACRO_V150_COPY, key ) ?
		MACRO_V150_COPY[key as keyof typeof MACRO_V150_COPY] :
		"";
}
