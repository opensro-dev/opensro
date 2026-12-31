/*
===========================================================================

mall-shelves.ts - the Item Mall's tabs as the window lists them

The catalogue lists each of its tabs (refshoptab rows) at its own
address, and an offer names the tab that sells it. The port's avatar
import (scripts/avatars/mall_avatar_import.py, port-only) spreads its
custom board over pages of a tab's 256 slots - MALL_AVATAR_BOARD_CU, _2
and _3 - under one label, and the window drew three "Custom avatars"
tabs (owner 2026-12-12). The window lists one shelf per label in a
category instead: the first page's tab, selling every page's offers. No
v1.150 refshoptab row shares its label with another in its group, so the
native mall lists as before. Offers keep their own tab's address, which
the purchase names.

===========================================================================
*/

import type { MallOffer, MallTab } from "@/engine/contracts/item-mall";

/*
================
MallShelf

A tab as the window lists it. pages, when present, are the catalogue
tabs it sells, its own first; absent, it sells its own tab only.
================
*/
export type MallShelf = MallTab & { readonly pages?: readonly MallTab[]; };

/*
================
mallShelves

The tabs in catalogue order, folded by category and label: a tab whose
category and label an earlier tab carries joins that shelf's pages.
================
*/
export function mallShelves( tabs: readonly MallTab[] ): MallShelf[] {
	const shelves = new Map<string, MallTab[]>();
	for ( const tab of tabs ) {
		const key = tab.category + "\n" + tab.label;
		const pages = shelves.get( key );
		if ( pages ) pages.push( tab );
		else shelves.set( key, [ tab ] );
	}
	return [ ...shelves.values() ].map( pages => pages.length > 1 ? { ...pages[0]!, pages } : pages[0]! );
}

/*
================
mallShelfHolds

Whether the shelf sells the offer: the offer's tab is one of its pages.
================
*/
export function mallShelfHolds( shelf: MallShelf, offer: Pick<MallOffer, "shop" | "tab"> ): boolean {
	if ( !shelf.pages ) return offer.shop === shelf.shop && offer.tab === shelf.tab;
	return shelf.pages.some( page => offer.shop === page.shop && offer.tab === page.tab );
}

/*
================
mallCurrencyGroup

Display order only. Keep the catalogue address and purchase order intact.
A gold-only good travels in the Honor list with zero Honor.
================
*/
export function mallCurrencyGroup(
	offer: Pick<MallOffer, "silk" | "giftSilk" | "honor" | "gold" | "earnedDays">
): number {
	if ( offer.earnedDays ) return 0;
	if ( offer.silk || offer.giftSilk ) return 1;
	if ( offer.honor ) return 4;
	return offer.gold ? 3 : 2;
}
