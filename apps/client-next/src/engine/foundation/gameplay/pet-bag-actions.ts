/*
===========================================================================

pet-bag-actions.ts - pick pet bulk transfer and auto-sell planning

Port-only, custom (gated on Experimental petBagActions). Pure planning helpers for the two pick-pet bag
actions:
  - Transfer all: move every item from a pick pet's inventory into the
    player's bag one slot at a time (merging partial stacks first, then
    filling empty bag slots via cosQuickDestination).
  - Auto-sell: sell every non-sealed item in a pick pet's inventory to an
    open NPC merchant one slot at a time, always keeping Seal of Star
    (SoS), Seal of Moon (SoM) and Seal of Sun (SoSun) items.

===========================================================================
*/
import type { CosRecord, InventoryItem } from "@/engine/contracts/gameplay";
import { cosQuickDestination } from "./cos-transfer";
import { itemRarityIsSealed, sealTier } from "./item-seal";
import { decodePetGearRef } from "./pet-gear-filter";

// COS band 4 is a pick pet (companion with a loot bag).
export const PICK_PET_BAND = 4;

/*
================
PetTransferMove
================
*/
export interface PetTransferMove {
	readonly source: number;
	readonly destination: number;
}

/*
================
PetAutoSellTarget
================
*/
export interface PetAutoSellTarget {
	readonly slot: number;
	readonly quantity: number;
}

/*
================
isPetItemSealed

Whether a pet-bag item is a Seal of Star (SoS), Seal of Moon (SoM), or
Seal of Sun (SoSun) piece (including sealed pet gear).
================
*/
export function isPetItemSealed( item: InventoryItem ): boolean {
	const fields = item.tooltip?.fields ?? item.nativeFields;
	if ( sealTier( fields?.rarity, fields?.itemClass, true ) !== undefined ) return true;
	if ( itemRarityIsSealed( fields?.rarity, true ) ) return true;
	const petGear = decodePetGearRef( item.refObjId );
	return !!petGear && petGear.seal > 0;
}

/*
================
isPetItemAutoSellable

Whether auto-sell should offer this pet-bag item to an NPC merchant:
anything with positive quantity except SoS/SoM/SoSun and character-bound
items. Server-side shop refusals (e.g. quest or non-sellable mall items)
are skipped per-slot by the runner.
================
*/
export function isPetItemAutoSellable( item: InventoryItem ): boolean {
	if ( item.quantity < 1 ) return false;
	if ( isPetItemSealed( item ) ) return false;
	if ( item.binding === "character" ) return false;
	return true;
}

/*
================
petAutoSellTargets

Every pet-bag slot eligible for auto-sell, in ascending slot order,
excluding any slots already skipped in the current run.
================
*/
export function petAutoSellTargets(
	items: readonly InventoryItem[],
	skipped?: ReadonlySet<number>
): PetAutoSellTarget[] {
	return [ ...items ]
		.filter( item => item.slot >= 0 && isPetItemAutoSellable( item ) && !skipped?.has( item.slot ) )
		.sort( ( a, b ) => a.slot - b.slot )
		.map( item => ({ slot: item.slot, quantity: item.quantity }) );
}

/*
================
nextPetAutoSellTarget

The next pet-bag item to sell, or null when nothing sellable remains.
================
*/
export function nextPetAutoSellTarget(
	items: readonly InventoryItem[],
	skipped?: ReadonlySet<number>
): PetAutoSellTarget | null {
	return petAutoSellTargets( items, skipped )[0] ?? null;
}

/*
================
nextPetTransferMove

The next pick-pet slot to transfer into the player's inventory (ascending
slot order), or null when the pet bag is empty, every remaining slot was
skipped, or the player's inventory has no room for any remaining item.
================
*/
export function nextPetTransferMove(
	record: CosRecord,
	player: readonly InventoryItem[],
	slots: { readonly capacity: number; readonly equipment: number; },
	caps: ReadonlyMap<number, number>,
	skipped?: ReadonlySet<number>
): PetTransferMove | null {
	const items = [ ...(record.inventory ?? []) ]
		.filter( item => item.slot >= 0 && item.slot < record.status && !skipped?.has( item.slot ) )
		.sort( ( a, b ) => a.slot - b.slot );
	for ( const item of items ) {
		const destination = cosQuickDestination( record, player, false, item.slot, slots, caps );
		if ( destination !== null ) return { source: item.slot, destination };
	}
	return null;
}

/*
================
petBagSignature

A layout fingerprint for progress detection during sequential pet runs.
================
*/
export function petBagSignature( items: readonly InventoryItem[] ): string {
	return [ ...items ]
		.sort( ( a, b ) => a.slot - b.slot )
		.map( item => `${item.slot}:${item.refObjId}:${item.quantity}` )
		.join( "|" );
}
