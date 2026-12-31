/*
===========================================================================

jobgear_test.go - which items are job gear, where they go and what they ask

===========================================================================
*/
package jobgear

import (
	"slices"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestEveryPlaceHasItsSlot

The twenty staged types fill the eleven slots of each job, the ring two.
================
*/
func TestEveryPlaceHasItsSlot(t *testing.T) {
	want := [][]uint8{{0}, {2}, {1}, {4}, {3}, {5}, {6}, {7}, {8}, {9, 10}}
	for number := uint8(1); number <= 2*places; number++ {
		piece, ok := Of(wire.PackTypeFlags(3, 1, 8, number))
		job := uint8(domain.JobHunter)
		if number > places {
			job = domain.JobThief
		}
		if !ok || piece.Job != job {
			t.Fatalf("type %d: %+v, %t", number, piece, ok)
		}
		var slots []uint8
		for slot := uint8(0); slot <= Slots; slot++ {
			if piece.Fits(slot) {
				slots = append(slots, slot)
			}
		}
		if !slices.Equal(slots, want[(number-1)%places]) {
			t.Errorf("type %d is worn in %v, want %v", number, slots, want[(number-1)%places])
		}
	}
}

/*
================
TestOtherItemsAreNoJobGear
================
*/
func TestOtherItemsAreNoJobGear(t *testing.T) {
	for _, flags := range []uint16{0, wire.PackTypeFlags(3, 1, 8, 0), wire.PackTypeFlags(3, 1, 8, 21), wire.PackTypeFlags(3, 1, 7, 3),
		wire.PackTypeFlags(3, 3, 8, 1), wire.PackTypeFlags(3, 1, 8, 1) | 1} {
		if piece, ok := Of(flags); ok {
			t.Errorf("%#x is job gear: %+v", flags, piece)
		}
		if StatFlags(flags) != flags {
			t.Errorf("%#x has the stats of %#x", flags, StatFlags(flags))
		}
	}
}

/*
================
TestRequiredLevel

The later client's five job levels on this game's seven.
================
*/
func TestRequiredLevel(t *testing.T) {
	for later, want := range map[int64]int64{0: 0, 20: 2, 50: 3, 80: 5, 100: 6, 120: 7} {
		for _, kind := range []int64{thiefLevelType, hunterLevelType} {
			ref := &enterworld.ItemRef{ReqQuadTypes: [4]int64{kind, -1, -1, -1}, ReqQuadValues: [4]int64{later}}
			if got := RequiredLevel(ref); got != want {
				t.Errorf("later level %d of type %d asks for %d, want %d", later, kind, got, want)
			}
		}
	}
	level := &enterworld.ItemRef{ReqQuadTypes: [4]int64{1, -1, -1, -1}, ReqQuadValues: [4]int64{90}}
	if got := RequiredLevel(level); got != 0 {
		t.Errorf("a character level asks for job level %d", got)
	}
}

/*
================
TestNamed

The import's items by name, and the job suits and goods that are not its own.
================
*/
func TestNamed(t *testing.T) {
	for codename, want := range map[string]bool{
		"ITEM_TRADE_HUNTER_HELM_A_PA": true, "ITEM_TRADE_THIEF_RING_E_DA_RARE": true,
		"ITEM_TRADE_MATERIAL_LIGHTSTONE_A": true, "ITEM_ETC_TRADE_MATERIAL_DESTROYSTONE": true,
		"ITEM_CH_M_TRADE_HUNTER_01": false, "ITEM_ETC_TRADE_CH_01": false, "": false,
	} {
		if got := Named(codename); got != want {
			t.Errorf("%q: %v", codename, got)
		}
	}
}

/*
================
TestStoneIsTheBestGradeALevelWears
================
*/
func TestStoneIsTheBestGradeALevelWears(t *testing.T) {
	for level, grade := range map[int64]string{0: "A", 1: "A", 2: "A", 3: "B", 4: "B", 5: "C", 6: "D", 7: "E", 8: "E"} {
		if got := Stone(level); got != "ITEM_TRADE_MATERIAL_LIGHTSTONE_"+grade || !Named(got) {
			t.Fatalf("level %d: %s, want grade %s", level, got, grade)
		}
	}
}
