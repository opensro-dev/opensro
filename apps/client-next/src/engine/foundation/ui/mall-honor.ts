/*
===========================================================================

mall-honor.ts - the Honor Shop's goods in the Item Mall (port-only, custom)

Owner 2026-12-11: the goods the storage keepers' Honor Shops sold for
Activity Honor go back to the F10 Item Mall, "available at same price as
in storage honor shops. Activity honor + gold how it is now". The server
lists them apart from the silk goods (action itemmall_honor.go): each
carries its Activity Honor and gold and no silk currency, and the mall
state carries the buyer's Activity Honor. This module is the one owner of
how the mall words such an offer - its price, its confirm rows and what
the purchase delivers - so no window prints one as costing 0 Silk.

The words are the client's own, as the Honor Shop prints them: the
price object's "%s : %I64d%s" honor line under UIIT_STT_TC_HONOR_POINT
with UIIT_STT_SILKMALL_P_POINT, and its gold line under UIIT_STT_PRICE
with UIIT_STT_GOLD (5592B0, 559FA8; commerce-tooltip.ts priceLine).
Every check of the balances is the server's: a short purchase is refused
with the native UIIT_MSG_TC_LACK_HONOR_POINT or not-enough-gold notice,
as at the shop.

===========================================================================
*/

import type { MallOffer, MallState } from "@/engine/contracts/item-mall";
import { HONOR_WALLET_CAPTION } from "./mall-wallet";

// The Honor Shop's words for its price lines (the client's text table).
export const MALL_HONOR_KEY = "UIIT_STT_TC_HONOR_POINT";
export const MALL_HONOR_UNIT_KEY = "UIIT_STT_SILKMALL_P_POINT";
export const MALL_PRICE_KEY = "UIIT_STT_PRICE";
export const MALL_GOLD_KEY = "UIIT_STT_GOLD";
// The mall's gold prices group their digits ("42,000,000 Gold"; owner
// 2026-12-12: "hard to read how many million"). The NPC shop's native
// "Price : %d Gold" stays ungrouped (commerce-tooltip.ts).
const GOLD_DIGIT_LOCALE = "en-US";
// The silk offers' unit, which the classic row and the confirm print.
const MALL_SILK_KEY = "UIIT_STT_SILKMALL_SILK";

// What the purchase delivers: the server grants the goods bound to the
// buyer (GrantMarks CharacterBound), as the Honor Shop does.
const BOUND_ONE = "This item will be bound to this character";
const BOUND_MANY = "These items will be bound to this character";
// A list that mixes them with silk goods names only the honor goods'
// binding: the silk goods' outcome needs its own line, and the dialog
// has one.
const BOUND_SOME = "Activity Honor goods will be bound to this character";

/*
================
MallHonorRow

One confirm row: the amount and the text key of its unit.
================
*/
export interface MallHonorRow {
	readonly amount: number;
	readonly label: string;
}

/*
================
mallHonorOffer

Whether the offer is an Honor Shop good, priced in Activity Honor.
================
*/
export function mallHonorOffer( offer: Pick<MallOffer, "honor"> ): boolean {
	return offer.honor !== undefined;
}

/*
================
mallHonorRows

The confirm dialog's rows for quantity of an honor offer, in the price
object's payment order (559AF6 walks gold before honor): the gold row
only when the good costs gold.
================
*/
export function mallHonorRows( offer: Pick<MallOffer, "honor" | "gold">, quantity: number ): MallHonorRow[] {
	const rows: MallHonorRow[] = [];
	if ( offer.gold ) rows.push( { amount: offer.gold * quantity, label: MALL_GOLD_KEY } );
	if ( offer.honor ) rows.push( { amount: (offer.honor ?? 0) * quantity, label: MALL_HONOR_KEY } );
	return rows;
}

/*
================
mallPriceAmount

The amount a goods row prints beside its unit (mallPriceUnitKey): the
Activity Honor of an honor offer, else its silk.
================
*/
export function mallPriceAmount( offer: Pick<MallOffer, "honor" | "silk" | "gold"> ): number {
	return offer.honor === 0 ? offer.gold ?? 0 : offer.honor ?? offer.silk;
}

/*
================
mallPriceUnitKey
================
*/
export function mallPriceUnitKey( offer: Pick<MallOffer, "honor"> ): string {
	if ( offer.honor === 0 ) return MALL_GOLD_KEY;
	return mallHonorOffer( offer ) ? MALL_HONOR_UNIT_KEY : MALL_SILK_KEY;
}

