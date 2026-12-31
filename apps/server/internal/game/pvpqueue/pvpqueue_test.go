/*
===========================================================================

pvpqueue_test.go - the duel queue's book, window, guards and estimate

===========================================================================
*/
package pvpqueue

import (
	"testing"
	"time"
)

// The test modes and their team sizes.
const (
	solo = 1
	duo  = 2
)

// t0 is the test clock's origin.
var t0 = time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)

/*
================
newBook
================
*/
func newBook() *Book {
	return New(map[int]int{solo: 1, duo: 2})
}

/*
================
one

A solo entry for character id on account acct.
================
*/
func one(id int64, acct string, rating int, at time.Time) Entry {
	return Entry{Mode: solo, Members: []Member{{CharacterID: id, Account: acct}}, Rating: rating, JoinedAt: at}
}

/*
================
TestJoinRefusesDoubleQueueAndWrongSize
================
*/
func TestJoinRefusesDoubleQueueAndWrongSize(t *testing.T) {
	b := newBook()
	if got := b.Join(one(1, "a", 1000, t0)); got != JoinOK {
		t.Fatalf("join = %d", got)
	}
	if got := b.Join(one(1, "a", 1000, t0)); got != JoinAlreadyQueued {
		t.Fatalf("second join = %d", got)
	}
	party := Entry{Mode: duo, Members: []Member{{CharacterID: 2, Account: "b"}}, Rating: 1000, JoinedAt: t0}
	if got := b.Join(party); got != JoinBadSize {
		t.Fatalf("a party of one in 2v2 = %d", got)
	}
}

/*
================
TestWindowWidensAndCaps
================
*/
func TestWindowWidensAndCaps(t *testing.T) {
	if Window(0) != WindowStart || Window(WindowEvery) != WindowStart+WindowStep {
		t.Fatal("window does not widen every WindowEvery")
	}
	if Window(time.Hour) != WindowMax {
		t.Fatal("window is not capped")
	}
}

/*
================
TestMatchWaitsForTheWindow

A 300-point gap does not match at once, and does after the window has
widened past it.
================
*/
func TestMatchWaitsForTheWindow(t *testing.T) {
	b := newBook()
	b.Join(one(1, "a", 1000, t0))
	b.Join(one(2, "b", 1300, t0))
	if pairs := b.Match(t0); len(pairs) != 0 {
		t.Fatalf("matched at once: %+v", pairs)
	}
	pairs := b.Match(t0.Add(4 * WindowEvery))
	if len(pairs) != 1 || b.Len(solo) != 0 {
		t.Fatalf("pairs = %+v, left %d", pairs, b.Len(solo))
	}
}

/*
================
TestMatchOldestFirst
================
*/
func TestMatchOldestFirst(t *testing.T) {
	b := newBook()
	b.Join(one(3, "c", 1000, t0.Add(2*time.Second)))
	b.Join(one(1, "a", 1000, t0))
	b.Join(one(2, "b", 1000, t0.Add(time.Second)))
	pairs := b.Match(t0.Add(3 * time.Second))
	if len(pairs) != 1 || pairs[0].A.Members[0].CharacterID != 1 || pairs[0].B.Members[0].CharacterID != 2 {
		t.Fatalf("pairs = %+v", pairs)
	}
}

/*
================
TestSameAccountNeverMeets

Edge case 8: two characters of one account are never matched.
================
*/
func TestSameAccountNeverMeets(t *testing.T) {
	b := newBook()
	b.Join(one(1, "a", 1000, t0))
	b.Join(one(2, "a", 1000, t0))
	if pairs := b.Match(t0.Add(time.Hour)); len(pairs) != 0 {
		t.Fatalf("alts matched: %+v", pairs)
	}
}

