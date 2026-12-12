/*
===========================================================================

bound_storage.go - port-only character locks inside the existing account room

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

// Unknown owners fail closed. Both ends of a whole transfer can swap.
/*
================
foreignSlot
================
*/
func foreignSlot(rows []domain.InventoryRow, slot uint8, viewer int64) bool {
	for _, r := range rows {
		if r.Slot != int64(slot) {
			continue
		}
		return foreignOwner(r, viewer)
	}
	return false
}

/*
================
personalDeposit
================
*/
func (rt *Runtime) personalDeposit(item inventory.Item, id int64) bool {
	if !item.CharacterBound {
		return rt.storableItem(item)
	}
	if rt.HonorWallet == nil || id <= 0 || rt.HalloweenHelmetSeal.Sealed(item.Codename) {
		return false
	}
	// Never hide pending expansions or starter scrolls from the account checks.
	return boundKind(item) != ""
}

/*
================
admitStorageEndpoints
================
*/
func (rt *Runtime) admitStorageEndpoints(move uint8, q wire.ItemMoveRequest, guild bool, id int64, bag *inventory.Inventory, rows []domain.InventoryRow) bool {
	switch move {
	case wire.MoveTypeStorage:
		return !foreignSlot(rows, q.SourceSlot, id) && !foreignSlot(rows, q.DestSlot, id)
	case wire.MoveTypeStorageDeposit:
		return !foreignSlot(rows, q.DestSlot, id)
	case wire.MoveTypeStorageWithdraw:
		if foreignSlot(rows, q.SourceSlot, id) {
			return false
		}
		held, found := bag.At(q.DestSlot)
		if !found {
			return true
		}
		if guild {
			return rt.guildStorableItem(held)
		}
		return rt.personalDeposit(held, id)
	}
	return true
}

// Only the current character's locked rows are movable. Locks on untouched
// slots survive every transaction, including balance-only changes.
/*
================
stampStorageOwners
================
*/
func stampStorageOwners(rows, previous []domain.InventoryRow, id int64) {
	owners := map[int64]int64{}
	for _, r := range previous {
		if foreignOwner(r, id) {
			owners[r.Slot] = r.WarehouseOwner
		}
	}
	for i, r := range rows {
		if !r.CharacterBound || r.AccountSupply {
			continue
		}
		owner, locked := owners[r.Slot]
		if !locked {
			owner = id
		}
		rows[i].WarehouseOwner = owner
	}
}

/*
================
foreignOwner
================
*/
func foreignOwner(r domain.InventoryRow, viewer int64) bool {
	if r.WarehouseOwner != 0 {
		return viewer != r.WarehouseOwner
	}
	return r.CharacterBound && !r.AccountSupply
}
