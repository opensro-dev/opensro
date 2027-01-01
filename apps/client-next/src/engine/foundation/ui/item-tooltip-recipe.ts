/*
===========================================================================

item-tooltip-recipe.ts - the tablet, material and element rows

Native 562E10, reached from the 56B2E0 item dispatcher for etc items of
type 11 kinds 3, 4 and 5. A tablet names the stone it makes, that stone's
description and the elements it takes; a monster material names the elements
it yields; an element names only its sort. The fuse takes the exact
elements and refuses everything else, so without these rows a player can
only guess. The server resolves the recipe (enterworld/itemrecipe.go).

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import { tooltipDescription } from "./tooltip-description";
import type { TooltipRow } from "./tooltip-rows";

// TypeID 3/3/11/3, 3/3/11/4 and 3/3/11/5 without the cash bit.
const TYPE_MASK = 0xfffe;
const ROW_COLOR = 0xffffffff;
const SORT_SYMBOLS = {
	0x1dec: "UIIT_STT_ITEM_TYPE_ALCHEMY_TABLET",
	0x25ec: "UIIT_STT_ITEM_TYPE_ALCHEMY_MATERIAL",
	0x2dec: "UIIT_STT_ITEM_TYPE_ALCHEMY_ELEMENTAL"
} as const;

/*
================
itemTooltipRecipe

Rows in native order: the sort line, "%s: %s" with the product and its
description, then "%s %d %s" per element, with a blank line between the
blocks. An item without a recipe (an element, or an older server) shows
the sort line alone.
================
*/
export function itemTooltipRecipe(
	item: InventoryItem,
	text: ( symbol: string ) => string
): readonly TooltipRow[] {
	const sort = (SORT_SYMBOLS as Readonly<Record<number, string>>)[item.typeFlags & TYPE_MASK];
	if ( !sort ) return [];
	const row = ( value: string ): TooltipRow => ({ value, color: ROW_COLOR });
	const rows: TooltipRow[] = [ row( `${text( "UIIT_STT_ITEM_TYPE" )}: ${text( sort )}` ) ];
	const recipe = item.tooltip?.recipe;
	if ( !recipe ) return rows;
	if ( recipe.product ) {
		rows.push( row( " " ), row( `${text( "UIIT_STT_MAKE_ITEM" )}: ${recipe.product}` ) );
		const description = tooltipDescription( text( recipe.productDescription ?? "" ) );
		if ( description.length ) rows.push( row( " " ), ...description );
	}
	rows.push( row( " " ) );
	for ( const part of recipe.parts ) {
		rows.push( row( `${part.name} ${part.count} ${text( "UIIT_STT_UNIT" )}` ) );
	}
	return rows;
}
