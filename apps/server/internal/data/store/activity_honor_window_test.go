/*
===========================================================================

activity_honor_window_test.go - the honor ledger's time windows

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

// The rows of the memory tests: a source, its points, and a span past
// the two days memory keeps.
const (
	recentSource   = "shop:card"
	recentPoints   = 8
	recentPastSpan = honorRecentSpanMs + 60*60*1000
)

/*
================
applyRecentRow

One committed row of recentSource at atMs.
================
*/
func applyRecentRow(t *testing.T, s *Store, charID, atMs int64) {
	t.Helper()
	row := domain.HonorLedgerRow{AtMs: atMs, Source: recentSource, Ref: "r", BalanceDelta: recentPoints}
	_, ok := s.UpdateHonor(testDivision, charID, "honor-test", func(current domain.CharacterHonor, _ string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
		current.Balance += row.BalanceDelta
		row.BalanceAfter = current.Balance
		return current, row, true
	})
	if !ok {
		t.Fatal("row refused")
	}
}

/*
================
TestHonorWindowsCountRowsNotYetWritten

A row applied in a door that never commits is in memory only: both
windows count it at once, though the table has nothing.
================
*/
func TestHonorWindowsCountRowsNotYetWritten(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	defer s.Close()
	if err := s.LoadHonorBalances(testDivision); err != nil {
		t.Fatal(err)
	}
	c := honorCharacter(t, s, "HonorUnsaved")
	s.UpdateCharacter(c, "honor-test", func() bool {
		s.UpdateHonorInDoor(testDivision, c.ID, func(current domain.CharacterHonor, _ string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
			current.Balance += recentPoints
			return current, domain.HonorLedgerRow{AtMs: windowInsideMs, Source: recentSource, BalanceDelta: recentPoints, BalanceAfter: current.Balance}, true
		})
		return false
	})
	if written, err := s.ledgerSourceSum(testDivision, recentSource, c.ID, windowFromMs, windowToMs); err != nil || written != 0 {
		t.Fatalf("table holds %d (%v), want the row unwritten", written, err)
	}
	if got, err := s.HonorSourceWindow(testDivision, recentSource, c.ID, windowFromMs, windowToMs); err != nil || got != recentPoints {
		t.Fatalf("source window = %d (%v), want %d", got, err, recentPoints)
	}
	if got, err := s.HonorEarnedBySource(testDivision, c.ID, windowFromMs, windowToMs); err != nil || got[recentSource] != recentPoints {
		t.Fatalf("earned by source = %v (%v)", got, err)
	}
}

/*
================
TestHonorWindowsCountEachRowOnce

Rows written before a restart come from the table, rows applied after
it from memory, and a row both written and kept is counted once; past
the two days memory keeps, the dropped rows come from the table again.
================
*/
func TestHonorWindowsCountEachRowOnce(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTestSync(t, dir, clock)
	if err := s.LoadHonorBalances(testDivision); err != nil {
		t.Fatal(err)
	}
	c := honorCharacter(t, s, "HonorOnce")
	applyRecentRow(t, s, c.ID, windowFromMs)
	s.Close()

	s = openTestSync(t, dir, clock)
	defer s.Close()
	if err := s.LoadHonorBalances(testDivision); err != nil {
		t.Fatal(err)
	}
	applyRecentRow(t, s, c.ID, windowInsideMs)
	window := func(toMs int64) int64 {
		got, err := s.HonorSourceWindow(testDivision, recentSource, c.ID, windowFromMs, toMs)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	if got := window(windowToMs); got != 2*recentPoints {
		t.Fatalf("after the restart = %d, want the two rows once each", got)
	}
	applyRecentRow(t, s, c.ID, windowInsideMs+recentPastSpan)
	if got := window(windowInsideMs + recentPastSpan + 1); got != 3*recentPoints {
		t.Fatalf("past the span = %d, want the three rows once each", got)
	}
}

/*
================
TestHonorRewardWrittenFindsOneReward

The lookup matches the source, the ref and the character, and has no
time limit.
================
*/
func TestHonorRewardWrittenFindsOneReward(t *testing.T) {
	t.Parallel()
	const ref = "student:12"
	s := openTestSync(t, t.TempDir(), newTestClock())
	defer s.Close()
	if err := s.LoadHonorBalances(testDivision); err != nil {
		t.Fatal(err)
	}
	c := honorCharacter(t, s, "HonorPaid")
	s.UpdateHonor(testDivision, c.ID, "honor-test", func(current domain.CharacterHonor, _ string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
		current.Balance += recentPoints
		return current, domain.HonorLedgerRow{AtMs: 1, Source: recentSource, Ref: ref, BalanceDelta: recentPoints, BalanceAfter: current.Balance}, true
	})
	for _, tc := range []struct {
		source, ref string
		charID      int64
		want        bool
	}{
		{recentSource, ref, c.ID, true}, {recentSource, "student:13", c.ID, false},
		{"another", ref, c.ID, false}, {recentSource, ref, c.ID + 1, false},
	} {
		if got, err := s.HonorRewardWritten(testDivision, tc.source, tc.ref, tc.charID); err != nil || got != tc.want {
			t.Errorf("%s %s of %d = %v (%v), want %v", tc.source, tc.ref, tc.charID, got, err, tc.want)
		}
	}
}

/*
================
TestHonorAccountWindowSumsItsCharacters

Two characters of one account and one of another, each with a row before
a restart (the table) and one after it (memory): the account's window
holds its own four, and a character's window its own two.
================
*/
func TestHonorAccountWindowSumsItsCharacters(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTestSync(t, dir, clock)
	if err := s.LoadHonorBalances(testDivision); err != nil {
		t.Fatal(err)
	}
	var ids []int64
	for name, account := range map[string]string{"HonorMain": "acc-shared", "HonorAlt": "acc-shared", "HonorOther": "acc-other"} {
		c := honorCharacter(t, s, name)
		s.UpdateCharacter(c, "account", func() bool { c.AccountID = account; return true })
		applyRecentRow(t, s, c.ID, windowFromMs)
		ids = append(ids, c.ID)
	}
	s.Close()

	s = openTestSync(t, dir, clock)
	defer s.Close()
	if err := s.LoadHonorBalances(testDivision); err != nil {
		t.Fatal(err)
	}
	for _, id := range ids {
		applyRecentRow(t, s, id, windowInsideMs)
	}
	for account, want := range map[string]int64{"acc-shared": 4 * recentPoints, "acc-other": 2 * recentPoints, "acc-none": 0} {
		got, err := s.HonorAccountSourceWindow(testDivision, recentSource, account, windowFromMs, windowToMs)
		if err != nil || got != want {
			t.Fatalf("%s = %d (%v), want %d", account, got, err, want)
		}
	}
	if got, err := s.HonorSourceWindow(testDivision, recentSource, ids[0], windowFromMs, windowToMs); err != nil || got != 2*recentPoints {
		t.Fatalf("one character = %d (%v), want its own two", got, err)
	}
}
