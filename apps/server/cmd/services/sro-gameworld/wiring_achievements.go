/*
===========================================================================

wiring_achievements.go - the achievement tracker's two observers
(#6176)

The tracker hears gold from the authority store's committed ledger
rows and levels from the enterworld level hook; both only queue, and
the action runtime's tick drains the queue (achievement_queue.go).
The kill, item-use and match-win sources sit inside the action
runtime and need no wiring. Installed after wireCharacterHistory,
which chains the same level hook.

===========================================================================
*/
package main

import (
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/enterworld"
)

/*
================
wireAchievements
================
*/
func wireAchievements(gameplay *gameplayPlane, authority *store.Store, division string) {
	items := gameplay.items
	authority.SetGoldChangeSink(func(changes []store.GoldChange) {
		for _, change := range changes {
			items.NoteGoldChange(change.Division, change.CharacterID, change.Reason, change.Gold)
		}
	})
	levelChanged := gameplay.deps.OnCharacterLevelChanged
	gameplay.deps.OnCharacterLevelChanged = func(character *enterworld.Character) {
		if levelChanged != nil {
			levelChanged(character)
		}
		items.NoteLevelAchievements(division, character)
	}
}
