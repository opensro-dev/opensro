/*
===========================================================================

renewal-mall-wallet.ts - the renewal Item Mall wallet's rows and room

The later client's my-info box (ifnewitemmallmyinfo.txt) was drawn for
three balance rows: Silk at 29, Point at 50 and Gift Silk at 69. The port
draws its own rows there (#4480): Silk, Earned Silk and Bonus Silk, and,
while the mall sells the Honor Shop's goods (port-only, custom, owner
2026-12-11, foundation/ui/mall-honor.ts), Activity Honor under Bonus
Silk. The owner asked for the window to grow for that row rather than
crowd the box, and (2026-12-12) for the box's lines to match its rows:
the art is never stretched, it gains a band per extra row. This module
names the authored controls the rows reuse, says how far apart the rows
sit, how much taller the box - and with it the window - is and which
bands of the art draw it; the my-info panel
(runtime/ui/hud/renewal-mall-wallet-view.ts) draws the rows, and ui.ts
sizes the window's hit area from the same height.

===========================================================================
*/

import { RENEWAL_MALL_HEIGHT, renewalMallControl, type RenewalMallSection } from "./renewal-mall";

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
// mall_charac_textbox (220x88, drawn 1:1 at the authored rect) is four
// bands: a separator line every 21 rows, at 21, 42 and 63, under the name
// band. The authored Silk and Point rows sit 8 rows into their bands (29,
// 50). A grown box draws the Silk band [21, 42) once more per extra row.
const WALLET_BAND = 21;
const WALLET_REPEAT_TOP = 21;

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
	readonly dailyProgress?: readonly number[];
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

How much taller the box (and the window) is for rows rows: one band of
the box's art for each row past the ones the box was drawn for.
================
*/
export function renewalWalletGrowth( rows: number ): number {
	return Math.max( 0, rows - AUTHORED_ROWS ) * WALLET_BAND;
}

/*
================
renewalWalletStep

The wallet's row pitch for rows rows from the Silk row down. A grown box
puts a row on each band, as the authored Silk and Point rows sit. Else
the authored pitch, or less when that many rows would run past the box.
================
*/
export function renewalWalletStep( info: RenewalMallSection, rows: number ): number {
	if ( rows > AUTHORED_ROWS ) return WALLET_BAND;
	const pitch = renewalWalletPitch( info );
	if ( rows < 2 ) return pitch;
	const silk = renewalMallControl( info, WALLET_SILK.value ).rect;
	const bg = renewalMallControl( info, WALLET_BACKGROUND ).rect;
	const room = bg[1] + bg[3] - silk[3] - silk[1];
	return Math.min( pitch, Math.floor( room / (rows - 1) ) );
}

/*
================
RenewalWalletSlice

One slice of the box: its top and height under the box's top, and the
rows of the art it shows, as the texture's v and height (0 to 1).
================
*/
export interface RenewalWalletSlice {
	readonly top: number;
	readonly height: number;
	readonly v: number;
	readonly dv: number;
}

/*
================
renewalWalletSlices

The box art for rows rows, top to bottom, never stretched: the art whole
while it holds the rows; else its name and Silk bands, the Silk band
again for each extra row, then the rest of the art. A stretched box put
its four bands' lines across five lines of text (owner 2026-12-12).
artHeight is the authored box's height, the art's own.
================
*/
export function renewalWalletSlices( artHeight: number, rows: number ): RenewalWalletSlice[] {
	const extra = Math.max( 0, rows - AUTHORED_ROWS );
	if ( extra === 0 ) return [ { top: 0, height: artHeight, v: 0, dv: 1 } ];
	const head = WALLET_REPEAT_TOP + WALLET_BAND;
	const slices: RenewalWalletSlice[] = [ { top: 0, height: head, v: 0, dv: head / artHeight } ];
	for ( let i = 0; i < extra; i++ ) {
		slices.push( {
			top: head + i * WALLET_BAND,
			height: WALLET_BAND,
			v: WALLET_REPEAT_TOP / artHeight,
			dv: WALLET_BAND / artHeight
		} );
	}
	const rest = artHeight - head;
	slices.push( { top: head + extra * WALLET_BAND, height: rest, v: head / artHeight, dv: rest / artHeight } );
	return slices;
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
export function renewalMallHeight( balance: RenewalWalletBalance ): number {
	return RENEWAL_MALL_HEIGHT + renewalWalletGrowth( renewalWalletRows( balance ) );
}
