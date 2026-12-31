/*
===========================================================================

wiring_character_history.go - the character game log's wiring (#5750)

The character lifecycle facts (history.go's character builders) reach
the operator journal from four lanes, all installed here: committed
creations and deletions from the authority store's event sink, level
changes through the enterworld hook the mentor lane also reads,
settled player deaths from the action runtime's hook, and what each
grant of EXP and skill points brought. Kept beside
wiring.go rather than in it: that file sits at the source-size limit.

===========================================================================
*/
package main

import (
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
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
	gameplay.recordGrowth = func(character *enterworld.Character, gain progression.GrowthGain, balance int64) {
		if !character.RuntimeOnly {
			journal.RecordGrowth(time.Now(), characterGrowth(character, gain, balance))
		}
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

/*
================
characterGrowth

One committed grant as the journal's hourly row takes it: a loss of EXP, as at
a death, is summed apart from the gains.
================
*/
func characterGrowth(character *enterworld.Character, gain progression.GrowthGain, balance int64) history.Growth {
	level := int64(1)
	if character.Level != nil {
		level = *character.Level
	}
	return history.Growth{CharacterID: character.ID, Character: character.Name, Level: level, MostLevels: gain.Levels,
		Exp: max(gain.Exp, 0), ExpLost: max(-gain.Exp, 0), SkillExp: gain.SkillExp, SkillPoints: gain.SkillPoints, Balance: balance}
}
