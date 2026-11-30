/*
===========================================================================

shopinventory.go - the shop purchase's inventory echo

After a purchase lands, the client is sent the bag rows the purchase
changed (and, for a coin-paid buy, the slots it emptied) as the port's
shop inventory frame. It owns only that frame; the purchase itself is
commerce.go's.

===========================================================================
*/
package action

import (
	"encoding/json"
	"fmt"
	"reflect"

	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
shopInventoryRow
================
*/
type shopInventoryRow struct {
	Slot uint8  `json:"slot"`
	Ref  uint32 `json:"refObjId"`
	Type uint16 `json:"typeFlags"`
	Name string `json:"name"`
	Body []int  `json:"body"`
}

/*
================
shopInventoryRows
================
*/
func (rt *Runtime) shopInventoryRows(items []inventory.Item, before []inventory.Item) ([]shopInventoryRow, error) {
	rows := []shopInventoryRow{}
	for _, item := range items {
		unchanged := false
		for _, old := range before {
			if old.Slot == item.Slot && reflect.DeepEqual(old, item) {
				unchanged = true
				break
			}
		}
		if unchanged {
			continue
		}
		bodyValue := item.Body()
		bodyValue.Summon.RefreshRentalTimes(rt.Now().Unix())
		body := bodyValue.Encode()
		if len(body) == 0 {
			return nil, fmt.Errorf("invalid shop item body in slot %d", item.Slot)
		}
		bytes := make([]int, len(body))
		for i, b := range body {
			bytes[i] = int(b)
		}
		name := item.Codename
		if ref, ok := rt.deps.ItemReferences().ItemRefByCodename(item.Codename); ok && ref != nil {
			name = ref.Name
		}
		rows = append(rows, shopInventoryRow{item.Slot, item.RefObjID, item.TypeFlags, name, bytes})
	}
	return rows, nil
}

/*
================
shopInventory
================
*/
func (rt *Runtime) shopInventory(items []inventory.Item, before []inventory.Item, q wire.ItemMoveRequest) (wire.Frame, error) {
	rows, e := rt.shopInventoryRows(items, before)
	if e != nil {
		return wire.Frame{}, e
	}
	payload, e := json.Marshal(struct {
		CosGID   uint32             `json:"cosGid,omitempty"`
		Version  int                `json:"version"`
		Npc      uint32             `json:"npc"`
		Tab      uint8              `json:"tab"`
		Slot     uint8              `json:"slot"`
		Quantity uint16             `json:"quantity"`
		Items    []shopInventoryRow `json:"items"`
		// Removed: the slots a coin-paid buy emptied (arenastore.go).
		Removed []uint8 `json:"removed,omitempty"`
	}{q.CosGID, 1, q.NpcGID, q.ShopTab, q.ShopSlot, q.Quantity, rows, emptiedSlots(items, before)})
	return wire.Frame{Opcode: opShopInventory, Payload: payload}, e
}
