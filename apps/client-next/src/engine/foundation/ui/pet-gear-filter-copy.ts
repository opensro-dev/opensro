/*
===========================================================================

pet-gear-filter-copy.ts - the pet gear filter window's text

Port-only, not native (SRO_ATTACK_PET_EXPANSION). v1.150 has no such
window, so every line it says rides a UIIT_PORT_PET_FILTER_* key with
its English here, except the words the shipped catalogue already says
(All, Cancel).

===========================================================================
*/

// Port key -> its English template. tooltipFormat fills the %s arguments
// in order.
const PET_GEAR_FILTER_COPY = {
	// The window and its presets bar.
	UIIT_PORT_PET_FILTER_TITLE: "Pet Gear Filter",
	UIIT_PORT_PET_FILTER_PRESETS: "Quick presets:",
	UIIT_PORT_PET_FILTER_PRESET_ALL: "Pick All",
	UIIT_PORT_PET_FILTER_PRESET_HIGH: "D8-D10",
	UIIT_PORT_PET_FILTER_PRESET_RARE: "Rare+ Only",
	UIIT_PORT_PET_FILTER_PRESET_SEALED: "Sealed Only",
	// The basic card: degrees, slots and seals.
	UIIT_PORT_PET_FILTER_BASIC: "Basic - Degrees, Slots & Seals",
	UIIT_PORT_PET_FILTER_DEGREES: "Degrees:",
	UIIT_PORT_PET_FILTER_DEGREE_N: "Degree %s",
	UIIT_PORT_PET_FILTER_NONE: "None",
	UIIT_PORT_PET_FILTER_SLOTS: "Slots:",
	UIIT_PORT_PET_FILTER_COLLAR: "Collar",
	UIIT_PORT_PET_FILTER_HARNESS: "Harness",
	UIIT_PORT_PET_FILTER_CHARM: "Charm",
	UIIT_PORT_PET_FILTER_SEALS: "Seals:",
	UIIT_PORT_PET_FILTER_NORMAL: "Normal",
	UIIT_PORT_PET_FILTER_SEAL_OF_STAR: "Seal of Star",
	UIIT_PORT_PET_FILTER_SEAL_OF_MOON: "Seal of Moon",
	UIIT_PORT_PET_FILTER_SEAL_OF_SUN: "Seal of Sun",
	// The advanced card: the blues filter.
	UIIT_PORT_PET_FILTER_ADVANCED: "Advanced - Blues Filter",
	UIIT_PORT_PET_FILTER_BLUE_COUNT: "Blue count:",
	UIIT_PORT_PET_FILTER_NO_BLUES: "No Blues (0)",
	UIIT_PORT_PET_FILTER_MAGIC: "Magic (1-2)",
	UIIT_PORT_PET_FILTER_RARE: "Rare (3-4)",
	UIIT_PORT_PET_FILTER_HIGH_RARE: "High Rare (5-6)",
	UIIT_PORT_PET_FILTER_REQUIRE_STATS: "Require blue stats:",
	UIIT_PORT_PET_FILTER_BLUE_STATS: "Blue stats (leave unchecked for any):",
	UIIT_PORT_PET_FILTER_MATCH_ANY: "Match Any",
	UIIT_PORT_PET_FILTER_MATCH_ALL: "Match All",
	UIIT_PORT_PET_FILTER_CLEAR: "Clear",
	// The six blue categories and their hints.
	UIIT_PORT_PET_FILTER_OFFENSE: "Offense",
	UIIT_PORT_PET_FILTER_OFFENSE_HINT: "Dmg, Crit",
	UIIT_PORT_PET_FILTER_DEFENSE: "Defense",
	UIIT_PORT_PET_FILTER_DEFENSE_HINT: "Def, HP",
	UIIT_PORT_PET_FILTER_SPEED: "Speed",
	UIIT_PORT_PET_FILTER_SPEED_HINT: "Atk Spd, CD",
	UIIT_PORT_PET_FILTER_UTILITY: "Utility",
	UIIT_PORT_PET_FILTER_UTILITY_HINT: "Drop, Find",
	UIIT_PORT_PET_FILTER_PROC: "Proc",
	UIIT_PORT_PET_FILTER_PROC_HINT: "Fire, Chain",
	UIIT_PORT_PET_FILTER_SKILLS: "Skills",
	UIIT_PORT_PET_FILTER_SKILLS_HINT: "+Skill Lv",
	// The sealed override and the live summary.
	UIIT_PORT_PET_FILTER_ALWAYS_SEALED: "Always pick Sealed (SoS / SoM / SoSun) even if blues do not match",
	UIIT_PORT_PET_FILTER_ACTIVE: "Active: %s",
	// The footer.
	UIIT_PORT_PET_FILTER_RESET: "Reset",
	UIIT_PORT_PET_FILTER_DONE: "Done"
} as const;

/*
================
petGearFilterCopy

The text of a pet gear filter key; "" for any other key.
================
*/
export function petGearFilterCopy( key: string ): string {
	return Object.hasOwn( PET_GEAR_FILTER_COPY, key ) ?
		PET_GEAR_FILTER_COPY[key as keyof typeof PET_GEAR_FILTER_COPY] :
		"";
}
