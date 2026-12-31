/*
===========================================================================

alchemy_audit_test.go - attempts commit with their door, or not at all

===========================================================================
*/
package store

import (
	"errors"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
)

/*
================
wantAttempts
================
*/
func wantAttempts(t *testing.T, s *Store, want int) {
	t.Helper()
	var n int
	if err := s.syncDBLocked().QueryRow("SELECT count(*) FROM alchemy_attempts").Scan(&n); err != nil || n != want {
		t.Fatalf("attempts %d, want %d: %v", n, want, err)
	}
}

/*
================
attempt

One door that notes one attempt and changes the character.
================
*/
func attempt(s *Store, c *domain.Character, keep bool) {
	s.UpdateCharacter(c, "alchemy", func() bool {
		s.NoteAlchemyInDoor(c, domain.AlchemyAttempt{
			Kind: domain.AlchemyReinforce, Item: "sword", RecordID: domain.ItemRecordBase, Material: "elixir+powder",
			PlusFrom: 6, PlusTo: 7, Chance: 24, EventBonus: 5, Result: domain.AlchemySuccess,
		})
		return keep
	})
}

/*
================
TestAlchemyAttemptCommitsWithItsDoor
================
*/
func TestAlchemyAttemptCommitsWithItsDoor(t *testing.T) {
	t.Parallel()
	s := openTestSync(t, t.TempDir(), newTestClock())
	c := newItemCharacter(t, s, "Smith")
	attempt(s, c, false)
	wantAttempts(t, s, 0)

	s.FailCommits(errors.New("disk failure"))
	attempt(s, c, true)
	wantAttempts(t, s, 0)
	s.FailCommits(nil)
	for gold := range int64(2) {
		s.UpdateCharacter(c, "sale", setGold(c, gold+1))
	}
	wantAttempts(t, s, 1)

	var got domain.AlchemyAttempt
	var charID int64
	var record string
	if err := s.syncDBLocked().QueryRow(`SELECT char_id, kind, item, record_id, material, plus_from, plus_to, chance, event_bonus, result
FROM alchemy_attempts`).Scan(&charID, &got.Kind, &got.Item, &record, &got.Material, &got.PlusFrom, &got.PlusTo,
		&got.Chance, &got.EventBonus, &got.Result); err != nil {
		t.Fatal(err)
	}
	want := domain.AlchemyAttempt{Kind: "reinforce", Item: "sword", Material: "elixir+powder", PlusFrom: 6, PlusTo: 7, Chance: 24, EventBonus: 5, Result: "success"}
	if got != want || charID != c.ID || record != "72057594037927936" {
		t.Fatalf("row %+v of %d, record %s", got, charID, record)
	}
}

/*
================
TestAlchemyAttemptsExpire

A row past the retention goes with the next attempt; one inside it stays,
across a restart.
================
*/
func TestAlchemyAttemptsExpire(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTestCommit(t, dir, clock, true)
	c := newItemCharacter(t, s, "Smith")
	attempt(s, c, true)
	clock.Advance(alchemyRetentionMs * time.Millisecond)
	attempt(s, c, true)
	wantAttempts(t, s, 2)
	s.Close()

	s = openTest(t, dir, clock)
	other := newItemCharacter(t, s, "Later")
	clock.Advance(time.Second)
	attempt(s, other, true)
	wantAttempts(t, s, 2)
}
