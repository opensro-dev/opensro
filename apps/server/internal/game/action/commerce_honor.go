/*
===========================================================================

commerce_honor.go - Training Camp honor points for shop purchases

The honor balance read and the in-door spend are one responsibility of
their own; applyCommerce (commerce.go) is their only caller. Split out
of commerce.go at the source-size gate (review of #5304).

===========================================================================
*/
package action

import (
	"fmt"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
honorPoints

Returns the character's usable Training Camp honor points via the runtime's
HonorPoints hook (natively the Training Camp member record's
[member+0x34]+0x54), or 0 when unconfigured.
================
*/
func (rt *Runtime) honorPoints(division string, c *enterworld.Character) uint64 {
	if rt == nil || rt.HonorPoints == nil || c == nil {
		return 0
	}
	return uint64(rt.HonorPoints(division, c))
}

/*
================
honorSpendRef

The ledger reference of an Activity Honor purchase: the NPC, the shelf
slot and the quantity.
================
*/
func honorSpendRef(npcRefID uint32, q wire.ItemMoveRequest) string {
	return fmt.Sprintf("npc%d/tab%d/slot%d/x%d", npcRefID, q.ShopTab, q.ShopSlot, q.Quantity)
}

/*
================
spendHonorPointsInDoor

Debits cost Training Camp honor points inside the caller's purchase
door via the runtime's SpendHonorPointsInDoor hook, so the payment
and the goods commit together or not at all. False refuses the
purchase: no hook wired (the native source always wires one) or a
camp row that cannot cover the cost.
================
*/
func (rt *Runtime) spendHonorPointsInDoor(division string, c *enterworld.Character, cost uint32) (uint32, []domain.TrainingCampMemberRecord, bool) {
	if rt == nil || rt.SpendHonorPointsInDoor == nil || c == nil || cost == 0 {
		return 0, nil, false
	}
	return rt.SpendHonorPointsInDoor(division, c, cost)
}
