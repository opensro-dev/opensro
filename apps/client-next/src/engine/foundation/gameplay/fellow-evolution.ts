/*
===========================================================================

fellow-evolution.ts - potion choices and the two-byte Fellow adoption tail

Port-only, later-native (v1.696). The server owns the target references and
uses the v1.150 bag item-use request to avoid the stall opcode.

===========================================================================
*/
export const FELLOW_EVOLUTION_GOLD = 50_000;
// Compact item word for the projected 3/3/15/30 potion.
const FELLOW_EVOLUTION_TYPE = 0xf7ec;
const BAG_FIRST = 13;
const SLOT_MAX = 255;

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
	return (typeFlags & 0xfffc) === FELLOW_EVOLUTION_TYPE;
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
fellowEvolutionTail
================
*/
export function fellowEvolutionTail( slot: number | undefined, choice: number | undefined ): Uint8Array {
	if (
		slot === undefined || !Number.isInteger( slot ) || slot < BAG_FIRST || slot > SLOT_MAX ||
		choice === undefined || !Number.isInteger( choice ) || choice < 0 || choice >= 3
	) {
		throw Error( "Select a growth pet and a Fellow destination" );
	}
	return Uint8Array.of( slot, choice );
}
