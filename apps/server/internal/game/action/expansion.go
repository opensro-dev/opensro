/*
===========================================================================

expansion.go - the later inventory and warehouse addition items

The two v1.696 mall items (3/3/13/17) each author Param1 as the slots
they add. ITEM_MALL_INVENTORY_ADDITION adds Param1 (32) bag slots and
its text limits it to one time per character; ITEM_MALL_WAREHOUSE_
ADDITION carries Param2 = 1, adds Param1 (30) warehouse slots and is
limited to two times per account. Neither type stands in v1.150; the
build stages the rows from the v1.696 mall data (#4240 part 3,
scripts/content/later_mall_items.py).

The bag grows through the same live rule the quest expansions use
(GrantInventoryExpansion, announced with 0x3092); the port's
inventory-pages floor (93) leaves less than the full 32 under the 109
ceiling, so a floored character is topped up to the ceiling instead of
refused a bought item - the one-time mark is spent either way. The
warehouse grows through the storage authority on that authority's own
lock; its capacity is read back at every opening, so no live announce
rides along. Like the name change, the warehouse use checks inside
the door but spends after it: the growth commits first and the item
is spent only when it did, so a refused or failed growth leaves the
item in the bag.

The mall asks the same rules before it takes silk
(storageAdditionUnusable): a character who could not use the item is
refused the purchase with the same limit line, so silk never buys an
addition that can only answer "Limit is reached" (#5291). An addition
already held that can no longer be used sells to any merchant for 0
gold (unusableStorageAdditions, commerce.go), so it never sits in the
bag for good. Port-only, not native: the v1.696 rows' own sale rule
still holds for an addition that can be used.

Refusals (already used, no room left, no authority) spend nothing. A
limit refusal (the bag addition already spent or nothing left to add,
the warehouse addition past its two uses or the room's ceiling)
answers the later client's limit code (wire.ErrCodeStorageAdditionLimit,
"Limit is reached, unable to use it."); every other refusal keeps the
silent generic invalid-request.

===========================================================================
*/

package action

