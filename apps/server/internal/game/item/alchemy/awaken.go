/*
===========================================================================

awaken.go - an Awaken Stone turns a piece of gear into the next degree's

Port-only, later-native (v1.696, #4574), behind SRO_AWAKEN_STONES. The checks
are the later client's own on its Upgrade page, and its help text gives the
rest: a success removes everything on the item but its socket stones, and a
failure destroys the stone alone. (Its failure line says the "upgrade item"
is destroyed; the client still reads the gear from its slot after a failure,
so that names the stone.)

Inferred, as neither the text nor the client says: "everything" includes the
item's attribute bonuses, so the result starts at the lowest ones, and it is
as whole as a new item.

===========================================================================
*/
package alchemy

import (
	"fmt"
	"slices"

	"opensro.online/server/internal/game/item/inventory"
)

// AwakenErrCondition is the later client's refusal. It has several codes
// (0x9c03 to 0x9c07) and one text for them all, "Upgrade requirements not met".
const AwakenErrCondition AwakenRefusal = 0x9c03

const (
	// The options that bar an item: not repairable, and a repair count that
	// ran down to its last.
	awakenNoRepairTag   = 0x6e726570
	awakenRepairTag     = 0x726570
	awakenRepairsLeast  = 1
	awakenOptionIDMask  = 0xffff
	awakenOptionValueAt = 32
)

/*
================
AwakenRefusal
================
*/
type AwakenRefusal uint16

/*
================
AwakenRefusal.Error
================
*/
func (e AwakenRefusal) Error() string { return fmt.Sprintf("awaken refusal 0x%04x", uint16(e)) }

/*
================
AwakenOutcome

Items is the bag after the attempt.
================
*/
type AwakenOutcome struct {
	Items         []inventory.Item
	Target, Stone uint8
	Success       bool
}

/*
================
Catalog.CheckAwaken

The checks an attempt passes when it starts and again when it completes.
Returns the gear's and the stone's places in items.
================
*/
func (c *Catalog) CheckAwaken(items []inventory.Item, target, stone uint8) (int, int, error) {
	if c == nil || c.Awaken == nil || target == stone {
		return 0, 0, AwakenErrCondition
	}
	at, held := slotIndex(items, target)
	from, stocked := slotIndex(items, stone)
	if !held || !stocked {
		return 0, 0, AwakenErrCondition
	}
	gear, material := items[at], items[from]
	ref, row := c.Items[gear.Codename], c.Items[material.Codename]
	rule, upgrades := c.Awaken.Gear[gear.RefObjID]
	switch {
	case !upgrades || ref.ID != gear.RefObjID || row.ID != material.RefObjID:
		return 0, 0, AwakenErrCondition
	case gear.Plus < rule.MinPlus || c.barsAwakening(gear):
		return 0, 0, AwakenErrCondition
	case awakenStoneKinds[row.Flags&^cashFlag] == 0 || !awakenStoneFits(row, ref):
		return 0, 0, AwakenErrCondition
	}
	return at, from, nil
}

/*
================
Catalog.AwakenItem

One attempt: the stone is used either way. items is left as it was.
================
*/
func (c *Catalog) AwakenItem(items []inventory.Item, target, stone uint8, roll Roll) (AwakenOutcome, error) {
	at, from, err := c.CheckAwaken(items, target, stone)
	if err != nil {
		return AwakenOutcome{}, err
	}
	result := c.Items[c.Awaken.Gear[items[at].RefObjID].Result]
	kind := awakenStoneKinds[c.Items[items[from].Codename].Flags&^cashFlag]
	chance, known := c.Awaken.chances[awakenOdds{result.grade(), kind}]
	if !known {
		return AwakenOutcome{}, fmt.Errorf("alchemy: no chance for %s with stone kind %d", result.Name, kind)
	}
	pick, err := draw(roll, ReinforceMaxChance)
	if err != nil {
		return AwakenOutcome{}, err
	}
	out := AwakenOutcome{Items: clone(items), Target: target, Stone: stone, Success: int(pick) < chance}
	if out.Success {
		awakened(&out.Items[at], result)
	}
	if out.Items[from].Quantity--; out.Items[from].Quantity == 0 {
		out.Items = slices.Delete(out.Items, from, from+1)
	}
	return out, nil
}

/*
================
awakened

What stays is the socket stones and what ties the item to its owner. The
caller fills the durability, which needs the item tables.
================
*/
func awakened(item *inventory.Item, result Reference) {
	item.RefObjID, item.Codename, item.TypeFlags = result.ID, result.Name, result.Flags
	item.Plus, item.VarianceBits, item.Durability, item.MagicOptions = 0, 0, 0, nil
}

/*
================
Catalog.barsAwakening
================
*/
func (c *Catalog) barsAwakening(item inventory.Item) bool {
	return slices.ContainsFunc(item.MagicOptions, func(option uint64) bool {
		tag := c.Magic[uint16(option&awakenOptionIDMask)].Tag
		return tag == awakenNoRepairTag || tag == awakenRepairTag && option>>awakenOptionValueAt <= awakenRepairsLeast
	})
}

/*
================
awakenStoneFits

A stone's parameters: the degree, the second type number (gear), then the
third type numbers it is for, one in each byte of the next two.
================
*/
func awakenStoneFits(stone, gear Reference) bool {
	if int64(stone.Params[0]) != int64(gear.Degree()) {
		return false
	}
	return slices.Contains(packedClasses(stone.Params[2], stone.Params[3]), gear.Flags>>7&15)
}
