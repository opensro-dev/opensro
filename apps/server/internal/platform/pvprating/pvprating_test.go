/*
===========================================================================

pvprating_test.go - the duel ledger's Elo, board order and persistence

===========================================================================
*/
package pvprating

import (
	"testing"
	"time"
)

// testAt is a fixed settlement time.
var testAt = time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)

/*
================
openTest
================
*/
func openTest(t *testing.T, dir string) *Service {
	t.Helper()
	s, err := Open(dir, func() time.Time { return testAt })
	if err != nil {
		t.Fatal(err)
	}
	return s
}

/*
================
TestEvenMatchMovesProvisionalHalfK

Two new characters: the winner gains ProvisionalK/2, the loser loses it.
================
*/
func TestEvenMatchMovesProvisionalHalfK(t *testing.T) {
	s := openTest(t, t.TempDir())
	defer s.Close()
	deltas := s.Settle(Result{Mode: Mode1v1, Winners: []int64{1}, Losers: []int64{2}, At: testAt})
	if len(deltas) != 2 {
		t.Fatalf("deltas = %v", deltas)
	}
	if deltas[0].After != StartRating+ProvisionalK/2 || deltas[1].After != StartRating-ProvisionalK/2 {
		t.Fatalf("deltas = %+v", deltas)
	}
	winner := s.Get(1, Mode1v1)
	if winner.Wins != 1 || winner.Matches != 1 || winner.Losses != 0 {
		t.Fatalf("winner = %+v", winner)
	}
	if s.Get(1, Mode2v2).Matches != 0 {
		t.Fatal("a 1v1 result moved the 2v2 rating")
	}
}

/*
================
TestSettledKAfterProvisional
================
*/
func TestSettledKAfterProvisional(t *testing.T) {
	if KFactor(ProvisionalMatches-1) != ProvisionalK || KFactor(ProvisionalMatches) != SettledK {
		t.Fatal("K does not change at ProvisionalMatches")
	}
}

/*
================
TestUpsetMovesMoreThanExpectedWin

A favourite's win moves less than an underdog's.
================
*/
func TestUpsetMovesMoreThanExpectedWin(t *testing.T) {
	s := openTest(t, t.TempDir())
	defer s.Close()
	for range 5 {
		s.Settle(Result{Mode: Mode1v1, Winners: []int64{1}, Losers: []int64{2}, At: testAt})
	}
	favourite := s.Settle(Result{Mode: Mode1v1, Winners: []int64{1}, Losers: []int64{3}, At: testAt})
	underdog := s.Settle(Result{Mode: Mode1v1, Winners: []int64{2}, Losers: []int64{1}, At: testAt})
	gain := func(d Delta) int { return d.After - d.Before }
	if gain(favourite[0]) >= gain(underdog[0]) {
		t.Fatalf("favourite gained %d, underdog %d", gain(favourite[0]), gain(underdog[0]))
	}
}

/*
================
TestTeamMatchMovesEveryMember
================
*/
func TestTeamMatchMovesEveryMember(t *testing.T) {
	s := openTest(t, t.TempDir())
	defer s.Close()
	deltas := s.Settle(Result{Mode: Mode2v2, Winners: []int64{1, 2}, Losers: []int64{3, 4}, At: testAt})
	if len(deltas) != 4 {
		t.Fatalf("deltas = %v", deltas)
	}
	for i, d := range deltas {
		up := d.After > d.Before
		if up != (i < 2) {
			t.Fatalf("member %d moved the wrong way: %+v", d.CharacterID, d)
		}
	}
}

/*
================
TestEmptySideSettlesNothing

A void match (one side empty, or no mode) moves nobody.
================
*/
func TestEmptySideSettlesNothing(t *testing.T) {
	s := openTest(t, t.TempDir())
	defer s.Close()
	if d := s.Settle(Result{Mode: Mode1v1, Winners: []int64{1}, At: testAt}); d != nil {
		t.Fatalf("deltas = %v", d)
	}
	if d := s.Settle(Result{Mode: 9, Winners: []int64{1}, Losers: []int64{2}, At: testAt}); d != nil {
		t.Fatalf("deltas = %v", d)
	}
	if s.Get(1, Mode1v1).Matches != 0 {
		t.Fatal("a void match was rated")
	}
}

/*
================
TestBoardOrderAndPages
================
*/
func TestBoardOrderAndPages(t *testing.T) {
	s := openTest(t, t.TempDir())
	defer s.Close()
	s.Settle(Result{Mode: Mode1v1, Winners: []int64{1}, Losers: []int64{2}, At: testAt})
	s.Settle(Result{Mode: Mode1v1, Winners: []int64{1}, Losers: []int64{3}, At: testAt})
	board := s.Board(Mode1v1)
	if len(board) != 3 || board[0].CharacterID != 1 {
		t.Fatalf("board = %+v", board)
	}
	if RankOf(board, 1) != 1 || RankOf(board, 99) != 0 {
		t.Fatal("RankOf")
	}
	page, total := Page(board, 1, 2)
	if total != 3 || len(page) != 1 {
		t.Fatalf("page = %+v total %d", page, total)
	}
	if page, _ := Page(board, 5, 2); page != nil {
		t.Fatal("a page past the end is not empty")
	}
}

/*
================
TestRatingsSurviveReopen
================
*/
func TestRatingsSurviveReopen(t *testing.T) {
	dir := t.TempDir()
	s := openTest(t, dir)
	s.Settle(Result{Mode: Mode1v1, Winners: []int64{7}, Losers: []int64{8}, At: testAt})
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	again := openTest(t, dir)
	defer again.Close()
	if r := again.Get(7, Mode1v1); r.Wins != 1 || r.Rating != StartRating+ProvisionalK/2 {
		t.Fatalf("after reopen = %+v", r)
	}
}

/*
================
TestVisibleKeepsOrderAndDropsHidden
================
*/
func TestVisibleKeepsOrderAndDropsHidden(t *testing.T) {
	board := []Rating{{CharacterID: 3, Rating: 1100}, {CharacterID: 1, Rating: 1050}, {CharacterID: 2, Rating: 990}}
	got := Visible(board, func(id int64) bool { return id != 1 })
	if len(got) != 2 || got[0].CharacterID != 3 || got[1].CharacterID != 2 {
		t.Fatalf("visible = %+v, want ids 3 then 2", got)
	}
	if RankOf(got, 2) != 2 {
		t.Fatalf("rank of 2 = %d, want 2 once 1 is hidden", RankOf(got, 2))
	}
}

/*
================
TestRatingStaysInBounds

A rating at the floor loses no more, and one at the ceiling gains no
more: the duel's wire carries it in 16 bits.
================
*/
func TestRatingStaysInBounds(t *testing.T) {
	s := openTest(t, t.TempDir())
	defer s.Close()
	s.mu.Lock()
	s.ratings[ratingKey{1, Mode1v1}] = Rating{CharacterID: 1, Mode: Mode1v1, Rating: RatingCeiling, Matches: ProvisionalMatches}
	s.ratings[ratingKey{2, Mode1v1}] = Rating{CharacterID: 2, Mode: Mode1v1, Rating: RatingFloor, Matches: ProvisionalMatches}
	s.mu.Unlock()
	deltas := s.Settle(Result{Mode: Mode1v1, Winners: []int64{1}, Losers: []int64{2}, At: testAt})
	if deltas[0].After != RatingCeiling || deltas[1].After != RatingFloor {
		t.Fatalf("deltas = %+v, want the bounds held", deltas)
	}
}
