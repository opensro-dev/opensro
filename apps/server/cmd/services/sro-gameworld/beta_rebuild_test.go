/*
===========================================================================

beta_rebuild_test.go - stat recall grant cannot overwrite a full inventory

===========================================================================
*/
package main

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"testing"
)

/*
================
TestRebuildScrollSpace
================
*/
func TestRebuildScrollSpace(t *testing.T) {
	c := &domain.Character{}
	ref := &enterworld.ItemRef{RefObjID: 51600, Codename: commerce.StatResetScrollItem}
	for slot := inventory.EquipmentSlotEnd; slot < c.InventoryCapacity(); slot++ {
		c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{Slot: int64(slot), RefObjID: 1})
	}
	if giveRebuildScroll(c, ref) {
		t.Fatal("overfilled bag")
	}
	n := len(c.MissionInventory)
	c.MissionInventory = c.MissionInventory[:n-1]
	if !giveRebuildScroll(c, ref) {
		t.Fatal("failed to fill empty slot")
	}
	r := c.MissionInventory[n-1]
	if !r.CharacterBound || r.RefObjID != ref.RefObjID || r.StackCount != 1 || r.Slot != int64(c.InventoryCapacity()-1) {
		t.Fatal(r)
	}
}
