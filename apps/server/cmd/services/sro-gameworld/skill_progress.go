/*
===========================================================================

skill_progress.go - private /sp breakdown on beta growth shards

===========================================================================
*/
package main

import (
	"fmt"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
)

const sampleSkillExp int64 = 100

/*
================
skillProgress

Snapshot only the caller's counters under the read lock. Use the same
growth calculation as a hunt, without changing the character or applying
party, monster, mastery or premium modifiers to the comparison sample.
================
*/
func (game *gameplayPlane) skillProgress(growth progression.GrowthRates) func(string, *enterworld.Character) []string {
	return func(division string, c *enterworld.Character) []string {
		if c == nil || division != game.divisionID {
			return nil
		}
		var level, highest, available, progress int64
		game.deps.Read(division, func() {
			level = max(1, skillCounter(c.Level))
			highest = action.HighestMastery(c)
			available = skillCounter(c.SkillPoints)
			progress = skillCounter(c.SkillExp)
		})
		_, paid := growth.HuntRewards(game.deps.LevelData(), level, 0, sampleSkillExp)
		return []string{
			fmt.Sprintf("Lv %d | %d SP available | Next SP: %d/%d Skill EXP", level, available, progress, progression.SkillExpPerSP),
			fmt.Sprintf("Mastery gap: %d | %d base hunt Skill EXP = %.2f SP before bonuses", level-highest, sampleSkillExp, float64(paid)/float64(progression.SkillExpPerSP)),
		}
	}
}

/*
================
skillCounter
================
*/
func skillCounter(value *int64) int64 {
	if value == nil {
		return 0
	}
	return max(0, *value)
}
