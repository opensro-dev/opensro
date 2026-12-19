/*
===========================================================================

disposal.ts - port-only merchant warnings and deliberate pet retirement

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { UiEvent } from "@/engine/contracts/ui";
import { SHOP_CURRENCY_GOLD, type ShopState } from "@/engine/foundation/gameplay/commerce";
import {
	merchantBinding,
	merchantSelection,
	type MerchantSelection,
	merchantCommand,
	merchantRows,
	merchantQuote
} from "./merchant";

import { isGachaVoucher } from "./gacha-window";

const LARGE_PURCHASE = 100_000_000n;
const HALF_BALANCE_MINIMUM = 10_000_000n;
const DOUBLE = 2n;
const VARIABLE = "variable";
type Game = NonNullable<import("@/engine/contracts/ui").UiView["gameplay"]>;
const RETIRE = "RETIRE";
const YES = "shop-warning-confirm", NO = "shop-warning-cancel";

export interface MerchantWarning {
	selection: MerchantSelection;
	name: string;
	quick: boolean;
	purchase?: { gold: string; total: bigint; resale: string; cargo: boolean; };
	disposal?: string;
	quantity?: number;
	retire?: boolean;
	voucher?: boolean;
	typed?: string;
}

/*
================
warningInput

A held Enter must never carry a sale through the destruction warning.
================
*/
export function warningInput( p: MerchantWarning, e: UiEvent, composing: boolean ) {
	if ( e.kind === "activate" && e.id === NO || e.kind === "key" && e.code === "Escape" ) return "cancel";
	if ( e.kind === "activate" && e.id === YES ) return !p.retire || p.typed === RETIRE ? "accept" : "consume";
	if ( e.kind === "key" && !composing ) {
		if ( !p.disposal && !p.purchase && e.code === "Enter" ) return "accept";
		if ( p.retire ) p.typed = retirementKey( p.typed ?? "", e.code );
	}
	return [ "key", "activate", "double-activate", "right-activate", "scroll", "drag", "drag-end", "edit" ].includes(
			e.kind
		) ?
		"consume" :
		"pass";
}

/*
================
retirementKey
================
*/
function retirementKey( s: string, code: string ) {
	if ( code === "Backspace" ) return s.slice( 0, -1 );
	if ( !/^Key[A-Z]$/.test( code ) ) return s;
	const next = s + code.slice( -1 );
	return RETIRE.startsWith( next ) ? next : "";
}

/*
================
warningMatches
================
*/
export function warningMatches( p: MerchantWarning, shop: ShopState | undefined, item: InventoryItem | undefined ) {
	const s = p.selection;
	if (
		!shop || shop.error || !item || s.kind !== "sell" || s.npc !== shop.npc || s.cosGid !== shop.cosGid ||
		s.slot !== item.slot || merchantBinding( item ) !== s.binding
	) return false;
	return !p.disposal ||
		shop.saleQuotes?.some( q => q.slot === item.slot && q.disposal === p.disposal && q.refObjId === item.refObjId );
}

/*
================
warningBox
================
*/
export function warningBox( p: MerchantWarning, locked: boolean, caption: string, normal: string ) {
	const lines = p.purchase ? purchaseLines( p, p.purchase ) : p.disposal ?
		[ p.name + "  x " + p.quantity, "Permanent. No refund or buyback.", "You receive 0 gold." ] :
		[ normal.replace( "%s", p.name ) ];
	if ( p.voucher ) lines.push( "Prize lost! Redeem at Gori instead." );
	if ( p.retire ) lines.push( "Type RETIRE to confirm  " + (p.typed ?? "").padEnd( RETIRE.length, "_" ) );
	return {
		title: p.purchase ? "Confirm purchase" : p.retire ? "Retire companion" : p.disposal ? "Destroy item" : caption,
		lines,
		...(p.disposal ?
			{
				colors: [ [ 1, 0.83, 0.47, 1 ], [ 1, 0.47, 0.44, 1 ], [ 0.93, 0.93, 0.93, 1 ], [
					1,
					0.83,
					0.47,
					1
				] ] as const
			} :
			{}),
		yes: YES,
		no: NO,
		yesDisabled: locked || !!p.retire && p.typed !== RETIRE
	};
}

