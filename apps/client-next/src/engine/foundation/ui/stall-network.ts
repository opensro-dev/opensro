/*
===========================================================================

stall-network.ts - what the stall network windows show

The three search combos, the result rows' order and level column, for both
looks of the window (hud/stall-network-window.ts). The search being composed
is a StallNetworkDraft; hud/stall-hud.ts holds it.

===========================================================================
*/
import type { StallListing } from "@/engine/foundation/gameplay/stall";
import type { StallNetworkCategory } from "./stall-network-categories";

// CIFStallNetwork's combos: large (41), medium (42) and small (43)
// categories; 0 is none open.
export const STALL_COMBO_LARGE = 41;
export const STALL_COMBO_MEDIUM = 42;
export const STALL_COMBO_DEGREE = 43;
// CIFStallNetwork_OnCreate: CIFComboBox_SetVisibleRowCount( combo, 0xC ) on each.
export const STALL_COMBO_ROWS = 12;
// A combo's value before a category is chosen, and the degree combo's "any" row.
const STALL_SCAN_SELECT = "UIIT_CTL_WARENETWORK_SCAN_SELECT";
const STALL_SCAN_END = "UIIT_CTL_WARENETWORK_SCAN_END";
// The level column counts the item's first requirement only when it is the level.
const REQUIREMENT_LEVEL = 1;

/*
================
StallNetworkCombo

One search combo as a stall network window shows it.
================
*/
export interface StallNetworkCombo {
	readonly id: number;
	readonly entries: readonly string[];
	readonly value: string;
	readonly disabled: boolean;
}

/*
================
StallNetworkDraft

The search being composed: indexes into the category tree (-1 for
none), the degree (0 for any), the open combo and the chosen result row.
================
*/
export interface StallNetworkDraft {
	readonly large: number;
	readonly medium: number;
	readonly degree: number;
	readonly combo: number;
	// The open list's top item (its scroll position).
	readonly comboFirst: number;
	readonly row: number;
	readonly sort: StallNetworkSort;
	readonly ascending: boolean;
}

// The result columns' sort buttons (ids 60..64).
export type StallNetworkSort = "number" | "name" | "quantity" | "level" | "price";

/*
================
stallNetworkOrder

The result rows' indexes in the chosen column order; the number column
is the server's order. levels holds each row's required level.
================
*/
export function stallNetworkOrder(
	rows: readonly StallListing[],
	draft: StallNetworkDraft,
	levels: readonly number[]
): number[] {
	const key = ( row: StallListing, index: number ): number | string | bigint => {
		switch ( draft.sort ) {
			case "name":
				return row.item.name ?? "";
			case "quantity":
				return row.quantity;
			case "level":
				return levels[index] ?? 0;
			case "price":
				return row.price;
			case "number":
				return 0;
		}
	};
	const order = rows.map( ( _, index ) => index );
	if ( draft.sort === "number" ) return draft.ascending ? order : order.reverse();
	return order.sort( ( a, b ) => {
		const x = key( rows[a]!, a ), y = key( rows[b]!, b );
		if ( x === y ) return a - b;
		return (x < y ? -1 : 1) * (draft.ascending ? 1 : -1);
	} );
}

/*
================
stallListingLevel

A network row's required level, the one the level column shows and
sorts by: the item's first requirement when that is the level,
otherwise 0 (the column stays empty).
================
*/
export function stallListingLevel( row: StallListing ): number {
	const fields = row.item.tooltip?.fields;
	return fields?.reqLevelType1 === REQUIREMENT_LEVEL ? fields.requiredLevel ?? 0 : 0;
}

/*
================
stallNetworkCombos

The three search combos (large, medium and degree) with their entries,
shown value and whether they can open, for both stall network windows
(the v1.150 one and the port-only v1.696 one). copy resolves a text key.
================
*/
export function stallNetworkCombos(
	draft: StallNetworkDraft,
	roots: readonly StallNetworkCategory[] | null,
	copy: ( key: string ) => string
): StallNetworkCombo[] {
	const large = roots?.[draft.large], medium = large?.children[draft.medium];
	const choose = copy( STALL_SCAN_SELECT ), any = copy( STALL_SCAN_END );
	const degrees = Array.from( { length: medium?.degrees ?? 0 }, ( _, i ) => String( i + 1 ) );
	return [
		{
			id: STALL_COMBO_LARGE,
			entries: (roots ?? []).map( row => copy( row.label ) ),
			value: large ? copy( large.label ) : choose,
			disabled: !roots
		},
		{
			id: STALL_COMBO_MEDIUM,
			entries: (large?.children ?? []).map( row => copy( row.label ) ),
			value: medium ? copy( medium.label ) : choose,
			disabled: !large
		},
		{
			id: STALL_COMBO_DEGREE,
			entries: [ any, ...degrees ],
			value: draft.degree ? String( draft.degree ) : any,
			disabled: !medium?.degrees
		}
	];
}
