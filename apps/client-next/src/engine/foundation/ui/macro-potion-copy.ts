/*
===========================================================================

macro-potion-copy.ts - the Auto-Potion row captions

Port-only, not native (#3907). The potion rows' words (HP, MP, Hunger and
the rest) ride UIIT_PORT_MACRO_POTION_* keys with their English here;
sro-macro-hud.ts names them by slot.

===========================================================================
*/

// Port key -> its English. tooltipFormat fills the %s arguments in order.
const MACRO_POTION_COPY = {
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
	UIIT_PORT_MACRO_POTION_CONFIRM: "Confirm"
} as const;

/*
================
macroPotionCopy

The text of an Auto-Potion key; "" for any other key.
================
*/
export function macroPotionCopy( key: string ): string {
	return Object.hasOwn( MACRO_POTION_COPY, key ) ?
		MACRO_POTION_COPY[key as keyof typeof MACRO_POTION_COPY] :
		"";
}
