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

None of those marks reaches the client, which merges by the visible
identity alone; a move that would merge two rows the marks keep apart
is refused (hiddenMarkMergeRefused, #6120).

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
visibleStackIdentityMatches

The merge identity the client can see: the native comparison and the
stone's plus (port-only, #583). The client's sameStackIdentity
(container-transfer.ts) is this rule plus the two hidden marks its rows
do carry (the binding and the rental clock), so it never plans a merge
that hiddenMarksMatch refuses on those; a pair that passes this rule
alone may still be one the client would merge, which is why
hiddenMarkMergeRefused refuses rather than swaps.
================
*/
func visibleStackIdentityMatches(a, b Item) bool {
	if !nativeStackIdentityMatches(a, b) {
		return false
	}
	if wire.EtcCarriesPlusByte(a.TypeFlags) || wire.EtcCarriesPlusByte(b.TypeFlags) {
		return a.Plus == b.Plus
	}
	return true
}

/*
================
hiddenMarksMatch

The port-only marks no wire row carries: GM forge bound (#1980), the
earned-Silk purchase (#4133), the character-bound reward (#6141) and a
rental's clock (#4240; a merge keeps the destination row, so two clocks
must never pour into one row).
================
*/
func hiddenMarksMatch(a, b Item) bool {
	return a.ForgeBound == b.ForgeBound && a.EarnedBought == b.EarnedBought &&
		a.CharacterBound == b.CharacterBound && a.RewardSale == b.RewardSale && a.AccountSupply == b.AccountSupply && a.RentExpiresUnix == b.RentExpiresUnix &&
		a.Sockets == b.Sockets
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
	return visibleStackIdentityMatches(a, b) && hiddenMarksMatch(a, b)
}

/*
================
hiddenMarkMergeRefused

Port-only, not native (#6120): a pair the client would merge but a
hidden mark keeps apart. The client plans a successful move by the
visible identity alone, so a server swap there leaves the client showing
one merged stack over two rows (21 Reverse Return Scrolls on screen, 9
and 12 on the server). The move is refused instead: nothing changes on
either side, and the client says the item cannot be combined.
================
*/
func hiddenMarkMergeRefused(a, b Item) bool {
	return visibleStackIdentityMatches(a, b) && !hiddenMarksMatch(a, b)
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
		return hiddenMarksMatch(a, b) && nativeStackIdentityMatches(a, b)
	}
	return stackIdentityMatches(a, b)
}

/*
================
wholeStackMergeRefused

hiddenMarkMergeRefused for a whole-container transfer. Two singles at
cap one are exempt: the client's native arm (planWholeTransfer) only
exchanges their counts, which reads exactly like the swap the server
does, so nothing the client shows goes wrong.
================
*/
func wholeStackMergeRefused(a, b Item, stackCap uint16) bool {
	if stackCap == 1 && a.Quantity == 1 && b.Quantity == 1 {
		return false
	}
	return hiddenMarkMergeRefused(a, b)
}
