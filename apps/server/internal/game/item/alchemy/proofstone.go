/*
===========================================================================

proofstone.go - the Magic Proof Stone save in the reinforce lane

The later client's Magic Proof Stones are auxiliary enhancers: "it
prevents the destruction of [the named] item; however, its option
level decreases (by -1) if upgrade fails". A stone's first parameter
names the itemdata class of the equipment it covers - 34, 35 and 36
cover the twelfth degree's classes in magic, rare and legend order -
so one stone protects exactly the equipment whose class it names,
whatever the degree.

The reference server's failure application spends the item's Immortal
charge on a destruction outcome and consults no stone. The port spends
a matching stone from the bag next, so an item is destroyed only when
neither protection answers, and an item the Immortal option already
saved behaves exactly as before. The stone is a bag item: the
reinforce request stages only target, elixir and powder.

===========================================================================
*/

package alchemy

import (
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
Catalog.proofStoneIndex

The index in items of the lowest-slot Magic Proof Stone matched to
the target's class, or -1 when the bag holds none. A stack counts
once; the caller spends one stone, not the pile.
================
*/
func (c *Catalog) proofStoneIndex(items []inventory.Item, target Reference) int {
	// The family's item type (3/3/10/8 in the later itemdata the
	// mall import stages).
	proofStoneFlags := wire.PackTypeFlags(3, 3, 10, 8)
	best := -1
	for i, row := range items {
		if row.Quantity == 0 || row.TypeFlags != proofStoneFlags {
			continue
		}
		ref, ok := c.Items[row.Codename]
		if !ok || ref.Flags != proofStoneFlags || ref.ID != row.RefObjID {
			continue
		}
		if ref.Params[0] != uint32(target.Class) || target.Class <= 0 {
			continue
		}
		if best < 0 || row.Slot < items[best].Slot {
			best = i
		}
	}
	return best
}

/*
================
Catalog.saveWithProofStone

Spends one matching Magic Proof Stone out of the planned bag against
a destruction outcome: the target stands at one plus less than it
attempted instead of being destroyed, and the failure reset does not
follow (Reinforce skips it for a proof save). Nothing happens when
the outcome is not destruction or no stone matches.
================
*/
func (c *Catalog) saveWithProofStone(result *Outcome, items []inventory.Item, item *inventory.Item, target Reference) {
	if !result.Destroyed {
		return
	}
	index := c.proofStoneIndex(items, target)
	if index < 0 {
		return
	}
	items[index].Quantity--
	item.Plus--
	result.Destroyed = false
	result.ProofSaved = true
}
