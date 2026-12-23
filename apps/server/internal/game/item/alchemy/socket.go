/*
===========================================================================

socket.go - socket alchemy: making, filling and clearing an item's sockets

Port-only, not native to v1.150 (#3911), behind SRO_SOCKET_ALCHEMY. The
rules are the v1.188 server's three socket operations; each always succeeds,
costs no gold and refuses with its own code, checked in this order. A socket
maker makes one socket, a socket stone fills one, a Destruction Rondo clears
one and destroys the stone in it.

The stone's level is the lowest of three even picks among the levels its
group has.

Where the port departs from that server:
  - Its weapon-stone check lets a chest piece through, which its client
    refuses. Here only a weapon passes.
  - It compares the item's degree with the stone's bare grade number. That
    only worked while every item with sockets was degree 11. The v1.696
    stones' own texts name the degree of each grade (stoneDegrees).

===========================================================================
*/
package alchemy

import (
	"fmt"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

// The later client's socket refusals (0xB16A).
const (
	SocketErrSlot       SocketRefusal = 0x6c06
	SocketErrMaterial   SocketRefusal = 0x6c08
	SocketErrFull       SocketRefusal = 0x6c09
	SocketErrNoSockets  SocketRefusal = 0x6c0a
	SocketErrMade       SocketRefusal = 0x6c0b
	SocketErrSameStone  SocketRefusal = 0x6c0c
	SocketErrNotMade    SocketRefusal = 0x6c0d
	SocketErrWrongStone SocketRefusal = 0x6c0e
	SocketErrFilled     SocketRefusal = 0x6c0f
	SocketErrLowDegree  SocketRefusal = 0x6c10
	SocketErrEmpty      SocketRefusal = 0x6c11
	SocketErrNotGear    SocketRefusal = 0x6c13
)

// The three materials' kinds inside the alchemy group, TID 3/3/11.
var (
	socketStoneFlags  = wire.PackTypeFlags(3, 3, 11, 8)
	socketEraserFlags = wire.PackTypeFlags(3, 3, 11, 9)
	socketMakerFlags  = wire.PackTypeFlags(3, 3, 11, 10)
)

const (
	socketLevelPicks = 3
	chestTypeID4     = 3
	cashFlag         = 1
)

// stoneDegrees is the lowest item degree of each stone grade, by the stone's
// item class, as the v1.696 texts and level requirements give it.
var stoneDegrees = map[int]int{1: 1, 2: 4, 3: 7, 4: 10, 5: 11, 6: 12, 7: 13}

/*
================
SocketRefusal
================
*/
type SocketRefusal uint16

/*
================
SocketRefusal.Error
================
*/
func (e SocketRefusal) Error() string { return fmt.Sprintf("socket refusal 0x%04x", uint16(e)) }

/*
================
SocketOutcome

Used is the bag slot of the consumed material. Level is the filled socket's.
================
*/
type SocketOutcome struct {
	Items []inventory.Item
	Used  uint8
	Level uint8
}

/*
================
Catalog.MakeSocket
================
*/
func (c *Catalog) MakeSocket(items []inventory.Item, target, index uint8) (SocketOutcome, error) {
	at, err := c.socketTarget(items, target, index)
	if err != nil {
		return SocketOutcome{}, err
	}
	item := items[at]
	limit := min(c.Sockets.Counts[item.RefObjID], domain.MaxItemSockets)
	material, held := firstOfKind(items, socketMakerFlags)
	switch {
	case !held:
		return SocketOutcome{}, SocketErrMaterial
	case limit <= 0:
		return SocketOutcome{}, SocketErrNoSockets
	case item.Sockets.Made() >= limit:
		return SocketOutcome{}, SocketErrFull
	case item.Sockets[index].Made:
		return SocketOutcome{}, SocketErrMade
	}
	return setSocket(items, at, material, index, domain.ItemSocket{Made: true}), nil
}

/*
================
Catalog.CheckSocketStone

The insertion's checks: asked when it starts and again when it completes.
================
*/
func (c *Catalog) CheckSocketStone(items []inventory.Item, target, stone, index uint8) error {
	at, err := c.socketTarget(items, target, index)
	if err != nil {
		return err
	}
	from, held := slotIndex(items, stone)
	if !held {
		return SocketErrMaterial
	}
	item, material := items[at], items[from]
	row, known := c.Sockets.Stones[material.RefObjID]
	switch {
	case !known || material.TypeFlags&^cashFlag != socketStoneFlags || len(row.Skills) == 0:
		return SocketErrNotGear
	case !item.Sockets[index].Made:
		return SocketErrNotMade
	case item.Sockets[index].Stone != 0:
		return SocketErrFilled
	case holdsStone(item.Sockets, material.RefObjID):
		return SocketErrSameStone
	case c.Items[item.Codename].Degree() < stoneDegree(c.Items[material.Codename].Class):
		return SocketErrLowDegree
	case !stoneFits(row, item.TypeFlags):
		return SocketErrWrongStone
	}
	return nil
}

/*
================
Catalog.FillSocket
================
*/
func (c *Catalog) FillSocket(items []inventory.Item, target, stone, index uint8, roll Roll) (SocketOutcome, error) {
	if err := c.CheckSocketStone(items, target, stone, index); err != nil {
		return SocketOutcome{}, err
	}
	at, _ := slotIndex(items, target)
	from, _ := slotIndex(items, stone)
	id := items[from].RefObjID
	level, err := rollSocketLevel(len(c.Sockets.Stones[id].Skills), roll)
	if err != nil {
		return SocketOutcome{}, err
	}
	out := setSocket(items, at, from, index, domain.ItemSocket{Made: true, Stone: id, Level: level})
	out.Level = level
	return out, nil
}

/*
================
Catalog.ClearSocket

The socket stays; its stone is destroyed.
================
*/
func (c *Catalog) ClearSocket(items []inventory.Item, target, index uint8) (SocketOutcome, error) {
	at, err := c.socketTarget(items, target, index)
	if err != nil {
		return SocketOutcome{}, err
	}
	material, held := firstOfKind(items, socketEraserFlags)
	if !held {
		return SocketOutcome{}, SocketErrMaterial
	}
	if items[at].Sockets[index].Stone == 0 {
		return SocketOutcome{}, SocketErrEmpty
	}
	return setSocket(items, at, material, index, domain.ItemSocket{Made: true}), nil
}

/*
================
Catalog.socketTarget

The checks the three operations share: a bag slot, an item in it, a piece of
gear. Returns the item's place in items.
================
*/
func (c *Catalog) socketTarget(items []inventory.Item, target, index uint8) (int, error) {
	if c == nil || c.Sockets == nil || target < inventory.EquipmentSlotEnd || int(index) >= domain.MaxItemSockets {
		return 0, SocketErrSlot
	}
	at, held := slotIndex(items, target)
	if !held {
		return 0, SocketErrSlot
	}
	item := items[at]
	ref, known := c.Items[item.Codename]
	if !known || ref.ID != item.RefObjID || EquipmentCategory(item.TypeFlags) == "" {
		return 0, SocketErrNotGear
	}
	return at, nil
}

/*
================
rollSocketLevel
================
*/
func rollSocketLevel(levels int, roll Roll) (uint8, error) {
	lowest := uint32(levels)
	for range socketLevelPicks {
		pick, err := draw(roll, uint32(levels))
		if err != nil {
			return 0, err
		}
		lowest = min(lowest, pick)
	}
	return uint8(lowest + 1), nil
}

/*
================
setSocket

The bag after the operation: the item's socket written, one material used.
items is left as it was.
================
*/
func setSocket(items []inventory.Item, at, material int, index uint8, socket domain.ItemSocket) SocketOutcome {
	out := SocketOutcome{Used: items[material].Slot, Items: make([]inventory.Item, 0, len(items))}
	for i, item := range items {
		if i == at {
			item.Sockets[index] = socket
		}
		if i == material {
			item.Quantity--
		}
		if item.Quantity > 0 {
			out.Items = append(out.Items, item)
		}
	}
	return out
}

/*
================
firstOfKind

The first bag slot holding this kind of material.
================
*/
func firstOfKind(items []inventory.Item, flags uint16) (int, bool) {
	found := -1
	for i, item := range items {
		if item.Slot < inventory.EquipmentSlotEnd || item.Quantity == 0 || item.TypeFlags&^cashFlag != flags {
			continue
		}
		if found < 0 || item.Slot < items[found].Slot {
			found = i
		}
	}
	return found, found >= 0
}

/*
================
slotIndex
================
*/
func slotIndex(items []inventory.Item, slot uint8) (int, bool) {
	for i, item := range items {
		if item.Slot == slot && slot >= inventory.EquipmentSlotEnd && item.Quantity > 0 {
			return i, true
		}
	}
	return -1, false
}

/*
================
holdsStone
================
*/
func holdsStone(sockets domain.ItemSockets, stone uint32) bool {
	for _, socket := range sockets {
		if socket.Stone == stone {
			return true
		}
	}
	return false
}

/*
================
stoneDegree

A grade no table row names admits nothing.
================
*/
func stoneDegree(class int) int {
	if degree, ok := stoneDegrees[class]; ok {
		return degree
	}
	return int(^uint8(0))
}

/*
================
stoneFits

An armour stone goes on a chest piece alone.
================
*/
func stoneFits(stone SocketStone, flags uint16) bool {
	switch stone.Gear {
	case stoneOnWeapon:
		return EquipmentCategory(flags) == "weapon"
	case stoneOnArmour:
		return EquipmentCategory(flags) == "armor" && flags>>11 == chestTypeID4
	}
	return false
}
