/*
===========================================================================

fellow-evolution.ts - the potion's choices, its refusals and the request tail

Port-only, later-native (v1.696; SRO_FELLOW_EVOLUTION). A growth pet's
scroll becomes a Fellow's: the potion names three destinations, the
server owns their references and price, and the request rides the v1.150
bag item-use with a two-byte tail (the pet's slot and the choice), so no
stall opcode is borrowed. The refusals are v1.696's own rows
(textuisystem UIIT_STT_PET2_GROW_ERR_*, ERR6).

===========================================================================
*/

import type { InventoryItem } from "@/engine/contracts/gameplay";
import { PET_SUMMON_STATE_DEAD } from "./sro-macro-potion";

export const FELLOW_EVOLUTION_GOLD = 50_000;
// Compact item word for the projected 3/3/15/30 potion (low two bits free).
const FELLOW_EVOLUTION_TYPE = 0xf7ec;
const FELLOW_EVOLUTION_MASK = 0xfffc;
// A summoning scroll (3/2/1, summoner helper 0x6908e0).
const TYPE_FAMILY_MASK = 0x7fe;
const SUMMONER_FAMILY = 0xcc;
// A dismissed pet: alive and in the bag (Summon Trigger 00691b60 admits 1 and 3).
const SUMMON_STATE_DISMISSED = 3;
// A Fellow's own scroll; a Fellow does not evolve again.
const FELLOW_SCROLL_PREFIX = "ITEM_PET2_SCROLL_";
const CHOICE_COUNT = 3;
const BAG_FIRST = 13;
const SLOT_MAX = 255;

// The refusals, v1.696's rows for each case.
const REFUSE_NO_CHOICES = "UIIT_STT_PET2_ERR6";
const REFUSE_NOT_GROWTH = "UIIT_STT_PET2_GROW_ERR_1";
const REFUSE_DEAD = "UIIT_STT_PET2_GROW_ERR_2";
const REFUSE_SUMMONED = "UIIT_STT_PET2_GROW_ERR_3";
const REFUSE_FELLOW = "UIIT_STT_PET2_GROW_ERR_4";

const choicesByPotion = {
	ITEM_MALL_PET2_SYS_EVOLUTION: [ "Dinosaur", "Tribal Bear", "Ostrich" ],
	ITEM_MALL_PET2_SYS_EVOLUTION_MAGIC: [ "Bird", "Dog", "Cat" ],
	ITEM_MALL_PET2_SYS_EVOLUTION_2: [ "Jaguar", "Silverback", "Lion" ],
	ITEM_MALL_PET2_SYS_EVOLUTION_MAGIC_2: [ "Gryphon", "Klox", "Fox" ]
} as const;

/*
================
isFellowEvolutionPotion
================
*/
export function isFellowEvolutionPotion( typeFlags: number ): boolean {
	return (typeFlags & FELLOW_EVOLUTION_MASK) === FELLOW_EVOLUTION_TYPE;
}

/*
================
fellowEvolutionChoices
================
*/
export function fellowEvolutionChoices( codename: string | undefined ): readonly string[] {
	if ( codename === undefined || !Object.hasOwn( choicesByPotion, codename ) ) return [];
	return choicesByPotion[codename as keyof typeof choicesByPotion];
}

/*
================
fellowEvolutionRefusal

The text key refusing the potion on pet, or null when the chooser may
open: the potion must name its destinations, and the pet must be a
living, dismissed growth pet that is not already a Fellow.
================
*/
export function fellowEvolutionRefusal( potion: InventoryItem, pet: InventoryItem | undefined ): string | null {
	if ( fellowEvolutionChoices( potion.codename ).length === 0 ) return REFUSE_NO_CHOICES;
	if ( !pet || (pet.typeFlags & TYPE_FAMILY_MASK) !== SUMMONER_FAMILY || !pet.summon ) return REFUSE_NOT_GROWTH;
	if ( pet.codename?.startsWith( FELLOW_SCROLL_PREFIX ) ) return REFUSE_FELLOW;
	if ( pet.summon.state === PET_SUMMON_STATE_DEAD ) return REFUSE_DEAD;
	if ( pet.summon.state !== SUMMON_STATE_DISMISSED ) return REFUSE_SUMMONED;
	return null;
}

/*
================
fellowEvolutionTail
================
*/
export function fellowEvolutionTail( slot: number | undefined, choice: number | undefined ): Uint8Array {
	if (
		slot === undefined || !Number.isInteger( slot ) || slot < BAG_FIRST || slot > SLOT_MAX ||
		choice === undefined || !Number.isInteger( choice ) || choice < 0 || choice >= CHOICE_COUNT
	) {
		throw Error( "Select a growth pet and a Fellow destination" );
	}
	return Uint8Array.of( slot, choice );
}
