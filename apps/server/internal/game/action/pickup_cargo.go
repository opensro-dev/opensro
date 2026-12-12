/*
===========================================================================

pickup_cargo.go - recover verified specialty goods stranded in a pickup companion

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"reflect"
	"slices"
)

// Approved rows are the exact stored before-images. No currency is paid
// for scavenged goods. A changed owner, duplicate pet or changed stack
// must send the whole request back for inspection.
type PickupCargoRepair struct {
	Division  string
	Character int64
	Scroll    string
	Pet       string
	Rows      []domain.InventoryRow
}

/*
================
RepairPickupCargo
================
*/
func (rt *Runtime) RepairPickupCargo(division string, c *domain.Character, plan PickupCargoRepair) bool {
	if c == nil || c.ID <= 0 || plan.Character != c.ID || plan.Division != division || len(plan.Rows) == 0 || len(plan.Rows) > 255 || plan.Pet == "" || plan.Scroll == "" {
		return false
	}
	return rt.deps.Update(c, "pickup-cargo-repair", func() bool {
		if c.DeletePending {
			return false
		}
		var pet *domain.CharacterCOS
		for _, row := range c.MissionInventory {
			if row.Codename == plan.Scroll && row.Summon != nil && row.Summon.Codename == plan.Pet {
				if pet != nil {
					return false
				}
				pet = row.Summon
			}
		}
		if pet == nil || pet.Container == nil {
			return false
		}
		ref, ok := rt.cosReferenceVerdict(pet)
		if !ok || ref.TidWord>>11 != 4 {
			return false
		}
		remove := make(map[int64]bool)
		for _, want := range plan.Rows {
			if !isPickupTradeGoods(want.TypeFlags) || want.StackCount <= 0 || want.Summon != nil || want.LinkedStorage != nil || remove[want.Slot] {
				return false
			}
			item, exists := rt.deps.ItemReferences().ItemRefByCodename(want.Codename)
			if !exists || item == nil || item.RefObjID != want.RefObjID || item.TypeFlags() != want.TypeFlags {
				return false
			}
			remove[want.Slot] = true
		}
		seen := make(map[int64]bool)
		var matched int
		for _, row := range pet.Container.Rows {
			if !remove[row.Slot] {
				continue
			}
			if seen[row.Slot] {
				return false
			}
			seen[row.Slot] = true
			if !slices.ContainsFunc(plan.Rows, func(want domain.InventoryRow) bool { return reflect.DeepEqual(want, row) }) {
				return false
			}
			matched++
		}
		if matched != len(plan.Rows) {
			return false
		}
		pet.Container.Rows = slices.DeleteFunc(pet.Container.Rows, func(row domain.InventoryRow) bool { return remove[row.Slot] })
		return true
	})
}
