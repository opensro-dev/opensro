// Staff preview of pickup pet repair. No mutation, refund or storage contents.
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

type cargoPreview struct {
	Location string `json:"location"`
	Pet      string `json:"pet"`
	Slot     int64  `json:"slot"`
	Stacks   int    `json:"stacks"`
	Kept     int    `json:"kept"`
	Refund   uint64 `json:"refund"`
}
type cargoInspection struct {
	StorageChecked bool           `json:"storageChecked"`
	Blocked        []cargoPreview `json:"blocked"`
}

// Read storage outside the division lock. An unavailable store is never reported as clear.
func (rt *Runtime) operatorPickupCargo(live, c *enterworld.Character) cargoInspection {
	var out cargoInspection
	out.Blocked = rt.inspectPetBags(c, "Inventory")
	if rt.storageAuthority == nil || live == nil {
		return out
	}
	storage, err := rt.storageAuthority.AccountStorage(live)
	if err != nil {
		return out
	}
	out.StorageChecked = true
	out.Blocked = append(out.Blocked, rt.inspectPetBags(&domain.Character{MissionInventory: storage.Rows}, "Personal storage")...)
	return out
}
func (rt *Runtime) inspectPetBags(c *enterworld.Character, location string) []cargoPreview {
	var out []cargoPreview
	for _, bag := range rt.pickupPetBags(c) {
		kept, removed, refund := stripTradeGoods(bag.Rows, rt.deps.ItemReferences(), location)
		if len(removed) == 0 {
			continue
		}
		pet, slot := cargoHolder(c, bag)
		out = append(out, cargoPreview{location, pet, slot, len(removed), len(kept), refund})
	}
	return out
}
func cargoHolder(c *enterworld.Character, bag *domain.COSContainer) (string, int64) {
	for _, row := range c.MissionInventory {
		if row.Summon != nil && row.Summon.Container == bag {
			return row.Summon.Codename, row.Slot
		}
	}
	return "Active pickup pet", -1
}
