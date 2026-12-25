/*
===========================================================================

item-mall.ts - authoritative mall merchandise and client presentation choices

The catalogue identifies a package by its native shop address. Monetary values
are integer game currencies. Funding services are outside this contract.

===========================================================================
*/

/*
================
MallBadge

The later client's N/H/R mark on the goods (issue #3257; native
v1.696, #3916): "new", "hot" or "recommended". The server stamps it
with its later categories (SRO_MALL_CATEGORIES, on unless an operator
opts out) and every mall window draws it; the v1.150 catalogue
carries no badge.
================
*/
export type MallBadge = "new" | "hot" | "recommended";

/*
================
MallGender

A package's wearer sex (port-only, issue #4480): the server reads it
from a content item's own ReqGender (0 female, 1 male), never from a
package or item name. Absent on ungendered packages and against
servers predating the field.
================
*/
export type MallGender = "male" | "female";

/*
================
MallOffer
================
*/
export interface MallOffer {
	readonly currencyMask: number;
	readonly group: number;
	readonly shop: number;
	readonly tab: number;
	readonly slot: number;
	readonly packageId: number;
	readonly name: string;
	readonly description: string;
	readonly icon: string;
	readonly silk: number;
	readonly giftSilk: number;
	readonly allowsPoints: boolean;
	readonly purchaseLimit: number;
	readonly itemIds: readonly number[];
	readonly badge?: MallBadge;
	readonly gender?: MallGender;
	// How many of its one item the package delivers when more than one
	// (the "_11" packs); absent for a single or a bundle (mallTitle).
	readonly count?: number;
	// How many days a rental package lends its item (the later mall's
	// 1, 7 and 28 day packages); absent for goods sold to keep.
	readonly rentDays?: number;
	// The codename of the attack-pet or Fellow scroll the package delivers
	// (port-only, #6613), for its skills on the tooltip.
	readonly petScroll?: string;
	// Port-only, custom (owner 2026-12-11): an Honor Shop good back in
	// the mall costs Activity Honor and gold, never silk (server
	// itemmall_honor.go, foundation/ui/mall-honor.ts). Absent on every
	// silk offer.
	readonly earnedDays?: number;
	readonly starterSilk?: boolean;
	readonly styleBound?: true;
	// Sealed whatever silk pays (SRO_MALL_SILK_PETS, server mallsilkpets.go).
	readonly accountBound?: true;
	readonly premiumFamily?: boolean;
	readonly availableAt?: number;
	readonly prestige?: boolean;
	readonly accountSupply?: boolean;
	readonly honor?: number;
	readonly gold?: number;
	// Port-only, custom (server itemmall_free.go): the Silk this buyer does not
	// pay for a good its account may take once for nothing; silk is then 0.
	readonly worth?: number;
}

/*
================
MallTab
================
*/
export interface MallTab {
	readonly shop: number;
	readonly tab: number;
	readonly category: string;
	readonly label: string;
}

/*
================
MallState

Balances and completion revisions are publications, never optimistic UI edits.
================
*/
export interface MallState {
	readonly dailyProgress?: readonly number[];
	readonly tabs: readonly MallTab[];
	readonly offers: readonly MallOffer[];
	readonly silk: number;
	// The earned half of the port's two Silk balances (#4133): the
	// playtime-earned credits a purchase draws first. silk stays the
	// granted half; a purchase paid wholly from earnedSilk is tradable
	// while earnedTradable holds (SRO_EARNED_SILK_TRADABLE).
	readonly earnedSilk: number;
	readonly earnedTradable: boolean;
	// Silk is only bought and all free Silk is giftSilk (SRO_PAID_SILK):
	// earnedSilk stays zero and the wallet shows no row for it.
	readonly paidSilk?: true;
	readonly giftSilk: number;
	readonly points: number;
	// The buyer's Activity Honor while the mall sells goods for it
	// (port-only); absent otherwise.
	readonly honor?: number;
	readonly pending: boolean;
	readonly revision: number;
	// How many lists the server sent unasked (port-only, server
	// itemmall_free.go). The revision stays with the answers to requests.
	readonly pushes?: number;
	readonly error?: string;
}

/*
================
MallSilkList

The mall's two recorded-movement lists (#3916): "buy" is the Buying
list (recorded uses), "receive" the later client's Obtained list
(recorded silk credits). Both are native v1.696 window pages; the port
answers their inquiries on its control transport (#2269).
================
*/
export type MallSilkList = "buy" | "receive";

/*
================
MallSilkHistoryRow

One recorded silk movement. At is whole unix seconds, charged is silk
plus gift silk moved (spent on the Buying list, granted on the
Obtained list), newest first in MallSilkHistoryState. The rest is the
detail (port-only, SRO_PAID_SILK): giftSilk is the charge's Bonus Silk
part, good the bought good's name key and quantity how many.
================
*/
export interface MallSilkHistoryRow {
	readonly at: number;
	readonly charged: number;
	readonly giftSilk?: number;
	readonly good?: string;
	readonly quantity?: number;
}

/*
================
MallSilkHistoryState

One list's last inquiry: the list and period asked (0..3, the native
combo's 1 day, 7 days, 1 month, 3 months), its recorded movements and
the whole period's total, which the row cap never trims. Port-only
publication: the v1.150 window's Inquire is an empty stub and no packet
exists, so the port answers on its control transport (#2269).
================
*/
export interface MallSilkHistoryState {
	readonly list: MallSilkList;
	readonly period: number;
	readonly total: number;
	readonly rows: readonly MallSilkHistoryRow[];
	readonly pending: boolean;
}

/*
================
MallPreviewState

Presentation resolves body compatibility; the UI owns the requested outfit.
sockets names the avatar socket of every avatar item, of any body. clash is a
piece that cannot be seen together with the one tried on last.
================
*/
export interface MallPreviewState {
	readonly gid?: number;
	readonly wearable: readonly number[];
	readonly sockets?: Readonly<Record<number, number>>;
	readonly clash?: number;
}
