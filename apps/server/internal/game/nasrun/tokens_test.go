/*
===========================================================================

tokens_test.go - tests for tokens.go

The table pays the owner's easy and hard families with their _L2/_L3
rows and nothing else; the day restarts at the reset hour for every level.

===========================================================================
*/
package nasrun

import (
	"testing"
	"time"
)

/*
================
TestUniqueTokensPaysTheTable
================
*/
func TestUniqueTokensPaysTheTable(t *testing.T) {
	t.Parallel()

	cases := map[string]int64{
		"MOB_CH_TIGERWOMAN":    TokensEasy,
		"MOB_CH_TIGERWOMAN_L3": TokensEasy,
		"MOB_AM_IVY":           TokensEasy,
		"MOB_TK_BONELORD_L2":   TokensHard,
		"MOB_RM_TAHOMET":       TokensHard,
		"MOB_TQ_WHITESNAKE":    TokensHard,
		"MOB_CH_TIGERWOMAN_X":  0,
		"MOB_CH_TIGERWOMAN_L4": 0,
		"MOB_CH_BANDIT":        0,
		"":                     0,
	}
	for codename, want := range cases {
		if got := UniqueTokens(codename); got != want {
			t.Errorf("UniqueTokens(%q) = %d, want %d", codename, got, want)
		}
	}
}

/*
================
TestTokenDayStartsAtTheResetHour
================
*/
func TestTokenDayStartsAtTheResetHour(t *testing.T) {
	t.Parallel()

	before := time.Date(2026, 11, 16, 3, 59, 59, 0, time.UTC)
	after := time.Date(2026, 11, 16, 4, 0, 0, 0, time.UTC)
	if TokenDay(after) != TokenDay(before)+1 {
		t.Fatalf("day %d at 03:59:59, %d at 04:00", TokenDay(before), TokenDay(after))
	}
}

/*
================
TestTokenDayWindowCoversTheTokenDay

The cap counts the honor ledger over this window (#5860): a whole day,
opening at the reset hour, tiling with its neighbours.
================
*/
func TestTokenDayWindowCoversTheTokenDay(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 11, 16, 12, 0, 0, 0, time.UTC)
	from, to := TokenDayWindow(TokenDay(now))
	open := time.Date(2026, 11, 16, 4, 0, 0, 0, time.UTC).UnixMilli()
	if from != open || to != open+24*60*60*1000 {
		t.Fatalf("window %d..%d, want %d..%d", from, to, open, open+24*60*60*1000)
	}
	nextFrom, _ := TokenDayWindow(TokenDay(now) + 1)
	if nextFrom != to {
		t.Fatalf("the next day opens at %d, this one closes at %d", nextFrom, to)
	}
}

/*
================
TestUniqueHonorIsTheOwnersAmounts

Owner 2026-12-16: an early unique pays 10 Activity Honor to each
eligible contributor, a high-level unique 20.
================
*/
func TestUniqueHonorIsTheOwnersAmounts(t *testing.T) {
	if got := UniqueTokens("MOB_CH_TIGERWOMAN"); got != 10 {
		t.Fatalf("an early unique pays %d, want 10", got)
	}
	if got := UniqueTokens("MOB_RM_TAHOMET_L2"); got != 20 {
		t.Fatalf("a high-level unique pays %d, want 20", got)
	}
}
