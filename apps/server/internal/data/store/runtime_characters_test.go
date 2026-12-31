/*
===========================================================================

runtime_characters_test.go - actors share combat doors, not durable rosters

===========================================================================
*/
package store

import (
	"opensro.online/server/internal/domain"
	"testing"
)

/*
================
TestRuntimeActorsAreTransientAndUseTheSharedDoor
================
*/
func TestRuntimeActorsAreTransientAndUseTheSharedDoor(t *testing.T) {
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	actor := &domain.Character{RuntimeOnly: true, ID: 90_000, Name: "[AI]Trader"}
	player := &domain.Character{Name: "realplayer"}
	if err := s.CreateCharacter(testDivision, "test-account", player); err != nil {
		t.Fatal(err)
	}
	source := storeCharacterSource{s: s}
	if err := source.RegisterRuntimeCharacters(testDivision, []*domain.Character{actor}); err != nil {
		t.Fatal(err)
	}
	s.meta.NextCharID[testDivision] = actor.ID
	next := &domain.Character{Name: "nextplayer"}
	if err := s.CreateCharacter(testDivision, "test-account", next); err != nil || next.ID != actor.ID+1 {
		t.Fatalf("character creation collided with transient actor: id=%d err=%v", next.ID, err)
	}
	if source.CharacterByID(testDivision, actor.ID) != actor {
		t.Fatal("actor is not targetable")
	}
	if !s.UpdateCharacters([]*domain.Character{player, actor}, "mixed actor hit", func() bool {
		actor.CurrentHP = int64Ptr(12)
		player.Gold = int64Ptr(123)
		return true
	}) {
		t.Fatal("mixed door refused")
	}
	if err := source.RegisterRuntimeCharacters(testDivision, []*domain.Character{actor}); err == nil {
		t.Fatal("duplicate registry accepted")
	}
	s.Close()
	reopened := openTest(t, dir, newTestClock())
	if got := reopened.Characters().CharactersForDivision(testDivision); len(got) != 2 || *got[0].Gold != 123 {
		t.Fatalf("transient actor persisted or real update lost: %+v", got)
	}
}

func TestFlagWarActorsShareAndReleaseCaravanRegistry(t *testing.T) {
	s := openTest(t, t.TempDir(), newTestClock())
	defer s.Close()
	source := storeCharacterSource{s: s}
	trader := &domain.Character{RuntimeOnly: true, ID: 90000, Name: "Trader"}
	if err := source.RegisterRuntimeCharacters(testDivision, []*domain.Character{trader}); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		bot := &domain.Character{RuntimeOnly: true, ID: 91001, Name: "CTF_Blue01"}
		roster := []*domain.Character{bot}
		if err := source.RegisterFlagWarActors(testDivision, roster); err != nil {
			t.Fatal(err)
		}
		if source.CharacterByID(testDivision, bot.ID) != bot {
			t.Fatal("bot unavailable")
		}
		if err := source.RegisterFlagWarActors(testDivision, roster); err == nil {
			t.Fatal("duplicate roster admitted")
		}
		source.UnregisterFlagWarActors(testDivision, roster)
		if source.CharacterByID(testDivision, bot.ID) != nil || source.CharacterByID(testDivision, trader.ID) != trader {
			t.Fatal("wrong roster retired")
		}
	}
}
