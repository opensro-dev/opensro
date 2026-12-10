/*
===========================================================================

durability-warnings.ts - the worn-gear durability warning icons

CIFDurabilityErr (ginterface GDR_EQUIP_DUR_ERROR_WND, window 0x22,
resinfo\ifdurabilityerr.txt): a column of icons near the screen's right
edge, one per worn item that is wearing out or broken. Its refresh
(v1.150 6F32D0, reached through 67AFD0 at world entry, on the item
answers and on every durability update 77C300) hides all eight icons,
then walks worn slots 0..7 in order and fills the icons from the top:
an item with no maximum durability or above the warning floor is
skipped, durability 0 shows icon_item_broken and 1..6 icon_item_warning.
Each icon's tooltip is the item's name and "PARAM_DUR : <durability>".

Auto Hunt walks back to town when worn gear breaks (#6126); without
these icons the return looked random to the player.

===========================================================================
*/

// 6F32D0: worn slots 0..7, one icon control each.
export const DURABILITY_WARNING_SLOTS = 8;
// 6F32D0 @0x6F33D5: cmp durability, 6; jg skips the slot.
export const DURABILITY_WARNING_FLOOR = 6;
// 6A0BC0: the layout moves window 0x22 to (screen width - 0x2A, 0xE0).
const WINDOW_RIGHT_INSET = 0x2a;
const WINDOW_TOP = 0xe0;
// 6F33A6..6F33B8: the item type word mask the refresh skips.
const TYPE_BIT_SKIP_TEST = 0x2;
const TYPE_FAMILY_MASK = 0x1c, TYPE_FAMILY_SKIPPED = 0xc;
const TYPE_KIND_MASK = 0x60, TYPE_KIND_SKIPPED = 0x60;
export const DURABILITY_BROKEN_ICON = "Media/icon/icon_item_broken.ddj";
export const DURABILITY_WARNING_ICON = "Media/icon/icon_item_warning.ddj";

/*
================
DurabilityWarningItem
================
*/
export interface DurabilityWarningItem {
	readonly slot: number;
	readonly typeFlags: number;
	readonly durability?: number;
	readonly name?: string;
	readonly tooltip?: { readonly fields?: { readonly maxDurability?: number; }; };
}

/*
================
DurabilityWarning
================
*/
export interface DurabilityWarning {
	readonly slot: number;
	readonly broken: boolean;
	readonly durability: number;
	readonly name: string;
}

/*
================
skippedType

6F33A6: a type word without bit 1 whose family bits read 0xC and kind
bits 0x60 never shows an icon.
================
*/
function skippedType( typeFlags: number ): boolean {
	if ( (typeFlags & TYPE_BIT_SKIP_TEST) !== 0 ) return false;
	return (typeFlags & TYPE_FAMILY_MASK) === TYPE_FAMILY_SKIPPED && (typeFlags & TYPE_KIND_MASK) === TYPE_KIND_SKIPPED;
}

/*
================
durabilityWarnings

The icons 6F32D0 shows, top first, in worn-slot order. A durability the
client has not read counts as 0, as the hunt's broken test reads it.
================
*/
export function durabilityWarnings( items: readonly DurabilityWarningItem[] ): DurabilityWarning[] {
	const warnings: DurabilityWarning[] = [];
	for ( let slot = 0; slot < DURABILITY_WARNING_SLOTS; slot++ ) {
		const item = items.find( row => row.slot === slot );
		if ( !item || skippedType( item.typeFlags ) ) continue;
		if ( (item.tooltip?.fields?.maxDurability ?? 0) <= 0 ) continue;
		const durability = item.durability ?? 0;
		if ( durability > DURABILITY_WARNING_FLOOR ) continue;
		warnings.push( { slot, broken: durability === 0, durability, name: item.name ?? "" } );
	}
	return warnings;
}

/*
================
durabilityWarningOrigin
================
*/
export function durabilityWarningOrigin( screenWidth: number ): readonly [number, number] {
	return [ screenWidth - WINDOW_RIGHT_INSET, WINDOW_TOP ];
}

/*
================
durabilityWarningHelp

6F3480: the item's name, then "%s : %d" over PARAM_DUR and the value.
================
*/
export function durabilityWarningHelp( warning: DurabilityWarning, copy: ( key: string ) => string ): string {
	return `${warning.name}\n${copy( "PARAM_DUR" )} : ${warning.durability}`;
}
