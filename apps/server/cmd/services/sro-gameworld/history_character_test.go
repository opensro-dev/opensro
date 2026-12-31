/*
===========================================================================

history_character_test.go - the character game log's history events

The character family's events (#5750): a record created and deleted
(the authority store's lifecycle facts), a level change, and a settled
death, each as one operator history event.

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/platform/history"
)

/*
================
TestCharacterLifecycleEventCarriesTheStoreFact
================
*/
func TestCharacterLifecycleEventCarriesTheStoreFact(t *testing.T) {
	created := characterLifecycleEvent(store.CharacterEvent{Kind: store.CharacterEventCreated, Division: "global-official",
		Account: "account-7", Name: "Tester", Level: 1})
	if created.Kind != "character_created" || created.Category != "expected" || created.Code != "created" ||
		created.Shard != "global-official" || created.Account != "account-7" || created.Character != "Tester" ||
		created.Fields["level"] != "1" {
		t.Fatalf("created event %+v", created)
	}
	deleted := characterLifecycleEvent(store.CharacterEvent{Kind: store.CharacterEventDeleted, Division: "global-official",
		Account: "account-7", Name: "Tester", Level: 44})
	if deleted.Kind != "character_deleted" || deleted.Code != "deleted" || deleted.Fields["level"] != "44" {
		t.Fatalf("deleted event %+v", deleted)
	}
}

/*
================
TestCharacterLevelEventNamesTheNewLevel
================
*/
func TestCharacterLevelEventNamesTheNewLevel(t *testing.T) {
	level := int64(40)
	character := &enterworld.Character{Name: "Tester", Level: &level}
	character.AccountID = "account-7"
	e := characterLevelEvent("global-official", character)
	if e.Kind != "character_level" || e.Code != "level" || e.Shard != "global-official" ||
		e.Character != "Tester" || e.Account != "account-7" || e.Fields["level"] != "40" {
		t.Fatalf("level event %+v", e)
	}
	if len(e.Fields) != 1 {
		t.Fatalf("absent balances should stay absent: %+v", e.Fields)
	}
	sp, gold := int64(0), int64(5000000000)
	character.SkillPoints, character.Gold = &sp, &gold
	e = characterLevelEvent("global-official", character)
	sp, gold = 1, 2
	if e.Fields["skillPoints"] != "0" || e.Fields["gold"] != "5000000000" {
		t.Fatalf("level balances %+v", e.Fields)
	}
}

/*
================
TestCharacterLevelHistoryReentersReadDoor

The level hook runs after the update unlocks. Preserve the existing hook
and reacquire the division read lock for the journal snapshot.
================
*/
func TestCharacterLevelHistoryReentersReadDoor(t *testing.T) {
	const division = "global-official"
	character := &enterworld.Character{Name: "Tester"}
	previous, reads := false, 0
	deps := &enterworld.Deps{
		OnCharacterLevelChanged: func(c *enterworld.Character) { previous = c == character },
		ReadCharacter: func(id string, read func()) {
			if id != division || !previous {
				t.Fatalf("read division %q, prior hook called = %v", id, previous)
			}
			reads++
			read()
		},
	}
	game := &gameplayPlane{divisionID: division, deps: deps, items: &action.Runtime{}}
	wireCharacterHistory(game, &store.Store{}, nil, "test-shard")
	deps.OnCharacterLevelChanged(character)
	if reads != 1 {
		t.Fatalf("level snapshot took %d read locks, want one", reads)
	}
}

/*
================
TestCharacterGrowthSplitsGainsFromLosses
================
*/
func TestCharacterGrowthSplitsGainsFromLosses(t *testing.T) {
	level := int64(44)
	character := &enterworld.Character{ID: 7, Name: "Hero", Level: &level}
	got := characterGrowth(character, progression.GrowthGain{Levels: 3, Exp: 900, SkillExp: 800, SkillPoints: 2}, 12)
	if want := (history.Growth{CharacterID: 7, Character: "Hero", Level: 44, MostLevels: 3, Exp: 900, SkillExp: 800, SkillPoints: 2, Balance: 12}); got != want {
		t.Fatalf("a gain became %+v, want %+v", got, want)
	}
	if got = characterGrowth(character, progression.GrowthGain{Exp: -50}, 12); got.Exp != 0 || got.ExpLost != 50 {
		t.Fatalf("a loss became %+v, want 50 lost", got)
	}
}

/*
================
TestCharacterDeathEventNamesVictimKindAndKiller
================
*/
func TestCharacterDeathEventNamesVictimKindAndKiller(t *testing.T) {
	level := int64(23)
	victim := &enterworld.Character{Name: "Victim", Level: &level}
	victim.AccountID = "account-9"
	e := characterDeathEvent("global-official", victim, 2, "Killer")
	if e.Kind != "character_death" || e.Code != "death" || e.Shard != "global-official" ||
		e.Character != "Victim" || e.Account != "account-9" ||
		e.Fields["deathKind"] != "2" || e.Fields["killer"] != "Killer" || e.Fields["level"] != "23" {
		t.Fatalf("death event %+v", e)
	}
	// No killer dealt the blow: the field stays out rather than blank.
	unwitnessed := characterDeathEvent("global-official", victim, 0, "")
	if _, named := unwitnessed.Fields["killer"]; named {
		t.Fatalf("killerless death event %+v", unwitnessed)
	}
}
