/*
===========================================================================

spend_test.go - what a daily cap reads of the shop's spends

===========================================================================
*/
package honor

import (
	"testing"
	"time"
)

// The test's spends: a capped source, another one, and their costs.
const (
	spendCappedSource = "shop:item_mall_gacha_card"
	spendCappedCost   = 16
	spendOtherCost    = 9
)

/*
================
TestSpentTodayCountsOneSourceInTheHonorDay

SpentToday sums one source's spends in the current honor day: another
source's spend is not counted, and the next honor day (04:00 UTC)
starts from nothing.
================
*/
func TestSpentTodayCountsOneSourceInTheHonorDay(t *testing.T) {
	h := newHarness(t, wednesday, defaultConfig())
	c := h.character(1, "acc1")
	h.award(1, "a", 50)
	if !h.engine.SpendInDoor(c, spendCappedCost, spendCappedSource, "buy-1") ||
		!h.engine.SpendInDoor(c, spendOtherCost, SourceShop, "buy-2") {
		t.Fatal("a spend was refused")
	}
	if spent, err := h.engine.SpentToday(c, spendCappedSource); err != nil || spent != spendCappedCost {
		t.Fatalf("spent today = %d (%v), want %d", spent, err, spendCappedCost)
	}
	h.at(time.Date(2026, 12, 3, 4, 0, 0, 0, time.UTC))
	if spent, err := h.engine.SpentToday(c, spendCappedSource); err != nil || spent != 0 {
		t.Fatalf("next honor day = %d (%v), want 0", spent, err)
	}
}