/*
================
disposalWarning
================
*/
export function disposalWarning(
	selection: MerchantSelection,
	quote: NonNullable<ReturnType<typeof merchantQuote>>
): MerchantWarning {
	return {
		selection,
		name: quote.item.name ?? "",
		quick: false,
		disposal: quote.disposal,
		quantity: quote.quantity,
		voucher: "typeFlags" in quote.item && isGachaVoucher( quote.item.typeFlags ),
		retire: quote.retire
	};
}

/*
================
purchaseLines
================
*/
function purchaseLines( p: MerchantWarning, bill: NonNullable<MerchantWarning["purchase"]> ) {
	return [
		p.name + " x " + p.quantity,
		"Cost: " + bill.total.toLocaleString( "en-US" ) + " gold",
		"Gold left: " + (BigInt( bill.gold ) - bill.total).toLocaleString( "en-US" ),
		"NPC resale: " + bill.resale
	];
}

/*
================
purchaseWarning

Price the whole order, including multi-stack specialty cargo, before any packet.
================
*/
export function purchaseWarning(
	selection: MerchantSelection,
	quantity: number,
	game: Game,
	cargo = false
): MerchantWarning | null {
	const gold = game.progression?.gold;
	if ( selection.kind !== "buy" || !gold || !game.shop ) return null;
	const offer = game.shop.offers.find( row => row.tab === selection.tab && row.slot === selection.slot );
	if ( !offer?.resale || (offer.currency ?? SHOP_CURRENCY_GOLD) !== SHOP_CURRENCY_GOLD ) return null;
	const total = BigInt( offer.price ) * BigInt( quantity );
	if ( total < LARGE_PURCHASE && (total < HALF_BALANCE_MINIMUM || total * DOUBLE < BigInt( gold )) ) return null;
	const resale = offer.resale === VARIABLE ?
		"Varies" :
		(BigInt( offer.resale ) * BigInt( quantity )).toLocaleString( "en-US" ) + " gold";
	return { selection, name: offer.name, quick: false, quantity, purchase: { gold, total, resale, cargo } };
}

/*
================
purchaseCurrent

A stale balance, item, tax, quantity, merchant or transport voids consent.
================
*/
export function purchaseCurrent( p: MerchantWarning, game: Game, quantity: number ) {
	const s = p.selection, shop = game.shop;
	if (
		!p.purchase || !shop || shop.error || game.inventoryPending || game.target !== s.npc || shop.npc !== s.npc ||
		s.kind !== "buy" || s.cosGid !== shop.cosGid || p.quantity !== quantity ||
		game.progression?.gold !== p.purchase.gold
	) return false;
	const offer = shop.offers.find( row => row.tab === s.tab && row.slot === s.slot );
	if ( !offer || merchantBinding( offer ) !== s.binding || p.purchase.total > BigInt( p.purchase.gold ) ) {
		return false;
	}
	return p.purchase.cargo ||
		!!merchantQuote( s, shop, merchantRows( game ), String( quantity ), p.purchase.gold )?.valid;
}

/*
================
quickPurchase

Ctrl-click must follow the same quote and confirmation path as the quantity dialog.
================
*/
export function quickPurchase( game: Game, index: number ) {
	const shop = game.shop, offer = shop?.offers[index];
	if ( !shop || !offer ) return null;
	const rows = merchantRows( game ), selection = merchantSelection( "buy", index, shop, rows );
	const count = (offer.contents?.length ?? 1) > 1 ?
		1 :
		Math.min( offer.maxStack, offer.purchaseLimit ?? offer.maxStack );
	if ( !selection || !merchantQuote( selection, shop, rows, String( count ), game.progression?.gold )?.valid ) {
		return null;
	}
	const warning = purchaseWarning( selection, count, game );
	return warning ? { warning } : { command: merchantCommand( selection, count ) };
}

/*
================
merchantCheckout

Validate and price the current dialog, including deliberate disposal.
================
*/
export function merchantCheckout( game: Game, selection: MerchantSelection, draft: string ) {
	if ( game.inventoryPending || game.target !== selection.npc ) return null;
	const quote = merchantQuote( selection, game.shop, merchantRows( game ), draft, game.progression?.gold );
	if ( !quote?.valid ) return null;
	const warning = quote.disposal ?
		disposalWarning( selection, quote ) :
		purchaseWarning( selection, quote.quantity, game );
	return warning ? { warning } : { command: merchantCommand( selection, quote.quantity ) };
}
