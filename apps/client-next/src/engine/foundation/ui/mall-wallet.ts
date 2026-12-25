/*
===========================================================================

mall-wallet.ts - the mall wallet's captions and hover help (port-only)

The port's mall wallet holds three Silk balances (#4133), and players
could not tell them apart (#4480). This module is the one owner of what
each balance is called and what its hover help says; the classic Item
Mall (runtime/ui/ui.ts) and the renewal Item Mall
(runtime/ui/hud/renewal-mall-view.ts) both draw from it.

  * Silk: the starter Silk, staff grants and consignment market sales
    (store creditSilkTx). Mall goods it pays for are account-bound.
  * Earned Silk: the hourly play credit (action/betasilk.go). Purchases
    spend it first; a purchase paid wholly with it is tradable while the
    shard allows it (SRO_EARNED_SILK_TRADABLE, item-mall-layout.ts).
  * Bonus Silk: rewards such as referrals (store creditGiftSilkTx). The
    Item Mall takes it; the consignment market never does.

Not native: no v1.150 string names earned Silk or explains a balance, so
the earned caption and every help line are the port's own. Bonus Silk
keeps the client's own caption (UIIT_CTL_SILK_INQUIRY_GIFT_SILK, "Bonus
Silk"), the name the purchase dialog already prints.

The hourly rate and the cap are shard settings, so no help names them.

  * Activity Honor (port-only, custom, owner 2026-12-11): the balance the
    Honor Shop's goods are paid from, shown under Bonus Silk while the
    mall sells them (foundation/ui/mall-honor.ts). No client string names
    the balance, so its caption is the port's, as the shop's is.

===========================================================================
*/

// The earned row's caption, cased like the client's "Bonus Silk".
export const EARNED_SILK_CAPTION = "Earned Silk";

// The client's own caption for the gift balance: "Bonus Silk".
export const BONUS_SILK_CAPTION_KEY = "UIIT_CTL_SILK_INQUIRY_GIFT_SILK";

// A classic My information row: its caption, black box and unit controls
// (ifitemmallmyinfo). Earned Silk rides the Point row's place.
export type MallWalletRow = readonly [caption: number, box: number, unit: number];
const MALL_SILK_ROW = [ 20, 6, 13 ] as const;
const MALL_BONUS_SILK_ROW = [ 21, 16, 15 ] as const;
const MALL_EARNED_SILK_ROW = [ 22, 17, 19 ] as const;

// "paid" is bought Silk, on a shard with SRO_PAID_SILK (port-only, custom).
export type SilkWalletKind = "silk" | "earned" | "bonus" | "paid";

// The Activity Honor row's caption and help: the balance's own name in
// the port (the Honor Shop and the HUD call it Activity Honor). The row
// itself shows the balance: no player command reads it (/HONOR is GM
// tooling), so the help never sends a player to one.
export const HONOR_WALLET_CAPTION = "Activity Honor";
export const HONOR_WALLET_HELP =
	"Activity Honor: this row is your balance, earned by playing. Purchases bind to this character. Some also cost gold. For trade and thief points, open Features > Job Honor Rank.";

const SILK_HELP =
	"Silk: your main balance, from starter Silk, staff grants and your consignment market sales. Item Mall goods it pays for are account-bound.";
const PAID_SILK_HELP = "Silk: Silk you bought. Items it pays for are bound to your account or to the buying character.";
const EARNED_SILK_HELP = "Earned Silk: Silk you earn by playing in the world. Purchases spend it first.";
const EARNED_SILK_TRADABLE_HELP =
	" Limited offers bind to the buying character. Other goods paid for wholly with Earned Silk can be traded.";
const BONUS_SILK_HELP =
	"Bonus Silk: Silk from rewards such as referrals. Spend it in the Item Mall; the consignment market does not take it.";

/*
================
silkWalletHelp

The hover help for one wallet row. earnedTradable is the shard's earned
purchase rule (the mall state's earnedTradable): only while it holds does
the earned help promise tradable goods.
================
*/
export function silkWalletHelp( kind: SilkWalletKind, earnedTradable: boolean ): string {
	if ( kind === "silk" ) return SILK_HELP;
	if ( kind === "paid" ) return PAID_SILK_HELP;
	if ( kind === "bonus" ) return BONUS_SILK_HELP;
	return earnedTradable ? EARNED_SILK_HELP + EARNED_SILK_TRADABLE_HELP : EARNED_SILK_HELP;
}

/*
================
mallWalletHelpRows

The classic window's hover rows: a control id, the row it covers, its help.
================
*/
export function mallWalletHelpRows( tradable: boolean ): readonly (readonly [string, MallWalletRow, string])[] {
	return [
		[ "item-mall-silk", MALL_SILK_ROW, silkWalletHelp( "silk", tradable ) ],
		[ "item-mall-bonus-silk", MALL_BONUS_SILK_ROW, silkWalletHelp( "bonus", tradable ) ],
		[ "item-mall-earned-silk", MALL_EARNED_SILK_ROW, silkWalletHelp( "earned", tradable ) ]
	];
}
