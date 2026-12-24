/*
===========================================================================
prize_exchange.go - port-only final Magic POP transfer in a locked exchange.
===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/exchange"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

const (
	EnvMagicPopChoice      = "SRO_MAGIC_POP_CHOICE"
	EnvMagicPopDirectTrade = "SRO_MAGIC_POP_DIRECT_TRADE"
	// EnvMagicPopSunAccountBound: port-only, custom (player vote,
	// 2026-12-24). Off keeps the one transfer for Seal of Sun prizes.
	EnvMagicPopSunAccountBound      = "SRO_MAGIC_POP_SUN_ACCOUNT_BOUND"
	finalTransferAck           byte = 1

	tradeRuleOwnAccountPrize = "a one-time prize offered inside one account"
	ownAccountPrizeNotice    = "This prize can only be exchanged with another account."
	sunBoundNotice           = "Redeem at Gori. This Seal of Sun is account-bound: share it through personal storage. It cannot be traded or sold."
	ownAccountPrizeStorage   = " To give it to your own character, put it in your storage and take it out with that character."
)

func MagicPopDirectTradeEnabled() bool { return transportSwitch(EnvMagicPopDirectTrade) }
func MagicPopChoiceEnabled() bool      { return transportSwitch(EnvMagicPopChoice) }
func MagicPopSunAccountBound() bool    { return transportSwitch(EnvMagicPopSunAccountBound) }

/*
================
sunPrizeAccountBound

Whether a Magic POP play that lands on this reward writes an account-bound
voucher. The voucher carries the decision to Gori: a prize won before the
rule keeps its one transfer, and one won under it stays account-bound if the
rule is later turned off.
================
*/
func (rt *Runtime) sunPrizeAccountBound(reward uint32) bool {
	if !MagicPopSunAccountBound() {
		return false
	}
	ref, ok := rt.deps.ItemReferences().ItemRefByID(reward)
	return ok && ref != nil && commerce.GachaSunSeal(ref.Codename, ref.TypeFlags())
}

// A sale marker alone also admits Honor goods to the Market. Never grant
// them the equipment exception here or at the personal warehouse.
func transferableSeal(row domain.InventoryRow) bool {
	return row.StackCount == 1 && commerce.GachaSeal(row.Codename, row.TypeFlags) && commerce.RewardSaleAllowed(row)
}

// Read the authoritative row again at settlement, including fields that
// the bag projection drops. Reject ambiguous slots and mismatched refs.
func (rt *Runtime) directPrize(c *enterworld.Character, slot uint8, item inventory.Item) bool {
	refs := rt.deps.ItemReferences()
	if !MagicPopDirectTradeEnabled() || refs == nil || c.AccountID == "" || item.Quantity != 1 {
		return false
	}
	ref, ok := refs.ItemRefByID(item.RefObjID)
	if !ok || ref == nil || ref.RefObjID != item.RefObjID || ref.Codename != item.Codename || ref.TypeFlags() != item.TypeFlags {
		return false
	}
	found := false
	for _, row := range c.MissionInventory {
		if row.Slot != int64(slot) {
			continue
		}
		if found || row.RefObjID != item.RefObjID || row.Codename != item.Codename || row.TypeFlags != item.TypeFlags || !transferableSeal(row) {
			return false
		}
		found = true
	}
	return found
}

/*
================
exchangesWithOwnAccount

Whether the exchange partner is another character of the same account. The
prize's one transfer needs another account (commitExchange), and personal
storage is the way between one's own characters. The caller holds the
division lock.
================
*/
func (rt *Runtime) exchangesWithOwnAccount(division string, c *enterworld.Character) bool {
	_, side, ok := rt.Exchanges.Snapshot(division, c.Name)
	if !ok {
		return false
	}
	partner := rt.findCharacter(division, side.Name)
	return partner != nil && partner.AccountID == c.AccountID
}

/*
================
ownAccountPrizeRefusal

Refuses the offer when it is made and says what to do instead. The final
approval used to cancel the whole trade without a reason
(BR-261221-2242-D86D).
================
*/
func ownAccountPrizeRefusal() OpResult {
	notice := ownAccountPrizeNotice
	if MagicPopTransferEnabled() {
		notice += ownAccountPrizeStorage
	}
	result := failureResult(wire.ExchangeErrCannotTrade)
	result.Frames = append(result.Frames, duelNotice(notice))
	return result
}

func finalOffer(side exchange.Side) bool {
	for _, offer := range side.Offers {
		if offer != nil && offer.FinalTransfer {
			return true
		}
	}
	return false
}

// Both participants must see the binding prompt. Old tabs send no byte.
func exchangeAcknowledged(own, other exchange.Side, payload []byte) bool {
	if !finalOffer(own) && !finalOffer(other) {
		return len(payload) == 0
	}
	return len(payload) == 1 && payload[0] == finalTransferAck
}
