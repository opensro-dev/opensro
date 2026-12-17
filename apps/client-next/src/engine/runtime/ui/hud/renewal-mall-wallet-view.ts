/*
===========================================================================

renewal-mall-wallet-view.ts - the renewal Item Mall's my-info panel

The later client's my-info box (CIFNewItemMall's ifnewitemmallmyinfo,
under the character panel): the character's name and level, the
wallet's balance rows with their hover help, and the Buy silk and
Coupon buttons. The window owner (renewal-mall-view.ts) draws the rest
of the window and appends these operations; the rows' room is
foundation/ui/renewal-mall-wallet.ts's, their captions and help
foundation/ui/mall-wallet.ts's. While the wallet holds the Activity
Honor row (port-only, owner 2026-12-11) the box grows by a band of its
art and the buttons under it move down as far; the window grows with
them (renewal-mall-view.ts).

===========================================================================
*/

import type { UiRect } from "@/engine/contracts/ui";
import {
	BONUS_SILK_CAPTION_KEY,
	EARNED_SILK_CAPTION,
	HONOR_WALLET_CAPTION,
	HONOR_WALLET_HELP,
	silkWalletHelp
} from "@/engine/foundation/ui/mall-wallet";
import { type RenewalMallControl, renewalMallControl, type RenewalMallData } from "@/engine/foundation/ui/renewal-mall";
import {
	RENEWAL_GOLD,
	RENEWAL_MUTED,
	RENEWAL_WHITE,
	renewalAuthoredOp,
	renewalButtonOp,
	type RenewalMallOp,
	renewalTextOp
} from "@/engine/foundation/ui/renewal-mall-ops";
import {
	WALLET_BACKGROUND,
	WALLET_GIFT_SILK,
	WALLET_POINT,
	WALLET_SILK,
	type RenewalWalletBalance,
	renewalWalletGrowth,
	renewalWalletRows,
	renewalWalletSlices,
	renewalWalletStep
} from "@/engine/foundation/ui/renewal-mall-wallet";

// The section the panel sits in, by its window control.
const MY_INFO = "GDR_ITEM_MALL_MYINFO";
// Buy silk and Coupon open retail web pages; the port has none to link to.
const INFO_BUTTONS = [ "GDR_ITEM_MALL_MYINFO_BUY_SILK_BTN", "GDR_ITEM_MALL_MYINFO_COUPON_EXCHANGE_BTN" ] as const;

/*
================
RenewalWalletInput

What the panel reads: the published layouts, the balances, the
character, the window's screen origin and the client's text table (the
later client's strings fill the keys it lacks).
================
*/
export interface RenewalWalletInput {
	readonly data: Pick<RenewalMallData, "windowInfo" | "myInfo" | "strings">;
	readonly balance: RenewalWalletBalance;
	readonly character: { readonly name: string; readonly level: number | undefined; };
	readonly origin: readonly [number, number];
	readonly strings: Readonly<Record<string, string>>;
}

/*
================
walletBoxOps

The box under the rows, band by band (renewalWalletSlices): the art
whole, or its bands with the Silk band repeated for each extra row.
================
*/
function walletBoxOps( box: RenewalMallControl, rows: number, ix: number, iy: number ): RenewalMallOp[] {
	if ( !box.texture ) return [];
	const [x, y, width, height] = box.rect;
	return renewalWalletSlices( height, rows ).map( slice => ({
		kind: "image",
		path: box.texture,
		rect: [ ix + x, iy + y + slice.top, width, slice.height ],
		uv: [ 0, slice.v, 1, slice.dv ]
	}) );
}

