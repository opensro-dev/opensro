/*
===========================================================================

renewal-mall-wallet.ts - the renewal Item Mall wallet's rows and room

The later client's my-info box (ifnewitemmallmyinfo.txt) was drawn for
three balance rows: Silk at 29, Point at 50 and Gift Silk at 69. The port
draws its own rows there (#4480): Silk, Earned Silk and Bonus Silk. This
module names the authored controls the rows reuse and says how far apart
the rows sit; the my-info panel
(runtime/ui/hud/renewal-mall-wallet-view.ts) draws them.

===========================================================================
*/

import { renewalMallControl, type RenewalMallSection } from "./renewal-mall";

// The authored wallet rows of ifnewitemmallmyinfo: caption, value and the
// unit mark after the value.
export const WALLET_SILK = {
	caption: "GDR_ITEM_MALL_MYINFO_STA_SILK_STR",
	value: "GDR_ITEM_MALL_MYINFO_SILK",
	mark: "GDR_ITEM_MALL_MYINFO_STA_SILK"
} as const;
export const WALLET_POINT = {
	caption: "GDR_ITEM_MALL_MYINFO_STA_POINT_STR",
	value: "GDR_ITEM_MALL_MYINFO_POINT",
	mark: "GDR_ITEM_MALL_MYINFO_STA_POINT_P"
} as const;
export const WALLET_GIFT_SILK = {
	caption: "GDR_ITEM_MALL_MYINFO_STA_GIFT_SILK_STR",
	value: "GDR_ITEM_MALL_MYINFO_GIFT_SILK",
	mark: "GDR_ITEM_MALL_MYINFO_STA_GIFT_SILK"
} as const;
// The box the rows sit on (mall_charac_textbox).
export const WALLET_BACKGROUND = "GDR_ITEM_MALL_MYINFO_BG";

/*
================
RenewalWalletBalance

The balances the wallet shows: the mall state's, or none before the
catalogue arrives.
================
*/
export type RenewalWalletBalance = {
	readonly silk: number;
	readonly earnedSilk: number;
	readonly giftSilk: number;
	readonly points: number;
	// The shard's earned purchase rule (SRO_EARNED_SILK_TRADABLE).
	readonly earnedTradable: boolean;
} | undefined;

/*
================
renewalWalletStep

The wallet's row pitch for rows rows from the Silk row down: the authored
pitch (the smallest gap between the authored rows), or less when that
many rows would run past the box's background.
================
*/
export function renewalWalletStep( info: RenewalMallSection, rows: number ): number {
	const tops = [ WALLET_SILK, WALLET_POINT, WALLET_GIFT_SILK ]
		.map( names => renewalMallControl( info, names.value ).rect[1] )
		.sort( ( a, b ) => a - b );
	let authored = Infinity;
	for ( let i = 1; i < tops.length; i++ ) authored = Math.min( authored, tops[i]! - tops[i - 1]! );
	if ( rows < 2 ) return authored;
	const silk = renewalMallControl( info, WALLET_SILK.value ).rect;
	const bg = renewalMallControl( info, WALLET_BACKGROUND ).rect;
	const room = bg[1] + bg[3] - silk[3] - silk[1];
	return Math.min( authored, Math.floor( room / (rows - 1) ) );
}
