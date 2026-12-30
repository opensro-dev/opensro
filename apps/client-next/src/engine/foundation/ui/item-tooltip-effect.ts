/*
===========================================================================

item-tooltip-effect.ts - what an item's own effect does, in numbers

Port-only, not native. The shipped description of the alchemy speed
potions says that they raise the movement speed "for a fixed amount of
time", and the beginner's speed scroll says less: neither names the
speed, so the four potions read alike. Under the description stand the
rows the buff icon shows once the item is used, read from the skill the
item casts (associatedSkillId). The numbers are never written down here.

The items are told by their description key. Every other scroll names its
numbers in its own text, and would say them twice.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { TooltipSkillCatalog } from "./skill-tooltip-data";
import { skillParameterFormatters } from "./skill-tooltip-params";

const UNNUMBERED_DESCRIPTIONS = [
	"SN_ITEM_ETC_ARCHEMY_POTION_SPEED_TT_DESC",
	"SN_ITEM_ETC_SPEED_UP_BASIC_TT_DESC"
] as const;

/*
================
itemTooltipEffect

The effect rows of an item whose description leaves its numbers out, or
none for any other item and while the skill catalogue is not loaded.
================
*/
export function itemTooltipEffect(
	item: InventoryItem,
	skills: TooltipSkillCatalog | undefined,
	text: ( symbol: string ) => string
): readonly string[] {
	if ( !UNNUMBERED_DESCRIPTIONS.some( symbol => symbol === item.tooltip?.descriptionSymbol ) ) return [];
	const skill = skills?.get( item.tooltip?.fields.associatedSkillId ?? 0 );
	return skill ? skillParameterFormatters( text ).direct( skill ) : [];
}
