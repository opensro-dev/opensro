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
func foreignSlot(rows []domain.InventoryRow, slot uint8, viewer string) bool {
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

A bound item is stored under its character's lock. An account-bound one has
no lock, so any character of the account can take it out: a pet, mount or
transport then follows the rule of an unbound copy (storableItem), which
also holds back a Fellow wearing bound gear or holding stored skill EXP.
================
*/
func (rt *Runtime) personalDeposit(item inventory.Item, id string) bool {
	if !item.CharacterBound {
		return rt.storableItem(item)
	}
	if rt.HonorWallet == nil || id == "" || rt.HalloweenHelmetSeal.Sealed(item.Codename) {
		return false
	}
	kind := boundKind(item)
	if item.AccountSupply && (kind == "" || kind == petRetirement) {
		item.CharacterBound = false
		return rt.storableItem(item)
	}
	// Never hide pending expansions or starter scrolls from the account checks.
	return kind != ""
}

/*
================
admitStorageEndpoints
================
*/
func (rt *Runtime) admitStorageEndpoints(move uint8, q wire.ItemMoveRequest, guild bool, id string, bag *inventory.Inventory, rows []domain.InventoryRow) bool {
	if guild {
		return true
	} // Guild moves check both item loads inside their transaction.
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
func stampStorageOwners(rows, previous []domain.InventoryRow, id string) {
	owners := map[int64]string{}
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
func foreignOwner(r domain.InventoryRow, viewer string) bool {
	if r.WarehouseOwner != "" {
		return viewer != r.WarehouseOwner
	}
	return r.CharacterBound && !r.AccountSupply
}
