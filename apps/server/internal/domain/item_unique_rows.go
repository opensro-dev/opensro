/*
===========================================================================

item_unique_rows.go - the item rows a counted ledger cannot rebuild

Port-only, not native: the original keeps no item journal. The item
ledger (store/item_ledger.go) counts holdings by codename, which is all
a stack of potions needs: one potion is as good as another. A single
item that carries a plus, magic options (blues) or rolled stats is not:
a +10 ring with every blue is one of a kind, and a count of "-1 ring"
cannot give it back. A player whose bot sold two such rings to an NPC
had nothing on record but that count.

A door therefore also keeps copies of the character's unique rows
(UniqueRow: a plus, or a Seal item) beside its counts, and a door that
ends with one of them gone - sold, dropped, destroyed, traded, stored -
writes the whole row (LostUniqueRows), so support can read it and put
it back exactly.

===========================================================================
*/
package domain

import (
	"slices"
	"strings"
)

// sealCodenameMark marks a Seal item (Star, Moon, Sun): every one is
// worth its row, +0 or not.
const sealCodenameMark = "_RARE"

/*
================
UniqueRow

Whether a row is worth keeping whole: a single (unstacked) item with a
plus, or a Seal item. A +0 drop with random blues is not: bots sell
about 67,000 equipment drops a day to NPCs (live, 2026-12-11), and a
row for each would fill the disk to keep what anyone can farm again.
Stacks and summoner rows never qualify.
================
*/
func UniqueRow(row *InventoryRow) bool {
	if row.StackCount > 1 || row.Summon != nil {
		return false
	}
	return row.Plus > 0 || strings.Contains(row.Codename, sealCodenameMark)
}

/*
================
AppendUniqueRows

Appends a copy of every unique row c holds to dst[:0], over the same
containers AppendItemRowCounts walks, and returns it. A caller that
reuses dst allocates nothing once it is large enough. The copies share
their MagicOptions arrays with the record; LostUniqueRows clones what it
keeps.
================
*/
func AppendUniqueRows(dst []InventoryRow, c *Character) []InventoryRow {
	dst = dst[:0]
	if c == nil {
		return dst
	}
	dst = appendUniqueOf(dst, c.MissionInventory)
	if c.AvatarInventory != nil {
		dst = appendUniqueOf(dst, c.AvatarInventory.Rows)
	}
	dst = appendUniqueOf(dst, c.WornJobGear())
	c.VisitCompanions(func(pet *CharacterCOS) bool {
		if pet.Container != nil {
			dst = appendUniqueOf(dst, pet.Container.Rows)
		}
		return true
	})
	return dst
}

/*
================
appendUniqueOf
================
*/
func appendUniqueOf(dst []InventoryRow, rows []InventoryRow) []InventoryRow {
	for i := range rows {
		if UniqueRow(&rows[i]) {
			dst = append(dst, rows[i])
		}
	}
	return dst
}

/*
================
sameUniqueRow

Whether two rows are the same item: codename, plus, stats and blues.
Slot and durability are not identity: a move or wear is the same item.
================
*/
func sameUniqueRow(a, b *InventoryRow) bool {
	return a.Codename == b.Codename && a.RefObjID == b.RefObjID && a.Plus == b.Plus &&
		a.VarianceBits == b.VarianceBits && slices.Equal(a.MagicOptions, b.MagicOptions)
}

/*
================
LostUniqueRows

The unique rows of before that after no longer holds, as clones, for
the items whose count fell through the door (dropped: item -> how many
fewer). A row is matched once, so two identical rings and one sold
leaves one lost. Capping at the fall keeps an upgrade in the same door
(the old +9 row gone, a +10 row new, the count unchanged) off the record.
================
*/
func LostUniqueRows(before, after []InventoryRow, dropped map[string]int64) []InventoryRow {
	if len(dropped) == 0 {
		return nil
	}
	matched := make([]bool, len(after))
	var lost []InventoryRow
	for i := range before {
		row := &before[i]
		key := ItemHoldingKey(row)
		if dropped[key] <= 0 || keptIn(row, after, matched) {
			continue
		}
		dropped[key]--
		kept := *row
		kept.MagicOptions = slices.Clone(row.MagicOptions)
		lost = append(lost, kept)
	}
	return lost
}

/*
================
keptIn

Whether after still holds row, claiming the first unclaimed match.
================
*/
func keptIn(row *InventoryRow, after []InventoryRow, matched []bool) bool {
	for j := range after {
		if !matched[j] && sameUniqueRow(row, &after[j]) {
			matched[j] = true
			return true
		}
	}
	return false
}