/*
================
TestRematchCooldown

Edge case 8: a pair that met is matched again at once when nobody else
fits (owner, 2026-12-12: two players queueing again after their match
were never matched), but within RematchCooldown either one meets someone
else first when someone else fits.
================
*/
func TestRematchCooldown(t *testing.T) {
	b := newBook()
	b.Join(one(1, "a", 1000, t0))
	b.Join(one(2, "b", 1000, t0))
	b.Match(t0)
	b.Join(one(1, "a", 1000, t0))
	b.Join(one(2, "b", 1000, t0))
	if pairs := b.Match(t0.Add(time.Minute)); len(pairs) != 1 {
		t.Fatalf("a pair alone in the queue never met again: %+v", pairs)
	}
	b.Join(one(1, "a", 1000, t0))
	b.Join(one(2, "b", 1000, t0))
	b.Join(one(3, "c", 1000, t0.Add(time.Second)))
	pairs := b.Match(t0.Add(2 * time.Minute))
	if len(pairs) != 1 || pairs[0].B.Members[0].CharacterID != 3 {
		t.Fatalf("a recent pair met again while someone else fit: %+v", pairs)
	}
}

/*
================
TestRequeueKeepsTheWait

Edge case 7: an entry whose opponent was not ready goes back with its
JoinedAt, ahead of a newer entry.
================
*/
func TestRequeueKeepsTheWait(t *testing.T) {
	b := newBook()
	b.Join(one(1, "a", 1000, t0))
	b.Join(one(2, "b", 1000, t0))
	pair := b.Match(t0)[0]
	b.Requeue(pair.A)
	b.Join(one(3, "c", 1000, t0.Add(time.Minute)))
	b.Join(one(4, "d", 1000, t0.Add(2*time.Minute)))
	pairs := b.Match(t0.Add(3 * time.Minute))
	if len(pairs) != 1 || pairs[0].A.Members[0].CharacterID != 1 {
		t.Fatalf("requeued entry lost its place: %+v", pairs)
	}
}

/*
================
TestTeamsMatchAndLeaveTogether
================
*/
func TestTeamsMatchAndLeaveTogether(t *testing.T) {
	b := newBook()
	team := func(x, y int64, acct string) Entry {
		return Entry{Mode: duo, Members: []Member{{x, acct + "1"}, {y, acct + "2"}}, Rating: 1000, JoinedAt: t0}
	}
	b.Join(team(1, 2, "a"))
	b.Join(team(3, 4, "b"))
	if _, ok := b.Leave(2); !ok || b.Len(duo) != 1 {
		t.Fatal("a member's leave did not take the party out")
	}
	b.Join(team(1, 2, "a"))
	if pairs := b.Match(t0); len(pairs) != 1 {
		t.Fatalf("teams did not match: %+v", pairs)
	}
}

/*
================
TestEstimate
================
*/
func TestEstimate(t *testing.T) {
	b := newBook()
	if b.Estimate(solo, 1000) != EstimateDefault {
		t.Fatal("no history is not the default")
	}
	for _, s := range []int{10, 30, 20} {
		b.RecordWait(solo, 1010, time.Duration(s)*time.Second)
	}
	if got := b.Estimate(solo, 1050); got != 20*time.Second {
		t.Fatalf("median = %v", got)
	}
	if b.Estimate(duo, 1050) != EstimateDefault {
		t.Fatal("a 1v1 wait leaked into 2v2")
	}
	for range EstimateSamples * 2 {
		b.RecordWait(solo, 1000, time.Second)
	}
	if got := b.Estimate(solo, 1000); got != time.Second {
		t.Fatalf("old samples were kept: %v", got)
	}
}

/*
================
TestRematchNeverTakesAFreshOpponent

The review of #6255: A (1000) and B (1090) met; with C (1180) queued
beside them, C fits B but not A. The fresh pair B-C is made, A waits,
and no recent pair is matched again while a fresh one can be made.
================
*/
func TestRematchNeverTakesAFreshOpponent(t *testing.T) {
	b := newBook()
	a, second, third := one(1, "a", 1000, t0), one(2, "b", 1090, t0), one(3, "c", 1180, t0)
	b.Join(a)
	b.Join(second)
	b.Match(t0)
	b.Join(a)
	b.Join(second)
	b.Join(third)
	pairs := b.Match(t0)
	if len(pairs) != 1 || pairs[0].A.Members[0].CharacterID != 2 || pairs[0].B.Members[0].CharacterID != 3 {
		t.Fatalf("pairs = %+v, want the fresh B-C", pairs)
	}
}
