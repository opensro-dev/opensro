/*
===========================================================================

temple_reputation_test.go - the temple area-point totals survive a
restart, per division

===========================================================================
*/
package store

import (
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestTempleReputationSurvivesAReopen

Each division keeps its own four totals and its two gate periods
across a close and reopen; an untouched division keeps none.
================
*/
func TestTempleReputationSurvivesAReopen(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	want := domain.TempleReputation{AnubisTraderHunter: 400, AnubisRobber: 0, HaroerisTraderHunter: 100, HaroerisRobber: 500,
		AnubisPeriodStartMs: 1_000_000, HaroerisPeriodStartMs: 2_000_000,
		AnubisPeriodState: 3, HaroerisPeriodState: 2}
	if err := s.SaveTempleReputation(testDivision, want); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveTempleReputation("another", domain.TempleReputation{HaroerisRobber: 7}); err != nil {
		t.Fatal(err)
	}
	if got := s.TempleReputation(testDivision); got != want {
		t.Fatalf("in memory = %+v, want %+v", got, want)
	}
	s.Close()
	reopened := openTest(t, dir, newTestClock())
	if got := reopened.TempleReputation(testDivision); got != want {
		t.Fatalf("after reopen = %+v, want %+v", got, want)
	}
	if got := reopened.TempleReputation("another"); got != (domain.TempleReputation{HaroerisRobber: 7}) {
		t.Fatalf("another division = %+v", got)
	}
	if got := reopened.TempleReputation("never-saved"); got != (domain.TempleReputation{}) {
		t.Fatalf("never-saved division = %+v, want zero", got)
	}
}

/*
================
TestTempleReputationRefusesAnInvalidDivision

A blank or padded division name is refused and leaves the store alone.
================
*/
func TestTempleReputationRefusesAnInvalidDivision(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	defer s.Close()
	for _, division := range []string{"", " ", " padded "} {
		if err := s.SaveTempleReputation(division, domain.TempleReputation{AnubisTraderHunter: 1}); err == nil {
			t.Fatalf("division %q was accepted", division)
		}
	}
}
