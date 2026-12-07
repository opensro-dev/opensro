/*
===========================================================================

activity_honor_test.go - Activity Honor tables (layout 18)

A balance and its ledger row are durable together (the commit carries
both), a change made inside another door rides that door's commit, an
evaluation and a weekly archive persist with the scheduler mark that
names them, and the standings read only the asked week.

===========================================================================
*/
package store

import (
	"errors"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
creditHonor

One credit as the engine makes it: both counters rise and the change's
row is noted in the same door.
================
*/
func creditHonor(current domain.CharacterHonor, points, weekMs int64, ref string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
	next := current
	next.Balance += points
	next.Weekly += points
	next.WeekMs = weekMs
	return next, domain.HonorLedgerRow{Source: "gm", Ref: ref, WeeklyDelta: points, BalanceDelta: points,
		WeeklyAfter: next.Weekly, BalanceAfter: next.Balance, WeekMs: weekMs}, true
}

/*
================
honorCharacter
================
*/
func honorCharacter(t *testing.T, s *Store, name string) *domain.Character {
	t.Helper()
	c := seededCharacter()
	c.Name = name
	if err := s.CreateCharacter(testDivision, "acc-"+name, c); err != nil {
		t.Fatal(err)
	}
	return c
}

/*
================
TestHonorBalanceAndLedgerRideTheCommit

A failed commit keeps the balance and the row pending and writes
neither; the next commit writes both once; both survive a reopen.
================
*/
func TestHonorBalanceAndLedgerRideTheCommit(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTest(t, dir, clock)
	if err := s.LoadHonorBalances(testDivision); err != nil {
		t.Fatal(err)
	}
	c := honorCharacter(t, s, "HonorOne")
	credit := func(points int64, ref string) bool {
		_, ok := s.UpdateHonor(testDivision, c.ID, "honor-test", func(current domain.CharacterHonor, _ string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
			return creditHonor(current, points, 1000, ref)
		})
		return ok
	}

	s.FailCommits(errors.New("disk failure"))
	if !credit(20, "r1") {
		t.Fatal("the credit refused")
	}
	s.FailCommits(nil)
	if rows, _ := s.HonorLedger(testDivision, c.ID); len(rows) != 0 {
		t.Fatalf("a failed commit wrote %d ledger rows", len(rows))
	}
	if !credit(5, "r2") {
		t.Fatal("the second credit refused")
	}
	s.Close()

	s = openTest(t, dir, clock)
	defer s.Close()
	rows, err := s.HonorLedger(testDivision, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[0].Ref != "r1" || rows[1].BalanceAfter != 25 || rows[1].AccountID != "acc-HonorOne" {
		t.Fatalf("ledger after reopen = %+v", rows)
	}
	if err := s.LoadHonorBalances(testDivision); err != nil {
		t.Fatal(err)
	}
	if got := s.HonorBalanceOf(testDivision, c.ID); got.Balance != 25 || got.Weekly != 25 || got.WeekMs != 1000 {
		t.Fatalf("balances after reopen = %+v", got)
	}
	credits, err := s.HonorRecentRewards(testDivision, 0)
	if err != nil || len(credits) != 2 || credits[0].Ref != "r1" || credits[1].Ref != "r2" {
		t.Fatalf("recent rewards = %+v, %v", credits, err)
	}
}

/*
================
TestHonorInDoorRidesTheCallersDoor

A debit made inside another door (the Honor Shop's purchase) commits
with that door's own change, and a declined change moves nothing.
================
*/
func TestHonorInDoorRidesTheCallersDoor(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTest(t, dir, clock)
	if err := s.LoadHonorBalances(testDivision); err != nil {
		t.Fatal(err)
	}
	c := honorCharacter(t, s, "HonorShop")
	s.UpdateHonor(testDivision, c.ID, "honor-test", func(current domain.CharacterHonor, _ string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
		return creditHonor(current, 100, 1000, "seed")
	})
	spend := func(cost int64) func(domain.CharacterHonor, string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
		return func(current domain.CharacterHonor, _ string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
			if current.Balance < cost {
				return current, domain.HonorLedgerRow{}, false
			}
			next := current
			next.Balance -= cost
			return next, domain.HonorLedgerRow{Source: "shop", Ref: "buy", BalanceDelta: -cost, BalanceAfter: next.Balance}, true
		}
	}
	gold := int64(777)
	if !s.UpdateCharacter(c, "shop-buy", func() bool {
		if _, ok := s.UpdateHonorInDoor(testDivision, c.ID, spend(500)); ok {
			t.Error("a short balance was debited")
		}
		if _, ok := s.UpdateHonorInDoor(testDivision, c.ID, spend(60)); !ok {
			return false
		}
		c.Gold = &gold
		return true
	}) {
		t.Fatal("the purchase door refused")
	}
	s.Close()

	s = openTest(t, dir, clock)
	defer s.Close()
	if err := s.LoadHonorBalances(testDivision); err != nil {
		t.Fatal(err)
	}
	reloaded := s.characterByIDLocked(testDivision, c.ID)
	if got := s.HonorBalanceOf(testDivision, c.ID); got.Balance != 40 || got.Weekly != 100 || reloaded.Gold == nil || *reloaded.Gold != 777 {
		t.Fatalf("after the purchase: honor %+v, gold %v", got, reloaded.Gold)
	}
	if rows, _ := s.HonorLedger(testDivision, c.ID); len(rows) != 2 || rows[1].BalanceDelta != -60 {
		t.Fatalf("ledger = %+v", rows)
	}
}

/*
================
TestHonorEvaluationAndArchivePersist

An evaluation's rows, its mark and its audit row persist together;
storing the same period again (a GM's re-run) replaces its rows and its
audit row names the GM and what it replaced; a weekly archive moves the
week mark.
================
*/
func TestHonorEvaluationAndArchivePersist(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTest(t, dir, clock)
	first := []domain.HonorPlacement{{CharID: 1, Ranking: 1, Points: 50, Tier: 1}, {CharID: 2, Ranking: 2, Points: 40, Tier: 1}}
	scheduled, err := s.SaveHonorEvaluation(testDivision, domain.HonorEvaluationRun{EpochMs: 43_200_000, AtMs: 43_200_500}, first)
	if err != nil || scheduled.Rerun || scheduled.Placements != 2 {
		t.Fatalf("scheduled run = %+v, %v", scheduled, err)
	}
	manual, err := s.SaveHonorEvaluation(testDivision, domain.HonorEvaluationRun{EpochMs: 43_200_000, AtMs: 50_000_000, Actor: "GameMaster"}, first[:1])
	if err != nil || !manual.Rerun || manual.Replaced != 2 || manual.Placements != 1 {
		t.Fatalf("GM re-run = %+v, %v", manual, err)
	}
	week := map[int64][]domain.HonorPlacement{345_600_000: {{CharID: 2, Ranking: 1, Points: 90, Tier: 1}}}
	if err := s.SaveHonorWeekArchive(testDivision, week, 950_400_000); err != nil {
		t.Fatal(err)
	}
	s.Close()

	s = openTest(t, dir, clock)
	defer s.Close()
	state, err := s.LoadHonorState(testDivision)
	if err != nil || state.LastEvaluationMs != 43_200_000 || state.LastWeekMs != 950_400_000 {
		t.Fatalf("state = %+v, %v", state, err)
	}
	evaluated, err := s.LoadHonorEvaluation(testDivision, 43_200_000)
	if err != nil || len(evaluated) != 1 || evaluated[0].CharID != 1 {
		t.Fatalf("evaluation = %+v, %v", evaluated, err)
	}
	archived, err := s.LoadHonorWeekArchive(testDivision, 345_600_000)
	if err != nil || len(archived) != 1 || archived[0].Points != 90 {
		t.Fatalf("archive = %+v, %v", archived, err)
	}
	runs, err := s.HonorEvaluationRuns(testDivision, 10)
	if err != nil || len(runs) != 2 || runs[0].Actor != "GameMaster" || !runs[0].Rerun || runs[0].Replaced != 2 || runs[1].Actor != "" {
		t.Fatalf("evaluation audit = %+v, %v", runs, err)
	}
	if other, _ := s.LoadHonorState("elsewhere"); other != (domain.HonorSchedule{}) {
		t.Fatalf("another division's state = %+v", other)
	}
}

/*
================
TestHonorStandingsReadOnlyTheWeek

Scores of another week and delete-pending characters are not standings;
a delete-pending character takes no new honor.
================
*/
func TestHonorStandingsReadOnlyTheWeek(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	defer s.Close()
	if err := s.LoadHonorBalances(testDivision); err != nil {
		t.Fatal(err)
	}
	names := []string{"HonorNow", "HonorOld", "HonorGone"}
	weeks := []int64{2000, 1000, 2000}
	for i, name := range names {
		c := honorCharacter(t, s, name)
		if _, ok := s.UpdateHonor(testDivision, c.ID, "honor-test", func(current domain.CharacterHonor, _ string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
			return creditHonor(current, 10, weeks[i], name)
		}); !ok {
			t.Fatal("credit refused")
		}
		if name == "HonorGone" {
			s.UpdateCharacter(c, "delete", func() bool { c.DeletePending = true; return true })
			if _, ok := s.UpdateHonor(testDivision, c.ID, "honor-test", func(current domain.CharacterHonor, _ string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
				return creditHonor(current, 10, 2000, "late")
			}); ok {
				t.Fatal("a delete-pending character took honor")
			}
		}
	}
	standings := s.HonorStandings(testDivision, 2000, 2000)
	if len(standings) != 1 || standings[0].Name != "HonorNow" || standings[0].Points != 10 {
		t.Fatalf("standings = %+v", standings)
	}
	if both := s.HonorStandings(testDivision, 0, 2000); len(both) != 2 {
		t.Fatalf("standings over two weeks = %+v", both)
	}
}
