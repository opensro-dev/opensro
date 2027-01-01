/*
===========================================================================

craft.go - learning a recipe and crafting one piece

Port-only, later-native (v1.696, #4575), behind SRO_CRAFTING, SRO_JOB_EQUIPMENT
and SRO_FORTRESS_SIEGE_ENGINES. The later client shows the rules it knows: the materials it lets into its slots, the
count it derives from them and a text per refusal. How its server spends the
materials is inferred from those:

  - each material group is met from the slots the player filled, and a slot
    no group asks for refuses the craft;
  - a slot's stack must hold the whole amount: the client counts the pieces
    a slot allows from that stack alone;
  - no two slots hold the same item, as in the client's window;
  - a batch keeps to the materials it started with: another item put in one of
    its slots ends it;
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

// The later client's crafting refusals (0xB534 and 0xB538). Its texts for a
// low level and for a recipe that still waits exist; their numbers are
// inferred from the neighbours'.
const (
	CraftErrLevel     CraftRefusal = 0x8803
	CraftErrGold      CraftRefusal = 0x8804
	CraftErrNoRecipe  CraftRefusal = 0x8805
	CraftErrLearned   CraftRefusal = 0x8806
	CraftErrCondition CraftRefusal = 0x8807
	CraftErrWait      CraftRefusal = 0x8808
	CraftErrRoom      CraftRefusal = 0x8810
)

// bagFull is allocateProducts' refusal of a product without room.
const bagFull = Refusal(8)

// CraftSlots is how many materials the Craft window takes.
const CraftSlots = 6

// CraftMostPieces is a batch's limit, the client window's own (craftPieces).
const CraftMostPieces = 250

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
CraftStack

A material as the batch began with it: its bag slot and what lay there.
================
*/
type CraftStack struct {
	Slot     uint8
	RefObjID uint32
}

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
CraftRules.ScrollLesson

The recipe a scroll teaches this player, or why it does not.
================
*/
func (r *CraftRules) ScrollLesson(scroll string, level int64, learned []uint32) (uint32, error) {
	id, teaches := r.Scrolls[scroll]
	switch {
	case !teaches:
		return 0, CraftErrNoRecipe
	case slices.Contains(learned, id):
		return 0, CraftErrLearned
	case level < r.Recipes[id].Level:
		return 0, CraftErrLevel
	}
	return id, nil
}

/*
================
CraftRules.Known

The recipes a player can craft: what they learned and what everyone knows.
================
*/
func (r *CraftRules) Known(learned []uint32) []uint32 {
	return append(slices.Clone(learned), r.Untaught...)
}

/*
================
Catalog.CraftPiece

One piece from the materials PinMaterials chose. items is left as it was.
================
*/
func (c *Catalog) CraftPiece(items []inventory.Item, recipe CraftRecipe, stacks []CraftStack, bagEnd uint8, roll Roll) (CraftOutcome, error) {
	consume, err := recipe.spend(items, stacks)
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
CraftRecipe.PinMaterials

What lies in slots, when it is what one piece needs.
================
*/
func (r CraftRecipe) PinMaterials(items []inventory.Item, slots []uint8) ([]CraftStack, error) {
	stacks := make([]CraftStack, 0, len(slots))
	for _, slot := range slots {
		at, found := slotIndex(items, slot)
		if !found {
			return nil, CraftErrCondition
		}
		stacks = append(stacks, CraftStack{Slot: slot, RefObjID: items[at].RefObjID})
	}
	if _, err := r.spend(items, stacks); err != nil {
		return nil, err
	}
	return stacks, nil
}

/*
================
CraftRecipe.spend

What each slot gives for one piece. One slot an item, so take's count is of
different items.
================
*/
func (r CraftRecipe) spend(items []inventory.Item, stacks []CraftStack) (map[uint8]uint32, error) {
	held := map[uint32]inventory.Item{}
	for _, stack := range stacks {
		at, found := slotIndex(items, stack.Slot)
		_, twice := held[stack.RefObjID]
		if twice || !found || stack.Slot < inventory.EquipmentSlotEnd || items[at].RefObjID != stack.RefObjID {
			return nil, CraftErrCondition
		}
		held[stack.RefObjID] = items[at]
	}
	consume := map[uint8]uint32{}
	for _, group := range r.Materials {
		if !group.take(held, consume) {
			return nil, CraftErrCondition
		}
	}
	for _, item := range held {
		if amount := consume[item.Slot]; amount == 0 || amount > uint32(item.Quantity) {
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
func (g CraftGroup) take(held map[uint32]inventory.Item, consume map[uint8]uint32) bool {
	needed, met := len(g.Items), 0
	if g.One {
		needed = 1
	}
	for _, want := range g.Items {
		item, found := held[want.RefObjID]
		if !found {
			continue
		}
		consume[item.Slot] += want.Amount
		met++
	}
	return met == needed
}

/*
================
Catalog.craftProducts

Each result row rolls on its own, a sure stone and, more rarely, a second, or
one row comes (oneProduct).
================
*/
func (c *Catalog) craftProducts(recipe CraftRecipe, roll Roll) ([]Product, error) {
	if recipe.OneResult {
		return c.oneProduct(recipe.Results, roll)
	}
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
Catalog.oneProduct

One row, drawn by its share of the whole.
================
*/
func (c *Catalog) oneProduct(results []CraftResult, roll Roll) ([]Product, error) {
	whole := uint32(0)
	for _, result := range results {
		whole += result.Chance
	}
	pick, err := draw(roll, whole)
	if err != nil {
		return nil, err
	}
	for _, result := range results {
		if pick < result.Chance {
			return []Product{{Reference: c.Items[result.Codename], Quantity: result.Amount}}, nil
		}
		pick -= result.Chance
	}
	return nil, fmt.Errorf("alchemy: no result of %d for a draw below %d", len(results), whole)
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