/*
================
renewalWalletOps

The panel back to front, at the window's MyInfo section origin: the box,
the name and level, the wallet rows and their help, then the buttons.
================
*/
export function renewalWalletOps( input: RenewalWalletInput ): RenewalMallOp[] {
	const ops: RenewalMallOp[] = [];
	const { data } = input;
	const copy = ( key: string ) => input.strings[key] || data.strings[key] || "";
	const infoOrigin = renewalMallControl( data.windowInfo, MY_INFO ).rect;
	const ix = input.origin[0] + infoOrigin[0], iy = input.origin[1] + infoOrigin[1];
	const info = data.myInfo;
	const infoControl = ( name: string ) => renewalMallControl( info, name );
	const infoRect = ( name: string ): UiRect => {
		const r = infoControl( name ).rect;
		return [ ix + r[0], iy + r[1], r[2], r[3] ];
	};
	const push = ( op: RenewalMallOp | undefined ) => {
		if ( op ) ops.push( op );
	};
	const label = ( value: string, rect: UiRect, color = RENEWAL_WHITE, hAlign = 0 ) => {
		if ( value ) ops.push( renewalTextOp( value, rect, color, hAlign ) );
	};
	const rowCount = renewalWalletRows( input.balance );
	const growth = renewalWalletGrowth( rowCount );
	ops.push( ...walletBoxOps( infoControl( WALLET_BACKGROUND ), rowCount, ix, iy ) );
	// The art has one heading band followed by a band per balance.
	const walletStep = renewalWalletStep( info, rowCount );
	const top = infoRect( WALLET_BACKGROUND )[1];
	const band = ( name: string, index: number ): UiRect => {
		const [x, , width, height] = infoRect( name );
		return [ x, top + index * walletStep + Math.ceil( (walletStep - height) / 2 ), width, height ];
	};
	label( input.character.name, band( "GDR_ITEM_MALL_MYINFO_NAME", 0 ), RENEWAL_GOLD );
	if ( input.character.level !== undefined ) {
		label( "Lv. " + input.character.level, band( "GDR_ITEM_MALL_MYINFO_LEVEL", 0 ), RENEWAL_WHITE, 2 );
	}
	// The wallet's three Silk rows (#4480): Silk, Earned Silk and Bonus
	// Silk, top to bottom at the authored pitch (a band of the box's art
	// apart on a grown box), captions and help from
	// foundation/ui/mall-wallet.ts. The authored box holds Silk 29, Point 50
	// and Gift Silk 69 (ifnewitemmallmyinfo.txt). The Point row is never
	// drawn: the English client hides it in the classic window
	// (CIFItemMallMyInfo_OnCreate 6BDA60, language 4), and four rows in a
	// box drawn for three crowded the last onto its edge. Earned Silk
	// (port-only, #4133) reuses the Silk row's controls and coin mark; Bonus
	// Silk takes the client's own "Bonus Silk" caption, the name the
	// classic window and the purchase dialog print, over the later string's
	// "Gift Silk". Activity Honor (port-only) comes under Bonus Silk on the
	// Point row's controls: its "P" mark is the unit honor prices print.
	const tradable = input.balance?.earnedTradable === true;
	const daily = input.balance?.dailyProgress;
	const walletRows = [
		{
			caption: copy( infoControl( WALLET_SILK.caption ).text ),
			names: WALLET_SILK,
			amount: input.balance?.silk,
			kind: "silk",
			help: silkWalletHelp( "silk", tradable )
		},
		{
			caption: EARNED_SILK_CAPTION,
			names: WALLET_SILK,
			amount: input.balance?.earnedSilk,
			kind: "earned",
			help: silkWalletHelp( "earned", tradable )
		},
		{
			caption: copy( BONUS_SILK_CAPTION_KEY ) || copy( infoControl( WALLET_GIFT_SILK.caption ).text ),
			names: WALLET_GIFT_SILK,
			amount: input.balance?.giftSilk,
			kind: "bonus",
			help: silkWalletHelp( "bonus", tradable )
		},
		{
			caption: HONOR_WALLET_CAPTION,
			names: WALLET_POINT,
			amount: input.balance?.honor,
			kind: "honor",
			help: daily ?
				`Today +${daily[0]} | Caravan +${daily[1]} | PvP +${
					daily[2]
				}. Day starts at 04:00 UTC. ${HONOR_WALLET_HELP}` :
				HONOR_WALLET_HELP
		}
	].slice( 0, rowCount );
	walletRows.forEach( ( row, index ) => {
		const shifted = ( name: string ) => band( name, index + 1 );
		label( row.caption, shifted( row.names.caption ) );
		label( String( row.amount ?? 0 ), shifted( row.names.value ), RENEWAL_GOLD, 2 );
		const markControl = infoControl( row.names.mark );
		if ( markControl.texture ) {
			push( renewalAuthoredOp( markControl, ix, shifted( row.names.mark )[1] - markControl.rect[1] ) );
		} else label( copy( markControl.text ), shifted( row.names.mark ) );
		// Port-only: hovering the row, caption to mark, says what the
		// balance is and what spends it.
		const caption = shifted( row.names.caption ),
			mark = shifted( row.names.mark ),
			value = shifted( row.names.value );
		const top = Math.min( caption[1], value[1], mark[1] );
		const bottom = Math.max( caption[1] + caption[3], value[1] + value[3], mark[1] + mark[3] );
		ops.push( {
			kind: "help",
			id: "item-mall-renewal-wallet-" + row.kind,
			text: row.help,
			rect: [ caption[0], top, mark[0] + mark[2] - caption[0], bottom - top ]
		} );
	} );
	// Buy silk and Coupon stay disabled, as the classic window's do,
	// under the box as far down as it grew.
	for ( const name of INFO_BUTTONS ) {
		const node = infoControl( name );
		const rect = infoRect( name );
		// Repurpose the two inactive cash controls as daily counters.
		if ( daily ) {
			const caravan = name === INFO_BUTTONS[0];
			const amount = daily[caravan ? 1 : 2];
			const band: UiRect = [ rect[0], rect[1] + growth, rect[2], rect[3] ];
			label( `${caravan ? "Job" : "PvP"} +${amount}`, band, amount ? RENEWAL_GOLD : RENEWAL_WHITE, 1 );
			ops.push( {
				kind: "help",
				id: caravan ? "item-mall-job-bonus" : "item-mall-pvp-bonus",
				rect: band,
				text: (caravan ?
					"Thieves +2 at the Den for 50 sale points from your own theft (player or AI trader). Contested delivery or escort +2." :
					"PvP queue win +2, loss +1. Contribute 5,000 damage or effective healing across two rounds. Both teams must fight.") +
					" Spendable Honor only. Today starts at 04:00 UTC."
			} );
			continue;
		}
		ops.push( renewalButtonOp( node, "item-mall-renewal-" + node.id, node.text ? copy( node.text ) : "", true, [
			ix,
			iy + growth
		] ) );
		label( copy( node.text ), [ rect[0], rect[1] + growth, rect[2], rect[3] ], RENEWAL_MUTED, 1 );
	}
	return ops;
}
