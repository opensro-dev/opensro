/*
===========================================================================

chance_test.go - the recorded chance is the roll's own odds

===========================================================================
*/
package alchemy

import (
	"slices"
	"testing"

	"opensro.online/server/internal/game/item/inventory"
)

// rollValues is the span of an alchemy roll; laterDraw is any draw after it.
const (
	rollValues = 100
	laterDraw  = 1
)

/*
================
TestOutcomeChanceCountsTheWinningRolls

Every value of the first roll is tried: as many succeed as Chance says,
with and without the catalyst.
================
*/
func TestOutcomeChanceCountsTheWinningRolls(t *testing.T) {
	for _, magic := range []bool{false, true} {
		for _, slots := range [][]uint8{{13, 14}, {13, 14, 15}} {
			wins, chance := winningRolls(t, magic, slots)
			if wins != chance {
				t.Errorf("magic %v, slots %v: %d rolls succeed, Chance says %d", magic, slots, wins, chance)
			}
		}
	}
}

/*
================
winningRolls
================
*/
func winningRolls(t *testing.T, magic bool, slots []uint8) (wins, chance int) {
	t.Helper()
	c, items := catalystFixture(magic)
	for n := range uint32(rollValues) {
		draws := []uint32{n}
		roll := func() (uint32, error) {
			if len(draws) == 0 {
				return laterDraw, nil
			}
			draws = nil
			return n, nil
		}
		r, err := c.Stone(slices.Clone[[]inventory.Item](items), slots, magic, 0, roll)
		if err != nil {
			t.Fatal(err)
		}
		if r.Success {
			wins++
		}
		chance = r.Chance
	}
	return wins, chance
}
