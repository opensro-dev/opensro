/*
===========================================================================

item-tooltip-hole.ts - the Dimension Hole level band row

VSRO 1.188 client builder 0x6860A0 dispatches the Hole block 0x66F400
through the predicate 0x666F80 (TID 3/3/12/7, typeFlags 0x6c | 12 << 7 |
7 << 11), after the recovery block 0x66E220 and before the amount block
0x66FEB0, with no blank line after it. Line 1 of the block formats
"%d - %d" from Param3/Param4 (ref +0x2BC/+0x2C0, the port's
itemParam3_2a4/itemParam4_2a8) into UIIT_STT_GOD_LV_EXTENT. A missing
parameter prints 0, as native always prints.

The grade, party-size and cooldown lines of the same block are not ported
yet: the grade needs the star glyph (U+2605) the bitmap font atlas does
not cover, and the cooldown line reads the live cooldown clock the
recovery rows skip too. The UIIT_STT_GOD_LV_EXTENT_1..7 texts are unused
by the native exe: the 1.188 and 1.696 clients hold only the base key,
and the band texts read 41~50 for the 35..50 Hole, which the tooltip
never prints.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import { tooltipFormat, type TooltipRow } from "./tooltip-rows";

const ETC_FAMILY_MASK = 0x7e;
const ETC_FAMILY = 0x6c;
// The type word's TID3 and TID4 fields.
const TID3_SHIFT = 7;
const TID3_MASK = 15;
const TID4_SHIFT = 11;
const TID4_MASK = 31;
const HOLE_TYPE = 12;
const HOLE_KIND = 7;
const HOLE_ROW_COLOR = 0xffffffff;

/*
================
itemTooltipHole

The Hole block's first row: one white level line, "Level : 35 - 50" for
the Togui 35_50 Hole. Empty for any item the predicate 0x666F80 rejects.
================
*/
export function itemTooltipHole( item: InventoryItem, text: ( symbol: string ) => string ): readonly TooltipRow[] {
	const fields = item.tooltip?.fields;
	if ( !fields || (item.typeFlags & ETC_FAMILY_MASK) !== ETC_FAMILY ) return [];
	const t = (item.typeFlags >>> TID3_SHIFT) & TID3_MASK, k = (item.typeFlags >>> TID4_SHIFT) & TID4_MASK;
	if ( t !== HOLE_TYPE || k !== HOLE_KIND ) return [];
	// 0x66F46F reads Param3 and Param4 as the band's ends.
	const min = fields["itemParam3_2a4"] ?? 0, max = fields["itemParam4_2a8"] ?? 0;
	return [
		{
			value: tooltipFormat( text( "UIIT_STT_GOD_LV_EXTENT" ), `${min} - ${max}` ),
			color: HOLE_ROW_COLOR
		}
	];
}
