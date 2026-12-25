/*
===========================================================================

macro-hunt-copy.ts - the Auto-Hunt settings' captions

The Auto-Hunt page of the macro window (#5309) and its dropdown rows ride
keys: the native v1.696 captions ("Configure Hunting Range") and the
shorter words the v1.150 window shows. The port's own preferences and the
Monster Priority header are here too.

===========================================================================
*/

// Port key -> its English template. tooltipFormat fills the %s arguments
// in order.
const MACRO_HUNT_COPY = {
	// The five option groups: the native caption and the short word the
	// v1.150 page shows beside it.
	UIIT_PORT_MACRO_HUNT_RANGE_CAPTION: "Configure Hunting Range",
	UIIT_PORT_MACRO_HUNT_RANGE: "Hunting Range",
	UIIT_PORT_MACRO_HUNT_BERSERK_CAPTION: "Configure Berserk Mode",
	UIIT_PORT_MACRO_HUNT_BERSERK: "Berserk Mode",
	UIIT_PORT_MACRO_HUNT_RESURRECT_CAPTION: "Auto-Resurrect",
	UIIT_PORT_MACRO_HUNT_RETURN_CAPTION: "Configure Auto-Return",
	UIIT_PORT_MACRO_HUNT_RETURN: "Auto-Return",
	UIIT_PORT_MACRO_HUNT_REPAIR_CAPTION: "Configure Auto-Repair",
	UIIT_PORT_MACRO_HUNT_REPAIR: "Auto-Repair",
	// The hunting range choices.
	UIIT_PORT_MACRO_HUNT_RANGE_IN_PLACE: "In place",
	UIIT_PORT_MACRO_HUNT_RANGE_30: "30 m",
	UIIT_PORT_MACRO_HUNT_RANGE_50: "50 m",
	UIIT_PORT_MACRO_HUNT_RANGE_70: "70 m",
	UIIT_PORT_MACRO_HUNT_RANGE_100: "100 m",
	// The berserk mode choices.
	UIIT_PORT_MACRO_HUNT_BERSERK_ALL: "All",
	UIIT_PORT_MACRO_HUNT_NOT_USE: "Not use",
	// The resurrect choices.
	UIIT_PORT_MACRO_HUNT_REVIVE_SCROLL: "Revive scroll",
	UIIT_PORT_MACRO_HUNT_BACK_TO_TOWN: "Back to town",
	UIIT_PORT_MACRO_HUNT_ASK_ME_FIRST: "Ask me first",
	UIIT_PORT_MACRO_HUNT_AUTO_ACCEPT_PARTY: "Auto-accept party",
	// The return timer choices.
	UIIT_PORT_MACRO_HUNT_IN_1_HOUR: "In 1 hour",
	UIIT_PORT_MACRO_HUNT_IN_3_HOURS: "In 3 hours",
	UIIT_PORT_MACRO_HUNT_IN_5_HOURS: "In 5 hours",
	UIIT_PORT_MACRO_HUNT_IN_10_HOURS: "In 10 hours",
	// The repair choices.
	UIIT_PORT_MACRO_HUNT_REPAIR_HAMMER: "Repair hammer",
	UIIT_PORT_MACRO_HUNT_RETURN_TO_TOWN: "Return to town",
	// The six check rows.
	UIIT_PORT_MACRO_HUNT_ENERGY_OF_LIFE: "Use Energy of Life",
	UIIT_PORT_MACRO_HUNT_RETURN_POTIONS: "Return below 10 HP or MP potions",
	UIIT_PORT_MACRO_HUNT_AUTO_PICKUP: "Auto-Pickup",
	UIIT_PORT_MACRO_HUNT_SPIRITS: "Use Devil's Spirit, Angel's Spirit",
	UIIT_PORT_MACRO_HUNT_IGNORE_PILLARS: "Ignore Dimension Pillars",
	UIIT_PORT_MACRO_HUNT_TIME_FIN_TOWN: "Return to town when Macro time runs out",
	// The port's own preferences.
	UIIT_PORT_MACRO_HUNT_STAY_IN_CENTER: "Stay in center",
	UIIT_PORT_MACRO_HUNT_DOT_LIMIT: "Warlock: 2 DoTs per target",
	UIIT_PORT_MACRO_HUNT_MUNITION_RETURN: "Return below 10 arrows or bolts",
	// The Monster Priority header and its closed row.
	UIIT_PORT_MACRO_HUNT_PRIORITY_CAPTION: "Configure Monster Priority",
	UIIT_PORT_MACRO_HUNT_PRIORITY: "Monster Priority",
	UIIT_PORT_MACRO_HUNT_PRIORITY_VALUE: "Priority: %s",
	// The berserk policy's modes.
	UIIT_PORT_MACRO_HUNT_MODE_NONE: "None",
	UIIT_PORT_MACRO_HUNT_MODE_GIANT: "Giant",
	UIIT_PORT_MACRO_HUNT_MODE_PARTY_GENERAL: "Party General",
	UIIT_PORT_MACRO_HUNT_MODE_PARTY_CHAMPION: "Party Champion",
	UIIT_PORT_MACRO_HUNT_MODE_PARTY_GIANT: "Party Giant",
	UIIT_PORT_MACRO_HUNT_MODE_TITAN: "Titan",
	UIIT_PORT_MACRO_HUNT_MODE_ELITE_STRONG: "Elite/Strong",
	UIIT_PORT_MACRO_HUNT_MODE_UNIQUE: "Unique",
	UIIT_PORT_MACRO_HUNT_MODE_ALL: "All",
	// The Monster Priority choices: None reuses the mode row above.
	UIIT_PORT_MACRO_HUNT_WEAKEST_FIRST: "Weakest first",
	UIIT_PORT_MACRO_HUNT_STRONGEST_FIRST: "Strongest first"
} as const;

/*
================
macroHuntCopy

The text of an Auto-Hunt key; "" for any other key.
================
*/
export function macroHuntCopy( key: string ): string {
	return Object.hasOwn( MACRO_HUNT_COPY, key ) ?
		MACRO_HUNT_COPY[key as keyof typeof MACRO_HUNT_COPY] :
		"";
}
