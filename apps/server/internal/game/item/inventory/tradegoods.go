/*
===========================================================================

tradegoods.go - stack identity: trade cargo owners and stone assimilation

The native merge check compares the recorded owner names of trade
goods before combining their quantities. A pickup or container move
must not turn another trader's goods into the destination stack's goods.

Magic and attribute stones carry their assimilation value in Plus. Natively
they stack 1, so the original never compares it; SRO_STACK_SIZES can let
them stack (port-only, #583), and a merge must then keep that value.

ForgeBound rides the same identity: a merge keeps the destination row
and rewrites only its count, so bound quantity must never pour into an
unbound row - it would come out tradeable (port-only, issue #1980).
CharacterBound (port-only, custom) rides it for the same reason.

===========================================================================
*/
package inventory

import "opensro.online/server/internal/game/item/wire"

const (
	tradeGoodsMask uint16 = 0x7fe
	tradeGoodsType uint16 = 0x46c
)

/*
================
IsTradeGoods
================
*/
func IsTradeGoods(flags uint16) bool {
	return flags&tradeGoodsMask == tradeGoodsType
}

/*
================
nativeStackIdentityMatches

The native reference comparison precedes the trade-owner string comparison.
Ordinary merchandise retains its reference-only merge policy here.
================
*/
func nativeStackIdentityMatches(a, b Item) bool {
	if a.RefObjID != b.RefObjID {
		return false
	}
	if IsTradeGoods(a.TypeFlags) || IsTradeGoods(b.TypeFlags) {
		return a.TradeOwner == b.TradeOwner
	}
	return true
}

/*
================
stackIdentityMatches

Port-only, not native: quantity transfers between value-carrying stones
must preserve assimilation, and a bound stack merges only with a bound
stack, an unbound stack only with an unbound one. Whole-container native
singles use the native identity instead; other placement paths cannot
pour into a full singleton.
================
*/
func stackIdentityMatches(a, b Item) bool {
	if !nativeStackIdentityMatches(a, b) {
		return false
	}
	if a.ForgeBound != b.ForgeBound {
		return false
	}
	if a.EarnedBought != b.EarnedBought {
		return false
	}
	if a.CharacterBound != b.CharacterBound {
		return false
	}
	// A merge keeps the destination row: two rentals of the same item
	// with different clocks must never pour into one row (#4240).
	if a.RentExpiresUnix != b.RentExpiresUnix {
		return false
	}
	if wire.EtcCarriesPlusByte(a.TypeFlags) || wire.EtcCarriesPlusByte(b.TypeFlags) {
		return a.Plus == b.Plus
	}
	return true
}

/*
================
WholeStackIdentityMatches

The client's CPSMission_MergeOrSwapItems exchanges counts even at cap
one (its arms at client 756A99..756AD5 and 756BF4..756C14); the client's
CItem_MatchesItem does not compare Plus. Retained stacks after rollback
still need the port-only value guard, or a count exchange changes
assimilation stock. The bound guard covers the singleton shortcut too:
native had no bound row to compare, and a mixed pair must fall through
to the plain row swap so each row keeps its own mark. Exported because
the COS door (action/costransfer.go) must know whether a destination
row merges or swaps before it judges the row a swap displaces (#5677);
the transfer and the door share this one test so they cannot drift.
================
*/
func WholeStackIdentityMatches(a, b Item, stackCap uint16) bool {
	if stackCap == 1 && a.Quantity == 1 && b.Quantity == 1 {
		return a.ForgeBound == b.ForgeBound && a.EarnedBought == b.EarnedBought && a.CharacterBound == b.CharacterBound &&
			a.RentExpiresUnix == b.RentExpiresUnix && nativeStackIdentityMatches(a, b)
	}
	return stackIdentityMatches(a, b)
}
