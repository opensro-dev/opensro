/*
===========================================================================

stonecheckfirst_test.go - a magic stone checked before the roll

===========================================================================
*/

package alchemy

import (
	"errors"
	"reflect"
	"testing"

	"opensro.online/server/internal/game/item/inventory"
)

/*
================
TestParseStoneCheckFirst
================
*/
func TestParseStoneCheckFirst(t *testing.T) {
	for _, tc := range []struct {
		text string
		want bool
		bad  bool
	}{
		{"", false, false},
		{"off", false, false},
		{" on ", true, false},
		{"true", true, false},
		{"yes", false, true},
	} {
		got, err := ParseStoneCheckFirst(tc.text)
		if got != tc.want || (err != nil) != tc.bad {
			t.Fatalf("%q = %v, %v", tc.text, got, err)
		}
	}
}

/*
================
requireStoneCheckedFirst

With the setting on, the refusal comes without a draw (the empty sequence
fails the test on any) and leaves the bag alone. Only the wrong-equipment
answer has another code than native's.
================
*/
func requireStoneCheckedFirst(t *testing.T, name string, c *Catalog, items []inventory.Item, native Refusal) {
	t.Helper()
	c.StoneCheckFirst = true
	want, before := native, clone(items)
	if native == stoneErrWrongItemNative {
		want = stoneErrWrongItem
	}
	if _, err := c.Stone(items, []uint8{13, 14}, true, 0, sequence(t)); !errors.Is(err, want) {
		t.Fatalf("%s, checked first: %v, want refusal %#x", name, err, uint8(want))
	}
	if !reflect.DeepEqual(items, before) {
		t.Fatalf("%s, checked first: the refusal changed the bag", name)
	}
}

/*
================
TestAFittingStoneIsTheSameUnderBothOrders
================
*/
func TestAFittingStoneIsTheSameUnderBothOrders(t *testing.T) {
	for _, draws := range [][]uint32{{51}, {0, 5, 5, 5, 5}} {
		outcomes := []Outcome{}
		for _, first := range []bool{false, true} {
			c, items := stoneFixture(true)
			c.NoAssimilation, c.StoneCheckFirst = true, first
			result, err := c.Stone(items, []uint8{13, 14}, true, 0, sequence(t, draws...))
			if err != nil {
				t.Fatalf("draws %v, checked first %v: %v", draws, first, err)
			}
			outcomes = append(outcomes, result)
		}
		if !reflect.DeepEqual(outcomes[0], outcomes[1]) {
			t.Fatalf("draws %v: %+v natively, %+v checked first", draws, outcomes[0], outcomes[1])
		}
	}
}

/*
================
TestSpiritRefusesAForeignStoneWithTheSettingsAnswer
================
*/
func TestSpiritRefusesAForeignStoneWithTheSettingsAnswer(t *testing.T) {
	c, items := spiritStoneFixture(true, "MATTR_STR")
	c.StoneCheckFirst = true
	if _, err := c.Stone(items, []uint8{16, 17}, true, 0, sequence(t)); !errors.Is(err, Refusal(stoneErrWrongItem)) {
		t.Fatalf("foreign stone on a Spirit: %v", err)
	}
}