import (
	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// warehouseExpansionMaxUses is the account limit the item's v1.696 text
// states ("Limited to 2 times only per account").
const warehouseExpansionMaxUses int64 = 2

// The addition's kind is its Param2: 0 grows the bag, 1 the warehouse.
const (
	storageAdditionInventory = 0
	storageAdditionWarehouse = 1
)

/*
================
storageAdditionOf

An addition item's slots (Param1) and kind (Param2); false for any
other item or a row whose slots are out of range.
================
*/
func storageAdditionOf(ref *enterworld.ItemRef) (int64, float64, bool) {
	if ref == nil || admittedItemUseFamily(ref) != itemUseExpansion {
		return 0, 0, false
	}
	slotsValue, okSlots := ref.NativeFields.Lookup("itemParam1_29c")
	kind, _ := ref.NativeFields.Lookup("itemParam2_2a0")
	if !okSlots || slotsValue <= 0 || slotsValue > float64(domain.MaxInventorySize) {
		return 0, 0, false
	}
	return int64(slotsValue), kind, true
}

/*
================
inventoryAdditionRoom

The bag slots still free under the ceiling (domain.MaxInventorySize).
================
*/
func inventoryAdditionRoom(character *enterworld.Character) int64 {
	return int64(domain.MaxInventorySize) - int64(character.InventoryCapacity()) - int64(character.InventoryExpansion)
}

/*
================
warehouseAdditionFits

Whether the account room takes slots more: under the use limit and
the room's ceiling.
================
*/
func warehouseAdditionFits(room *domain.AccountStorage, slots int64) bool {
	return room.ExpansionUses < warehouseExpansionMaxUses && room.Capacity+slots <= domain.StorageMaxCapacity
}

/*
================
heldCopies

How many copies of ref the character's mall bag holds, stacks counted
in full: an addition bought earlier and not yet used counts against
what one more could do, however it is stacked.
================
*/
func heldCopies(character *enterworld.Character, ref *enterworld.ItemRef) int64 {
	var held int64
	for _, row := range character.MissionInventory {
		if row.RefObjID == ref.RefObjID {
			held += max(row.StackCount, 1)
		}
	}
	return held
}

/*
================
storageAdditionBlocked

Whether one more use of ref would refuse, with pending more of it
already spoken for. The bag addition: its one-time mark spent, one
pending, or no room under the ceiling. The warehouse addition: the
account's uses plus those pending reach the limit, the room has no
space, or the room cannot be read. Never call inside a character
door: the storage read takes the store lock (admitWarehouseAddition).
================
*/
func (rt *Runtime) storageAdditionBlocked(character *enterworld.Character, ref *enterworld.ItemRef, pending int64) bool {
	slots, kind, ok := storageAdditionOf(ref)
	if !ok {
		return false
	}
	switch kind {
	case storageAdditionInventory:
		return character.InventoryAdditionUsed || pending > 0 || inventoryAdditionRoom(character) <= 0
	case storageAdditionWarehouse:
		if rt.storageAuthority == nil {
			return true
		}
		room, err := rt.storageAuthority.AccountStorage(character)
		if err != nil {
			return true
		}
		room.ExpansionUses += pending
		return !warehouseAdditionFits(&room, slots)
	}
	return false
}

/*
================
storageAdditionUnusable

The mall's purchase gate (#5291): whether the buyer could use none of
the buying copies of ref, counting the copies already in the bag and
all but one of the copies being bought as spoken for - a purchase of
five one-time bag additions sells four that can never be used.
================
*/
func (rt *Runtime) storageAdditionUnusable(character *enterworld.Character, ref *enterworld.ItemRef, buying int64) bool {
	return rt.storageAdditionBlocked(character, ref, heldCopies(character, ref)+max(buying, 1)-1)
}

/*
================
unusableStorageAdditions

The RefObjIDs of the additions character holds that can no longer be
used (#5291): the merchant admits them whatever their row says and
pays 0 gold. Computed before the sale's door, as storageAdditionBlocked
requires.
================
*/
func (rt *Runtime) unusableStorageAdditions(character *enterworld.Character) map[uint32]bool {
	spent := map[uint32]bool{}
	items := rt.deps.ItemReferences()
	for _, row := range character.MissionInventory {
		ref, found := items.ItemRefByID(row.RefObjID)
		if !found || spent[row.RefObjID] {
			continue
		}
		spent[row.RefObjID] = rt.storageAdditionBlocked(character, ref, 0)
	}
	return spent
}

/*
================
useExpansion

Runs inside the item use's character Update. The warehouse kind only
checks there and names the pending use on warehouse; the caller
finishes it after the door (finishWarehouseAddition).
================
*/
func (rt *Runtime) useExpansion(use skillItemUse, character *enterworld.Character, tail []byte, result *OpResult, warehouse **pendingWarehouseUse) bool {
	if len(tail) != 0 {
		return false
	}
	slots, kind, ok := storageAdditionOf(use.ref)
	if !ok {
		return false
	}
	switch kind {
	case storageAdditionInventory:
		return rt.useInventoryAddition(use, character, slots, result)
	case storageAdditionWarehouse:
		return rt.admitWarehouseAddition(use, slots, warehouse)
	}
	return false
}

/*
================
useInventoryAddition

The one-time bag addition: the character's own record carries the use,
so a second item finds the mark and refuses.
================
*/
func (rt *Runtime) useInventoryAddition(use skillItemUse, character *enterworld.Character, slots int64, result *OpResult) bool {
	if character.InventoryAdditionUsed {
		*result = itemUseFailure(wire.ErrCodeStorageAdditionLimit)
		return false
	}
	room := inventoryAdditionRoom(character)
	if slots > room {
		slots = room
	}
	if slots <= 0 {
		*result = itemUseFailure(wire.ErrCodeStorageAdditionLimit)
		return false
	}
	if !character.GrantInventoryExpansion(uint8(slots)) {
		*result = itemUseFailure(wire.ErrCodeInvalidRequest)
		return false
	}
	character.InventoryAdditionUsed = true
	remaining := rt.consumeItemUseRow(character, use.row)
	*result = OpResult{Frames: []wire.Frame{
		{Opcode: wire.OpItemUseResponse, Payload: wire.EncodeItemUseSuccess(use.request.Slot, remaining, use.request.TypeWord)},
		{Opcode: wire.OpStorageCapacity,
			Payload: wire.EncodeStorageCapacity(wire.StorageCapacityInventory, character.InventoryCapacity())},
	}}
	result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
	return true
}

/*
================
pendingWarehouseUse

A warehouse addition the door admitted and the finish (after the
door) has yet to settle: the slots it would add, and the ref and
request the spent row is found and answered by.
================
*/
type pendingWarehouseUse struct {
	slots   int64
	ref     *enterworld.ItemRef
	request wire.ItemUseRequest
}

/*
================
admitWarehouseAddition

The door's half of the warehouse addition: queue the pending use and
spend nothing here. It reads no storage. This runs inside the item
use's character door, which holds the store lock, and the storage
authority's read takes that same lock: a read here deadlocked the
live shard (tick stall 2026-11-25 22:04Z). Never open a door inside
a door. The account limit is checked once, by finishWarehouseAddition
under the storage lock after the door, which answers a third use with
the same failure; a growth it refuses (a sibling character spent the
last use first) leaves the item in the bag.
================
*/
func (rt *Runtime) admitWarehouseAddition(use skillItemUse, slots int64, warehouse **pendingWarehouseUse) bool {
	if rt.storageAuthority == nil {
		return false
	}
	*warehouse = &pendingWarehouseUse{slots: slots, ref: use.ref, request: use.request}
	return false
}

/*
================
finishWarehouseAddition

The warehouse addition after the door, as the name change finishes
(namechange.go): the growth commits under the storage authority's
own lock first, re-checking the account limit there; the item is
spent under a fresh character door only when the growth committed.
A refusal at the commit, a store error, or a spent row that somehow
vanished answers an item-use failure with the item still in the bag.
================
*/
func (rt *Runtime) finishWarehouseAddition(divisionID string, character *enterworld.Character, pending *pendingWarehouseUse, result *OpResult) {
	grew := false
	_, err := rt.storageAuthority.TransactStorage(character, func(_ *domain.Character, room *domain.AccountStorage) error {
		if !warehouseAdditionFits(room, pending.slots) {
			return nil
		}
		room.Capacity += pending.slots
		room.ExpansionUses++
		grew = true
		return nil
	})
	if err != nil {
		*result = itemUseFailure(wire.ErrCodeInvalidRequest)
		// The error goes to the log: the refusal reason is a counter
		// key (countDiagnosticRefusal) and stays a fixed literal, as
		// the name change's does.
		log.Warnf("action: warehouse addition growth for %q in %s failed: %v", character.Name, divisionID, err)
		result.DiagnosticRefusal = "item-use: warehouse growth door failed"
		return
	}
	if !grew {
		*result = itemUseFailure(wire.ErrCodeStorageAdditionLimit)
		return
	}
	consumed := rt.deps.Update(character, "item-use-expansion", func() bool {
		rowIndex := -1
		for index := range character.MissionInventory {
			if character.MissionInventory[index].Slot == int64(pending.request.Slot) &&
				character.MissionInventory[index].Codename == pending.ref.Codename {
				rowIndex = index
				break
			}
		}
		if rowIndex < 0 {
			return false
		}
		remaining := rt.consumeItemUseRow(character, rowIndex)
		*result = OpResult{Frames: []wire.Frame{{Opcode: wire.OpItemUseResponse,
			Payload: wire.EncodeItemUseSuccess(pending.request.Slot, remaining, pending.request.TypeWord)}}}
		result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
		return true
	})
	if !consumed {
		log.Warnf("action: warehouse addition for %q in %s grew but its item row is gone; left unspent", character.Name, divisionID)
		*result = itemUseFailure(wire.ErrCodeInvalidRequest)
		result.DiagnosticRefusal = "item-use: warehouse grew but the item row vanished before it could be spent"
		return
	}
	rt.publishItemUseVisual(character, pending.ref, 0, result)
}
