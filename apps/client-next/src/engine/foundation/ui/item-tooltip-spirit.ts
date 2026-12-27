/*
===========================================================================

item-tooltip-spirit.ts - how the Devil's Spirit items are used

Port-only, not native. The shipped descriptions of the Devil's Spirit
magic stone and of Sabakun's Jewel name what they grant, but not where
they are used, nor that they can fail and are then gone: a player
right-clicks the stone in vain, or takes a failed roll for a lost item.
Two lines after the description say both. The words are port copy
(port-copy.ts, SPIRIT_ITEM_COPY).

The items are told by their description key: their type words are also
those of the ordinary luck stones (3/3/11/7) and elixirs (3/3/10/1).

The stone's chance is the server's NasrunSpiritStoneChance (enterworld/
nasrunoption.go) and the jewel's fall is alchemy/nasrun.go's; change them
together. The jewel's chance differs per "+" level, so its line has none.

The Extension Gear's shipped description promises four weeks. Here each
gear adds seven days, never past 28 days from now (the owner's rule, the
server's nasrun/extension.go; change them together), so the port's words
stand under the item's own description key and replace the shipped ones.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";

const USE_KEY = "UIIT_PORT_SPIRIT_ALCHEMY_USE";
// Description key -> the port copy line about that item's failure.
const FAILURE_KEYS = [
	[ "SN_ITEM_MALL_NASRUN_ARCHEMY_MAGICSTONE_UMDU_TT_DESC", "UIIT_PORT_SPIRIT_STONE_FAILURE" ],
	[ "SN_ITEM_ETC_NASRUN_ARCHEMY_UPGRADE_STONE_TT_DESC", "UIIT_PORT_SPIRIT_JEWEL_FAILURE" ]
] as const;

// Port key -> its English text (port-copy.ts portCopyTables).
export const SPIRIT_ITEM_COPY = {
	SN_ITEM_MALL_NASRUN_EXTENSION_TT_DESC:
		"<sml2>Adds 7 days to the awakening of a Devil's Spirit, up to 28 days from now.<br>" +
		"Drop it on an awakened Spirit in your bag. Take a worn one off first.</sml2>",
	UIIT_PORT_SPIRIT_ALCHEMY_USE: "Use it in the alchemy window, on a Devil's Spirit in your bag.",
	UIIT_PORT_SPIRIT_STONE_FAILURE: "It works 50% of the time. The stone is used up either way.",
	UIIT_PORT_SPIRIT_JEWEL_FAILURE:
		"It can fail. The jewel is used up either way, and above +5 a failure takes the Spirit back to +5."
} as const;

/*
================
itemTooltipSpirit

The text keys of the two lines of the stone or the jewel, or none for any
other item.
================
*/
export function itemTooltipSpirit( item: InventoryItem ): string[] {
	const failure = FAILURE_KEYS.find( ( [symbol] ) => symbol === item.tooltip?.descriptionSymbol );
	return failure ? [ USE_KEY, failure[1] ] : [];
}
