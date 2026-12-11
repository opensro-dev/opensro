/*
===========================================================================

renewal-mall-wallet.ts - the renewal Item Mall wallet's rows and room

The later client's my-info box (ifnewitemmallmyinfo.txt) was drawn for
three balance rows: Silk at 29, Point at 50 and Gift Silk at 69. The port
draws its own rows there (#4480): Silk, Earned Silk and Bonus Silk, and,
while the mall sells the Honor Shop's goods (port-only, custom, owner
2026-12-11, foundation/ui/mall-honor.ts), Activity Honor under Bonus
Silk. The owner asked for the window to grow for that row rather than
crowd the box. This module names the authored controls the rows reuse,
says how far apart the rows sit and how much taller the box - and with
it the window - is; the my-info panel
(runtime/ui/hud/renewal-mall-wallet-view.ts) draws the rows, and ui.ts
sizes the window's hit area from the same height.

===========================================================================
*/

import { RENEWAL_MALL_HEIGHT, renewalMallControl, type RenewalMallData, type RenewalMallSection } from "./renewal-mall";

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
// The rows the authored box holds: Silk, Point and Gift Silk.
const AUTHORED_ROWS = 3;
// The Silk wallet's rows: Silk, Earned Silk and Bonus Silk.
const SILK_ROWS = 3;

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
	// The buyer's Activity Honor while the mall sells the Honor Shop's
	// goods; absent otherwise.
	readonly honor?: number;
} | undefined;

/*
================
renewalWalletPitch

The authored row pitch: the smallest gap between the authored rows.
================
*/
function renewalWalletPitch( info: RenewalMallSection ): number {
	const tops = [ WALLET_SILK, WALLET_POINT, WALLET_GIFT_SILK ]
		.map( names => renewalMallControl( info, names.value ).rect[1] )
		.sort( ( a, b ) => a - b );
	let pitch = Infinity;
	for ( let i = 1; i < tops.length; i++ ) pitch = Math.min( pitch, tops[i]! - tops[i - 1]! );
	return pitch;
}

/*
================
renewalWalletGrowth

How much taller the box (and the window) is for rows rows: one authored
pitch for each row past the ones the box was drawn for, so the last row
keeps the authored margin under it.
================
*/
export function renewalWalletGrowth( info: RenewalMallSection, rows: number ): number {
	return Math.max( 0, rows - AUTHORED_ROWS ) * renewalWalletPitch( info );
}

/*
================
renewalWalletStep

The wallet's row pitch for rows rows from the Silk row down: the authored
pitch, or less when that many rows would run past the box's background
as renewalWalletGrowth grew it.
================
*/
export function renewalWalletStep( info: RenewalMallSection, rows: number ): number {
	const pitch = renewalWalletPitch( info );
	if ( rows < 2 ) return pitch;
	const silk = renewalMallControl( info, WALLET_SILK.value ).rect;
	const bg = renewalMallControl( info, WALLET_BACKGROUND ).rect;
	const room = bg[1] + bg[3] + renewalWalletGrowth( info, rows ) - silk[3] - silk[1];
	return Math.min( pitch, Math.floor( room / (rows - 1) ) );
}

/*
================
renewalWalletRows

The wallet's row count: the Silk rows, and the Activity Honor row while
the balance carries the buyer's honor.
================
*/
export function renewalWalletRows( balance: RenewalWalletBalance ): number {
	return balance?.honor === undefined ? SILK_ROWS : SILK_ROWS + 1;
}

/*
================
renewalMallHeight

The window's height for this balance: the authored 600, grown by the
wallet's extra rows.
================
*/
export function renewalMallHeight( data: Pick<RenewalMallData, "myInfo">, balance: RenewalWalletBalance ): number {
	return RENEWAL_MALL_HEIGHT + renewalWalletGrowth( data.myInfo, renewalWalletRows( balance ) );
}
