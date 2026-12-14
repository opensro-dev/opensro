/*
===========================================================================

disposal.ts - port-only merchant warnings and deliberate pet retirement

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { UiEvent } from "@/engine/contracts/ui";
import type { ShopState } from "@/engine/foundation/gameplay/commerce";
import { merchantBinding, type MerchantSelection, type merchantQuote } from "./merchant";

import { isGachaVoucher } from "./gacha-window";

const RETIRE = "RETIRE";
const YES = "shop-warning-confirm", NO = "shop-warning-cancel";

export interface MerchantWarning {
	selection: MerchantSelection;
	name: string;
	quick: boolean;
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
		if ( !p.disposal && e.code === "Enter" ) return "accept";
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
	const lines = p.disposal ?
		[ p.name + "  x " + p.quantity, "Permanent. No refund or buyback.", "You receive 0 gold." ] :
		[ normal.replace( "%s", p.name ) ];
	if ( p.voucher ) lines.push( "Prize lost! Redeem at Gori instead." );
	if ( p.retire ) lines.push( "Type RETIRE to confirm  " + (p.typed ?? "").padEnd( RETIRE.length, "_" ) );
	return {
		title: p.retire ? "Retire companion" : p.disposal ? "Destroy item" : caption,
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
