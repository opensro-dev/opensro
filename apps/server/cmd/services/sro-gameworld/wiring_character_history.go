/*
===========================================================================

wiring_character_history.go - the character game log's wiring (#5750)

The character lifecycle facts (history.go's character builders) reach
the operator journal from three lanes, all installed here: committed
creations and deletions from the authority store's event sink, level
changes through the enterworld hook the mentor lane also reads, and
settled player deaths from the action runtime's hook. Kept beside
wiring.go rather than in it: that file sits at the source-size limit.

===========================================================================
*/
package main

import (
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/platform/history"
)

/*
================
wireCharacterHistory
================
*/
func wireCharacterHistory(gameplay *gameplayPlane, authority *store.Store, journal *history.Journal, shard string) {
	authority.SetCharacterEventSink(func(fact store.CharacterEvent) { journal.Record(characterLifecycleEvent(fact)) })
	gameplay.items.RecordCharacterDeath = func(division string, victim *enterworld.Character, deathKind uint8, killerName string) {
		journal.Record(characterDeathEvent(division, victim, deathKind, killerName))
	}
	levelChanged := gameplay.deps.OnCharacterLevelChanged
	gameplay.deps.OnCharacterLevelChanged = func(character *enterworld.Character) {
		if levelChanged != nil {
			levelChanged(character)
		}
		// The hook runs after the update's door released the authority
		// lock; the level, gold and skill points are read inside a read
		// door like every other character field.
		var event history.Event
		gameplay.deps.Read(gameplay.divisionID, func() { event = characterLevelEvent(shard, character) })
		journal.Record(event)
	}
}
