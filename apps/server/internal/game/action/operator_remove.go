/*
===========================================================================

operator_remove.go - live operator removal of one stuck inventory row

The private operator endpoint owns authentication and replay protection.
This owner removes exactly the bag row the operator named by slot and
publishes the ordinary inventory receipts, so support can clear an item
every player exit refuses (bound rows that cannot be sold, dropped,
traded or used, #4900). It is the interim lane only: a player-facing
destroy action stays the owner's call on that issue.

===========================================================================
*/
package action

import (
	"fmt"

	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
OperatorRemoveItem

Removes the row in one bag slot of the named character and returns it.
The inventory's own drop guards name what refuses: an equipment slot, an
empty slot and a summon row all stay. The removal commits through the
character's door with its receipts, so a live client sees the slot empty
and a refused removal changes nothing.
================
*/
func (rt *Runtime) OperatorRemoveItem(division, name string, slot uint8) (inventory.Item, error) {
	unlock := rt.lockDivision(division)
	defer unlock()
	c := rt.findCharacter(division, name)
	if c == nil {
		return inventory.Item{}, fmt.Errorf("character not found")
	}
	if rt.Stalls.Keeping(division, c.Name) || rt.Exchanges.Trading(division, c.Name) {
		return inventory.Item{}, fmt.Errorf("inventory is locked by a stall or exchange")
	}
	var frames []wire.Frame
	var removed inventory.Item
	var planErr error
	if !rt.deps.Update(c, "operator-remove-item", func() bool {
		rows, receipts, err := rt.planBagChange(c, func(inv *inventory.Inventory) error {
			dropped, fault := inv.Drop(slot)
			if fault != nil {
				return fmt.Errorf("remove item: %s", fault.Reason)
			}
			removed = dropped
			return nil
		})
		if err != nil {
			planErr = err
			return false
		}
		c.MissionInventory = rows
		frames = receipts
		return true
	}) {
		if planErr != nil {
			return inventory.Item{}, planErr
		}
		return inventory.Item{}, fmt.Errorf("item removal refused")
	}
	if rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(division, c.Name, frames)
	}
	return removed, nil
}
