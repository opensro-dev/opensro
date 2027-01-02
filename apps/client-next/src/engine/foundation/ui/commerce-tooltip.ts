/*
===========================================================================

commerce-tooltip.ts - authoritative prices at the tooltip context boundary

An item describes its properties; an offer describes the transaction price.
Keep these separate so identical item instances in different shops, packages,
and buyback entries do not inherit a cached or guessed price. An own item
shows what the open shop pays for it, or what the repair hammer costs.

===========================================================================
*/

import type { GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import type { MallOffer } from "@/engine/contracts/item-mall";
import {
	SHOP_CURRENCY_ARENA_COIN,
	SHOP_CURRENCY_GUILD_POINT,
	SHOP_CURRENCY_HONOR,
	type ShopPrice,
	type ShopState
} from "@/engine/foundation/gameplay/commerce";
import { itemRepairCost, repairOptionsAllow, repairPriced } from "@/engine/foundation/gameplay/repair";
import { accountSupplyOffer, mallHonorOffer, mallHonorTooltipLines } from "./mall-honor";
import { merchantSaleQuantity } from "./merchant";
import type { TooltipRow } from "./tooltip-rows";

const PRICE_COLOR = 0xffffffff;
// The hovered controls that hold the player's own items: the bag and the
// worn gear, the bag beside an open transport, and the pet's or the
// transport's own bag.
const BAG_SLOT = "slot:";
const TRANSPORT_BAG_SLOT = "cos-player:";
const COS_SLOT = "cos-slot:";
// The mall price lines' words (the client's text table): the caption,
// the charged silk's unit and the received gift silk's.
const MALL_ROLL_OF_CLOTH_KEY = "UIIT_STT_ROLL_OF_CLOTH";
const MALL_SILK_KEY = "UIIT_STT_SILKMALL_SILK";
const MALL_GIFT_SILK_KEY = "UIIT_CTL_SILK_INQUIRY_GET_SILK";

/*
================
CommerceLabels

The localized words of a price line.
================
*/
export interface CommerceLabels {
	readonly price: string;
	// PARAM_REPAIRING_CHARGES, the armed hammer's line over an own item.
	readonly repair?: string;
	readonly gold: string;
	readonly honor: string;
	readonly point: string;
	readonly guildPoint: string;
	readonly guildPointUnit: string;
	// The Devil's Spirit goods price in honor since the #5860 fold, so
	// no token words remain for a caller to pass.
	// Port-only (#3910, the shard's SRO_BATTLE_ARENA): the arena coin row's
	// word, the later client's UIIT_MSG_ARENA_HONORMEDAL ("Arena Coin").
	readonly arenaCoin?: string;
	// Its unit word: the later client's price panel pairs the coin's name
	// with UIIT_STT_UNIT (VSRO 7C1E10), as it pairs the honor point's with
	// UIIT_STT_SILKMALL_P_POINT; the two sit in separate cells, so a space.
	readonly arenaCoinUnit?: string;
	// Port-only (SRO_ACTIVITY_HONOR): the word before the Activity Honor
	// balance an honor offer shows ("You hold"); no v1.150 string names a
	// held honor balance in the shop.
	readonly held?: string;
}

/*
================
CommerceHover

The hovered control, the item it shows, the open pet window's owner and
whether the repair hammer is in hand.
================
*/
export interface CommerceHover {
	readonly id: string;
	readonly item?: InventoryItem;
	readonly cosGid?: number;
	readonly repairing?: boolean;
}

/*
================
ownItemLine

Native 5592B0 over an own item (panes 46, 47 and 7A): the hammer in hand
shows the repair cost of anything it may repair (5593E3..559440), 0 when
whole; otherwise an open shop (559395, 69B060) shows what the merchant pays
for the stack (5595BA, 559969). Both print "%s %d", with no colon and no unit.

The server's own quote is the price, so tax, bound items at 0 gold and the
party's share of trade goods read as the sale will pay. A slot without a
quote shows none: goods this merchant refuses, and worn gear, which the
server never quotes (the original prices that too).
================
*/
function ownItemLine( hover: CommerceHover, shop: ShopState | undefined, labels: CommerceLabels ): string | null {
	const { id, item } = hover, prefix = id.slice( 0, id.indexOf( ":" ) + 1 );
	if ( !item || prefix !== BAG_SLOT && prefix !== TRANSPORT_BAG_SLOT && prefix !== COS_SLOT ) return null;
	if ( hover.repairing && labels.repair && repairPriced( item ) && repairOptionsAllow( item ) ) {
		return `${labels.repair} ${itemRepairCost( item )}`;
	}
	const owner = prefix === COS_SLOT ? hover.cosGid ?? 0 : 0, quantity = merchantSaleQuantity( item );
	const quote = shop?.saleQuotes?.find( row =>
		row.slot === item.slot && row.refObjId === item.refObjId && (row.cosGid ?? 0) === owner
	);
	if ( !quote || quantity < 1 ) return null;
	const total = quote.totals ? quote.totals[quantity - 1] : BigInt( quote.price ) * BigInt( quantity );
	return total === undefined ? null : `${labels.price} ${total}`;
}

/*
================
commerceTooltip

Native 5592B0 appends the active slot's transaction price after item details.
Its package branch at 559AF6 prices the package once, not each contained item.
The server's decimal-string quote already includes merchant adjustments;
preserve it without narrowing 64-bit gold through a JavaScript number. An
honor-priced package (payment index 5) prints "%s : %I64d%s" with
UIIT_STT_TC_HONOR_POINT and UIIT_STT_SILKMALL_P_POINT (559FA8). A package
with several price rows gets one line each, in payment order (559AF6 walks
indexes 0..5): gold, then guild points (index 3, UIIT_STT_GUILD_POINT and
UIIT_STT_GUILD_POINT_GP), then honor.
================
*/
export function commerceTooltip(
	hover: CommerceHover,
	game: Pick<GameplayState, "shop">,
	labels: CommerceLabels
): readonly TooltipRow[] {
	const { id } = hover, shop = game.shop?.error ? undefined : game.shop;
	const own = ownItemLine( hover, shop, labels );
	if ( own ) return [ { value: " ", color: 0 }, { value: own, color: PRICE_COLOR } ];
	if ( !shop ) return [];
	let rows: readonly ShopPrice[] = [];
	if ( id.startsWith( "shop-offer:" ) ) {
		const offer = shop.offers[Number( id.slice( "shop-offer:".length ) )];
		if ( offer ) rows = offer.prices ?? [ { currency: offer.currency ?? 0, amount: offer.price } ];
	} else if ( id.startsWith( "shop-buyback:" ) ) {
		const price = shop.buyback?.[Number( id.slice( "shop-buyback:".length ) )]?.price;
		if ( price !== undefined ) rows = [ { currency: 0, amount: price } ];
	}
	if ( !rows.length ) return [];
	const lines = rows.map( row => ({ value: priceLine( row, labels ), color: PRICE_COLOR }) );
	// Port-only (SRO_ACTIVITY_HONOR): an honor offer also shows the
	// Activity Honor balance it is paid from, in the price line's unit.
	const honor = rows.some( row => row.currency === SHOP_CURRENCY_HONOR );
	if ( honor && labels.held && shop.honorPoints !== undefined ) {
		lines.push( { value: `${labels.held} : ${shop.honorPoints}${labels.point}`, color: PRICE_COLOR } );
	}
	return [ { value: " ", color: 0 }, ...lines ];
}

/*
================
priceLine
================
*/
function priceLine(
	row: ShopPrice,
	labels: CommerceLabels
) {
	if ( row.currency === SHOP_CURRENCY_HONOR ) return `${labels.honor} : ${row.amount}${labels.point}`;
	if ( row.currency === SHOP_CURRENCY_ARENA_COIN ) {
		return `${labels.arenaCoin ?? ""} : ${row.amount} ${labels.arenaCoinUnit ?? ""}`.trimEnd();
	}
	if ( row.currency === SHOP_CURRENCY_GUILD_POINT ) {
		return `${labels.guildPoint} : ${row.amount}${labels.guildPointUnit}`;
	}
	return `${labels.price} : ${row.amount} ${labels.gold}`;
}

/*
================
mallTitle

The goods' title wherever the mall names them (card, popup, purchase
question, tooltip): the localized name, for a pack the count it
delivers, and for a rental the days it lends the item, so the single
scroll and its pack of eleven, or a dress kept and the same dress for
1, 7 or 28 days, never read the same. The native package names carry
neither (owner-reported, 2026-11-28 and 2026-12-10: players saw "the
same dresses and hats at different prices"; fixed, not copied).
================
*/
export function mallTitle( name: string, offer: Pick<MallOffer, "count" | "rentDays"> ): string {
	const count = offer.count ? ` (x${offer.count})` : "";
	const days = offer.rentDays ? ` (${offer.rentDays} ${offer.rentDays === 1 ? "day" : "days"})` : "";
	return `${name}${count}${days}`;
}

/*
================
mallTooltipRows

The item-mall leg of 5592B0 (pane 0xf): the package price object's silk
rows, "%s : %I64d%s" under the ROLL_OF_CLOTH caption - charged silk
(+0x8, SILKMALL_SILK) and received gift silk (+0xC,
SILK_INQUIRY_GET_SILK) - each only where its currency bit is authored,
at zero as elsewhere (mallCurrencyRows). The object's guild and war
rows cannot occur here: a silk offer admits mask bits 2/4/16 only
(item-mall-catalog.ts). Port-only (owner 2026-12-11): an Honor Shop good
back in the mall prints the object's gold and honor rows instead, as the
shop does (mall-honor.ts). copy reads the client's text table.
================
*/
export function mallTooltipRows(
	offer: MallOffer,
	copy: ( key: string ) => string
): readonly TooltipRow[] {
	const lines = mallHonorOffer( offer ) ? mallHonorTooltipLines( offer, copy ) : [];
	if ( offer.styleBound ) lines.push( "Silk only. Character-bound. No resale." );
	if ( offer.accountBound ) lines.push( "Account-bound, also when Earned Silk pays." );
	if ( offer.earnedDays ) {
		lines.push(
			offer.starterSilk ?
				"Starter or Earned Silk \u00b7 Character-bound" :
				"Earned Silk only \u00b7 Character-bound",
			`One purchase per character every ${offer.earnedDays === 1 ? "24 hours" : offer.earnedDays + " days"}`
		);
	}
	if ( offer.availableAt ) {
		lines.push(
			`Next purchase: ${
				new Date( offer.availableAt * 1000 ).toISOString().slice( 0, 16 ).replace( "T", " " )
			} UTC`
		);
	}
	if ( offer.prestige ) lines.push( "Winter collection \u00b7 Character-bound" );
	if ( accountSupplyOffer( offer ) ) {
		lines.push( "Gold only \u00b7 Account-bound", "Share via personal storage. No resale." );
	} else if ( offer.honor === 0 ) lines.push( "Gold only \u00b7 Character-bound" );
	const caption = copy( MALL_ROLL_OF_CLOTH_KEY );
	if ( offer.currencyMask & 2 ) lines.push( `${caption} : ${offer.silk}${copy( MALL_SILK_KEY )}` );
	if ( offer.currencyMask & 4 ) lines.push( `${caption} : ${offer.giftSilk}${copy( MALL_GIFT_SILK_KEY )}` );
	if ( !lines.length ) return [];
	return [
		{ value: " ", color: 0 },
		...lines.map( value => ({ value, color: PRICE_COLOR }) )
	];
}
