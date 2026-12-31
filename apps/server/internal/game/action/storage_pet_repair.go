/*
===========================================================================

storage_pet_repair.go - settle legacy pickup cargo inside the withdrawal transaction

===========================================================================
*/
package action

import (
	"math"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
)

// Repair only the scroll arriving in the personal bag. A second withdrawal
// sees no remaining cargo. Never mutate the source object before commit.
/*
================
repairWithdrawnPet
================
*/
func (rt *Runtime) repairWithdrawnPet(next *domain.Character, slot uint8) error {
	for i := range next.MissionInventory {
		row := &next.MissionInventory[i]
		if row.Slot != int64(slot) || row.Summon == nil || row.Summon.Container == nil {
			continue
		}
		pet := domain.CloneCOS(row.Summon)
		if pet.Summoned {
			return nil
		}
		candidate := &domain.Character{MissionInventory: []domain.InventoryRow{{Summon: pet}}}
		if len(rt.pickupPetBags(candidate)) == 0 {
			return nil
		}
		if err := rt.refundPetCargo(next, pet.Container); err != nil {
			return err
		}
		row.Summon = pet
		break
	}
	return nil
}

/*
================
refundPetCargo
================
*/
func (rt *Runtime) refundPetCargo(c *domain.Character, bag *domain.COSContainer) error {
	items := rt.deps.ItemReferences()
	for _, row := range bag.Rows {
		if !isPickupTradeGoods(row.TypeFlags) {
			continue
		}
		ref, ok := items.ItemRefByCodename(row.Codename)
		if !ok || ref == nil || ref.RefObjID != row.RefObjID || row.StackCount < 1 || tradeGoodsRefund(items, row) == 0 {
			return storageRefusal(wire.ErrCodeInvalidRequest)
		}
	}
	kept, removed, refund := stripTradeGoods(bag.Rows, items, "pickup-pet")
	if len(removed) == 0 {
		return nil
	}
	if refund > math.MaxInt64 || goldOf(c) > math.MaxInt64-refund {
		return storageRefusal(wire.ErrCodeInvalidRequest)
	}
	bag.Rows = kept
	setGold(c, goldOf(c)+refund)
	return nil
}
