/*
===========================================================================

macro-potion-copy.ts - the words of the Auto Potion windows

Port-only, not native (#3907). The potion rows' words (HP, MP, Hunger and
the rest) ride UIIT_PORT_MACRO_POTION_* keys with their English here;
sro-macro-hud.ts names them by slot. The two windows that share the
recovery draft take their own rows and help from the same table.

===========================================================================
*/

// Port key -> its English. tooltipFormat fills the %s arguments in order.
export const MACRO_POTION_COPY = {
	// The two gauge rows.
	UIIT_PORT_MACRO_POTION_HP: "HP",
	UIIT_PORT_MACRO_POTION_MP: "MP",
	// The Character page's two check rows.
	UIIT_PORT_MACRO_POTION_ABNORMAL_STATUS: "Abnormal status",
	UIIT_PORT_MACRO_POTION_MOVING_SPEED: "Moving speed",
	// The Pet page: Hunger, then the three check rows.
	UIIT_PORT_MACRO_POTION_HUNGER: "Hunger",
	UIIT_PORT_MACRO_POTION_CURE_STATUS: "Cure status",
	UIIT_PORT_MACRO_POTION_RESURRECT: "Resurrect",
	UIIT_PORT_MACRO_POTION_SUMMON_TRIGGER: "Summon Trigger",
	// The unified potion window's shared pet-HP row and its save button.
	UIIT_PORT_MACRO_POTION_ATTACK_PET_HP: "Attack pet HP",
	UIIT_PORT_MACRO_POTION_CONFIRM: "Confirm",
	UIIT_PORT_MACRO_POTION_ENABLE: "Enable auto potion recovery",
	// The rows the original window has no text for.
	UIIT_PORT_MACRO_POTION_VIGOR_HP: "Vigor HP",
	UIIT_PORT_MACRO_POTION_VIGOR_MP: "Vigor MP",
	UIIT_PORT_MACRO_POTION_TRANSPORT_HP: "Transport HP",
	UIIT_PORT_MACRO_POTION_PET_HP_POTION: "Pet HP potion",
	UIIT_PORT_MACRO_POTION_PET_CURE: "Universal pill",
	// A slider's and the delay box's controls.
	UIIT_PORT_MACRO_POTION_DECREASE: "%s decrease",
	UIIT_PORT_MACRO_POTION_INCREASE: "%s increase",
	UIIT_PORT_MACRO_POTION_THRESHOLD: "%s threshold",
	UIIT_PORT_MACRO_POTION_DELAY_UP: "Increase potion delay",
	UIIT_PORT_MACRO_POTION_DELAY_DOWN: "Decrease potion delay",
	// The help over the rows. The macro window draws it as three lines.
	UIIT_PORT_MACRO_POTION_HELP_TITLE: "Auto recovery settings",
	UIIT_PORT_MACRO_POTION_HELP:
		"Set the % of the HP, MP, or Vigor gage to the preferred value, then auto potion recovery will be in use. Remove the check to disable a category.",
	UIIT_PORT_MACRO_POTION_HELP_LINE_1: "Set the % of the HP, MP, or Vigor gage to the preferred",
	UIIT_PORT_MACRO_POTION_HELP_LINE_2: "value, then auto potion recovery will be in use. Remove the",
	UIIT_PORT_MACRO_POTION_HELP_LINE_3: "check to disable a category.",
	UIIT_PORT_MACRO_POTION_PET_HELP_TITLE: "Companion recovery settings",
	UIIT_PORT_MACRO_POTION_PET_HELP:
		"Set the % of your transport or attack pet HP gage for auto recovery. Both companions share the pet HP potion and universal pill quick slots below.",
	UIIT_PORT_MACRO_POTION_PET_HELP_LINE_1: "Set the % of your transport or attack pet HP gage for auto",
	UIIT_PORT_MACRO_POTION_PET_HELP_LINE_2: "recovery. Both companions share the pet HP potion and",
	UIIT_PORT_MACRO_POTION_PET_HELP_LINE_3: "universal pill item slots below."
} as const;
