/*
===========================================================================

craft.go - learning a recipe and crafting one piece

Port-only, later-native (v1.696, #4575), behind SRO_CRAFTING. The later
client shows the rules it knows: the materials it lets into its slots, the
count it derives from them and a text per refusal. How its server spends the
materials is inferred from those:

  - each material group is met from the slots the player filled, and a slot
    no group asks for refuses the craft;
  - a slot's stack must hold the whole amount: the client counts the pieces
    a slot allows from that stack alone;
  - every piece is spent and rolled on its own, so a stopped batch keeps the
    pieces it finished.

===========================================================================
*/
package alchemy

import (
	"errors"
	"fmt"
	"slices"

	"opensro.online/server/internal/game/item/inventory"
)

// The later client's crafting refusals (0xB534 and 0xB538). Its text for a
// low level exists; the number is inferred from its neighbours.
const (
	CraftErrLevel     CraftRefusal = 0x8803
	CraftErrGold      CraftRefusal = 0x8804
	CraftErrNoRecipe  CraftRefusal = 0x8805
	CraftErrLearned   CraftRefusal = 0x8806
	CraftErrCondition CraftRefusal = 0x8807
	CraftErrRoom      CraftRefusal = 0x8810
)

// bagFull is allocateProducts' refusal of a product without room.
const bagFull = Refusal(8)

// CraftSlots is how many materials the Craft window takes.
const CraftSlots = 6

/*
================
CraftRefusal
================
*/
type CraftRefusal uint16

/*
================
CraftRefusal.Error
================
*/
func (e CraftRefusal) Error() string { return fmt.Sprintf("craft refusal 0x%04x", uint16(e)) }

/*
================
CraftOutcome

Made is the bag slots the results of the piece lie in; none when the piece
failed.
================
*/
type CraftOutcome struct {
	Items []inventory.Item
	Made  []uint8
}

/*
================
CraftRules.Lesson

The gold npc asks this player for a recipe, or why it does not teach it.
================
*/
func (r *CraftRules) Lesson(npc string, id uint32, level int64, gold uint64, learned []uint32) (uint64, error) {
	price, taught := r.Lessons[npc][id]
	switch {
	case !taught:
		return 0, CraftErrNoRecipe
	case slices.Contains(learned, id):
		return 0, CraftErrLearned
	case level < r.Recipes[id].Level:
		return 0, CraftErrLevel
	case gold < price:
		return 0, CraftErrGold
	}
	return price, nil
}

/*
================
Catalog.CraftPiece

One piece from the materials in slots. items is left as it was.
================
*/
func (c *Catalog) CraftPiece(items []inventory.Item, recipe CraftRecipe, slots []uint8, bagEnd uint8, roll Roll) (CraftOutcome, error) {
	consume, err := recipe.spend(items, slots)
	if err != nil {
		return CraftOutcome{}, err
	}
	products, err := c.craftProducts(recipe, roll)
	if err != nil {
		return CraftOutcome{}, err
	}
	after, err := allocateProducts(items, consume, products, bagEnd)
	if errors.Is(err, bagFull) {
		return CraftOutcome{}, CraftErrRoom
	}
	if err != nil {
		return CraftOutcome{}, err
	}
	return CraftOutcome{Items: after, Made: grownSlots(items, after)}, nil
}

/*
================
CraftRecipe.CheckMaterials

Whether slots hold what one piece needs.
================
*/
func (r CraftRecipe) CheckMaterials(items []inventory.Item, slots []uint8) error {
	_, err := r.spend(items, slots)
	return err
}

/*
================
CraftRecipe.spend

What each slot gives for one piece.
================
*/
func (r CraftRecipe) spend(items []inventory.Item, slots []uint8) (map[uint8]uint32, error) {
	held := map[uint8]inventory.Item{}
	for _, slot := range slots {
		at, found := slotIndex(items, slot)
		if _, twice := held[slot]; twice || !found || slot < inventory.EquipmentSlotEnd {
			return nil, CraftErrCondition
		}
		held[slot] = items[at]
	}
	consume := map[uint8]uint32{}
	for _, group := range r.Materials {
		if !group.take(held, consume) {
			return nil, CraftErrCondition
		}
	}
	for slot, item := range held {
		if amount := consume[slot]; amount == 0 || amount > uint32(item.Quantity) {
			return nil, CraftErrCondition
		}
	}
	return consume, nil
}

/*
================
CraftGroup.take

Books the group's amounts on the slots that hold its items; false when they
are not exactly the items it needs.
================
*/
func (g CraftGroup) take(held map[uint8]inventory.Item, consume map[uint8]uint32) bool {
	needed, met := len(g.Items), 0
	if g.One {
		needed = 1
	}
	for slot, item := range held {
		at := slices.IndexFunc(g.Items, func(want CraftAmount) bool { return want.RefObjID == item.RefObjID })
		if at < 0 {
			continue
		}
		consume[slot] += g.Items[at].Amount
		met++
	}
	return met == needed
}

/*
================
Catalog.craftProducts

Each result row rolls on its own: a sure stone and, more rarely, a second.
================
*/
func (c *Catalog) craftProducts(recipe CraftRecipe, roll Roll) ([]Product, error) {
	products := make([]Product, 0, len(recipe.Results))
	for _, result := range recipe.Results {
		pick, err := draw(roll, craftChanceWhole)
		if err != nil {
			return nil, err
		}
		if pick < result.Chance {
			products = append(products, Product{Reference: c.Items[result.Codename], Quantity: result.Amount})
		}
	}
	return products, nil
}

/*
================
grownSlots

The slots that hold more than before, or another item, in bag order: a result
may lie where a used-up material was.
================
*/
func grownSlots(before, after []inventory.Item) []uint8 {
	had := map[uint8]inventory.Item{}
	for _, item := range before {
		had[item.Slot] = item
	}
	var slots []uint8
	for _, item := range after {
		if old := had[item.Slot]; item.RefObjID != old.RefObjID || item.Quantity > old.Quantity {
			slots = append(slots, item.Slot)
		}
	}
	slices.Sort(slots)
	return slots
}
