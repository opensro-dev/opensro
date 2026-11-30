/*
===========================================================================

spend.go - paying with an item: counting and taking bag stacks

A shop priced in a token item (the v1.188 server's payment devices
64-1024: the SD tokens and the arena coin) counts every bag stack of
that item and takes the price from them. The v1.188 server gathers the
token rows by walking the bag from its first slot upward
(its shop token-slot finder starts at slot 13, the bag's
first) and spends them in that order, so the lowest slots empty first.
Equipment sockets never pay.

===========================================================================
*/
package inventory

import "sort"

/*
================
BagCount

The number of codename items across the bag's stacks (a row with no
stack word counts one).
================
*/
func (inv *Inventory) BagCount(codename string) uint64 {
	var held uint64
	for _, item := range inv.items {
		if item.Codename == codename && inv.bagSlot(item.Slot) {
			held += uint64(rowQuantity(item))
		}
	}
	return held
}

/*
================
SpendFromBag

Takes count codename items from the bag's stacks, lowest slot first;
an emptied stack leaves its slot. It returns the touched slots in that
order and changes nothing (false) when the bag holds fewer than count.
================
*/
func (inv *Inventory) SpendFromBag(codename string, count uint64) ([]uint8, bool) {
	if count == 0 {
		return nil, true
	}
	if inv.BagCount(codename) < count {
		return nil, false
	}
	var slots []uint8
	for _, item := range inv.items {
		if item.Codename == codename && inv.bagSlot(item.Slot) {
			slots = append(slots, item.Slot)
		}
	}
	sort.Slice(slots, func(i, j int) bool { return slots[i] < slots[j] })
	var touched []uint8
	for _, slot := range slots {
		if count == 0 {
			break
		}
		index := inv.indexOf(slot)
		held := uint64(rowQuantity(inv.items[index]))
		touched = append(touched, slot)
		if held <= count {
			count -= held
			inv.items = append(inv.items[:index], inv.items[index+1:]...)
			continue
		}
		inv.items[index].Quantity = uint16(held - count)
		count = 0
	}
	return touched, true
}

/*
================
rowQuantity

A row's stack count; a row with no stack word is one item.
================
*/
func rowQuantity(item Item) uint16 {
	if item.Quantity == 0 {
		return 1
	}
	return item.Quantity
}
