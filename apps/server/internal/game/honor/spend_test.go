/*
===========================================================================

spend_test.go - what a daily cap reads of the shop's spends

===========================================================================
*/
package honor

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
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

/*
================
TestAccountSpentTodaySumsTheAccountsCharacters

Two characters of one account share the day's spend; another account's
is not counted, and a character with no account id answers for itself.
================
*/
func TestAccountSpentTodaySumsTheAccountsCharacters(t *testing.T) {
	h := newHarness(t, wednesday, defaultConfig())
	spend := func(id int64, account string) *domain.Character {
		c := h.character(id, account)
		h.award(id, account, 50)
		if !h.engine.SpendInDoor(c, spendCappedCost, spendCappedSource, "buy") {
			t.Fatal("a spend was refused")
		}
		return c
	}
	main := spend(1, "acc1")
	spend(2, "acc1")
	other := spend(3, "acc2")
	for c, want := range map[*domain.Character]uint64{main: 2 * spendCappedCost, other: spendCappedCost} {
		if spent, err := h.engine.AccountSpentToday(c, spendCappedSource); err != nil || spent != want {
			t.Fatalf("account of %d spent %d (%v), want %d", c.ID, spent, err, want)
		}
	}
	main.AccountID = ""
	if spent, err := h.engine.AccountSpentToday(main, spendCappedSource); err != nil || spent != spendCappedCost {
		t.Fatalf("no account id: %d (%v), want the character's own", spent, err)
	}
}
