/*
===========================================================================

activity_honor_windows_test.go - the honor ledger's time windows

The overall daily cap (wave 1, slice 2) reads every source's credits at
once: only credits inside the window count, summed by source, and a
spend never frees cap room.

===========================================================================
*/
package store

import (
	"testing"

	"opensro.online/server/internal/domain"
)

// The window the test reads, and a moment inside and after it.
const (
	windowFromMs   = 10_000
	windowToMs     = 20_000
	windowInsideMs = 15_000
	windowAfterMs  = 25_000
)

/*
================
TestHonorEarnedBySourceSumsCreditsInTheWindow
================
*/
func TestHonorEarnedBySourceSumsCreditsInTheWindow(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	defer s.Close()
	if err := s.LoadHonorBalances(testDivision); err != nil {
		t.Fatal(err)
	}
	c := honorCharacter(t, s, "HonorWindow")
	rows := []domain.HonorLedgerRow{
		{AtMs: windowInsideMs, Source: "styria", Ref: "m1", BalanceDelta: 6},
		{AtMs: windowInsideMs, Source: "styria", Ref: "m2", BalanceDelta: 4},
		{AtMs: windowInsideMs, Source: "ctf", Ref: "c1", BalanceDelta: 5},
		{AtMs: windowInsideMs, Source: "shop", Ref: "buy", BalanceDelta: -10},
		{AtMs: windowAfterMs, Source: "styria", Ref: "m3", BalanceDelta: 6},
	}
	for _, row := range rows {
		_, ok := s.UpdateHonor(testDivision, c.ID, "honor-test", func(current domain.CharacterHonor, _ string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
			current.Balance += row.BalanceDelta
			row.BalanceAfter = current.Balance
			return current, row, true
		})
		if !ok {
			t.Fatalf("row %s refused", row.Ref)
		}
	}
	got, err := s.HonorEarnedBySource(testDivision, c.ID, windowFromMs, windowToMs)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got["styria"] != 10 || got["ctf"] != 5 {
		t.Fatalf("earned by source = %v, want styria 10 and ctf 5", got)
	}
}
