/*
===========================================================================

operator_restore.go - live operator restore of one lost unique item row

Port-only, custom (operator tooling, no game rule): the original keeps no
item journal and no restore. The item ledger writes every unique row a
character loses whole (store/item_ledger.go, item_row_ledger: a single
item with a plus, or a Seal item, kept a week); support reads it and
gives it back here, exactly: the same item with its plus, stats and
blues, in the first free bag slot. The private operator endpoint owns
authentication, the audit and replay protection.

===========================================================================
*/
package action

import (
	"fmt"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

// operatorRestoreDoor is the restore's ledger door (domain/economy.go):
// the row's return is on the item ledger like any grant.
const operatorRestoreDoor = "operator-restore-item"

/*
================
OperatorRestoreItem

Puts row back into the named character's bag and returns the slot it
took. Only a unique row is restorable (domain.UniqueRow: what the item
row ledger records); its codename must name the reference it carries,
and it brings no summoned companion or linked storage. The restore
commits through the character's door with the ordinary receipts, so a
live client sees the item arrive; a full bag refuses and changes nothing.
================
*/
func (rt *Runtime) OperatorRestoreItem(division, name string, row domain.InventoryRow) (uint8, error) {
	if err := rt.restorableRow(&row); err != nil {
		return 0, err
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	c := rt.findCharacter(division, name)
	if c == nil {
		return 0, fmt.Errorf("character not found")
	}
	if rt.Stalls.Keeping(division, c.Name) || rt.Exchanges.Trading(division, c.Name) {
		return 0, fmt.Errorf("inventory is locked by a stall or exchange")
	}
	// The row's own slot is where it was lost from; the bag picks a free one.
	row.Slot = 0
	items := invItemsFromRowsWithin([]enterworld.InventoryRow{row}, 1)
	if len(items) != 1 {
		return 0, fmt.Errorf("restore item: the row does not convert")
	}
	var frames []wire.Frame
	var slot uint8
	var planErr error
	if !rt.deps.Update(c, operatorRestoreDoor, func() bool {
		rows, receipts, err := rt.planBagChange(c, func(inv *inventory.Inventory) error {
			granted, fault := inv.Grant(items[0])
			if fault != nil {
				return fmt.Errorf("restore item: %s", fault.Reason)
			}
			slot = granted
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
			return 0, planErr
		}
		return 0, fmt.Errorf("item restore refused")
	}
	if rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(division, c.Name, frames)
	}
	return slot, nil
}

/*
================
restorableRow

Refuses a row the item row ledger could not have written, or one whose
codename and reference disagree with the item data.
================
*/
func (rt *Runtime) restorableRow(row *domain.InventoryRow) error {
	if !domain.UniqueRow(row) || row.LinkedStorage != nil {
		return fmt.Errorf("restore item: only a single item with a plus, or a Seal item, is restorable")
	}
	if len(row.MagicOptions) > wire.MaxMagicOptionsPerItem {
		return fmt.Errorf("restore item: %d magic options, at most %d", len(row.MagicOptions), wire.MaxMagicOptionsPerItem)
	}
	ref, ok := rt.deps.ItemReferences().ItemRefByCodename(row.Codename)
	if !ok || ref == nil || ref.RefObjID != row.RefObjID {
		return fmt.Errorf("restore item: %s is not reference %d", row.Codename, row.RefObjID)
	}
	return nil
}