/*
================
mallGoldText

An honor offer's gold, as the Honor Shop's gold line words it after its
caption ("42,000,000 Gold", goldWord the client's MALL_GOLD_KEY, its
digits grouped); empty for every other offer.
================
*/
export function mallGoldText( offer: Pick<MallOffer, "gold">, goldWord: string ): string {
	return offer.gold ? `${offer.gold.toLocaleString( GOLD_DIGIT_LOCALE )} ${goldWord}` : "";
}

/*
================
mallHonorTooltipLines

The tooltip's price lines for an honor offer, as the Honor Shop's
(commerce-tooltip.ts priceLine): gold, then honor.
================
*/
export function mallHonorTooltipLines(
	offer: Pick<MallOffer, "honor" | "gold">,
	copy: ( key: string ) => string
): string[] {
	const lines: string[] = [];
	if ( offer.gold ) lines.push( `${copy( MALL_PRICE_KEY )} : ${mallGoldText( offer, copy( MALL_GOLD_KEY ) )}` );
	if ( offer.honor ) lines.push( `${copy( MALL_HONOR_KEY )} : ${offer.honor ?? 0}${copy( MALL_HONOR_UNIT_KEY )}` );
	return lines;
}

/*
================
mallCompactPrice

A compact (touch) window's goods line: the silk offer's line as that
window always printed it, or an honor offer's honor and gold.
================
*/
export function mallCompactPrice( offer: MallOffer, copy: ( key: string ) => string ): string {
	if ( offer.honor === 0 ) return mallGoldText( offer, copy( MALL_GOLD_KEY ) );
	if ( offer.earnedDays ) return `${offer.starterSilk ? "Silk" : "Earned Silk"} ${offer.silk} / ${offer.earnedDays}d`;
	if ( !mallHonorOffer( offer ) ) return `Silk ${offer.silk}   Gift ${offer.giftSilk}`;
	const honor = `${copy( MALL_HONOR_KEY )} ${offer.honor}${copy( MALL_HONOR_UNIT_KEY )}`;
	return offer.gold ? `${honor}   ${mallGoldText( offer, copy( MALL_GOLD_KEY ) )}` : honor;
}

/*
================
mallHonorBalanceText

The compact window's balance line's tail: the buyer's Activity Honor
while the mall sells goods for it, else nothing.
================
*/
export function mallHonorBalanceText( state: Pick<MallState, "honor"> | undefined ): string {
	return state?.honor === undefined ? "" : `   ${HONOR_WALLET_CAPTION} ${state.honor}`;
}

/*
================
mallHonorOutcomeText

The confirm's outcome line for a purchase holding honor goods: every
good bound to this character, or, mixed with silk goods, the honor
goods' binding only. undefined when no good is an honor one, so the
silk outcome stands (item-mall-layout.ts mallPurchaseOutcomeText).
================
*/
export function mallHonorOutcomeText(
	offers: readonly MallOffer[],
	many: boolean,
	paidSilk = false
): string | undefined {
	if ( offers.some( o => o.styleBound ) ) {
		return offers.every( o => o.styleBound ) ?
			"Character-bound. Cannot be resold." :
			"Style items bind to you. Check each item before buying.";
	}
	if ( offers.some( o => o.accountBound ) ) {
		return offers.every( o => o.accountBound ) ?
			"Account-bound. Cannot be traded or resold." :
			"Some items are account-bound. Check each before buying.";
	}
	if ( offers.length === 1 && offers[0]?.premiumFamily ) {
		return "Bound. Premium and Expert cannot stack.";
	}
	if ( offers.some( accountSupplyOffer ) ) {
		return offers.every( accountSupplyOffer ) ?
			"Account-bound. Share via personal storage only." :
			"Supplies bind to account. Other restrictions apply.";
	}
	const limited = offers.filter( o => o.earnedDays );
	if ( limited.length ) {
		if ( offers.length === 1 ) {
			const wallet = paidSilk ?
				"" :
				offers[0]?.starterSilk ?
				"Starter Silk OK \u00b7 " :
				"Earned Silk only \u00b7 ";
			return `Character-bound \u00b7 ${wallet}Once per character every ${offers[0]?.earnedDays}d`;
		}
		return "Limited Silk and gold or Honor goods bind to this character";
	}
	if ( offers.some( o => o.honor === 0 ) && offers.some( o => o.honor === undefined ) ) {
		return "Gold and Honor purchases bind to this character";
	}
	const honor = offers.filter( mallHonorOffer ).length;
	if ( honor === 0 ) return undefined;
	if ( honor < offers.length ) return BOUND_SOME;
	return many ? BOUND_MANY : BOUND_ONE;
}

/*
================
accountSupplyOffer

Only gold multipacks are farming supplies. Expansions are singles.
================
*/
export function accountSupplyOffer( offer: MallOffer ) {
	return offer.accountSupply === true;
}
