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
)

const (
	EnvMagicPopChoice           = "SRO_MAGIC_POP_CHOICE"
	EnvMagicPopDirectTrade      = "SRO_MAGIC_POP_DIRECT_TRADE"
	finalTransferAck       byte = 1
)

func MagicPopDirectTradeEnabled() bool { return transportSwitch(EnvMagicPopDirectTrade) }
func MagicPopChoiceEnabled() bool      { return transportSwitch(EnvMagicPopChoice) }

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
