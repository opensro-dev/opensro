/*
===========================================================================

quest_rates.go - Quest grants can retain their own bands while hunting changes.

===========================================================================
*/
package progression

import (
	"os"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

const EnvBetaQuestBands = "SRO_BETA_QUEST_BANDS"

/*
================
QuestRatesFromEnv

QuestRatesFromEnv snapshots the optional override once at startup.
================
*/
func (g GrowthRates) QuestRatesFromEnv() (GrowthRates, error) {
	bands, err := ParseGrowthBands(os.Getenv(EnvBetaQuestBands))
	if err == nil && g.Enabled && bands.Count > 0 {
		g.Bands = bands
	}
	return g, err
}

// QuestExperienceUpdater takes a snapshot so ordinary quests keep their budget.
func (rt *Runtime) QuestExperienceUpdater(rates GrowthRates) func(*enterworld.Character, int64, int64, uint32) ([]wire.Frame, bool) {
	return func(c *enterworld.Character, exp, skill int64, source uint32) ([]wire.Frame, bool) {
		if c == nil || c.DeletePending {
			return nil, false
		}
		exp = rates.paceGain(rt.deps.LevelData(), characterLevel(c), coercePoints(c.Experience), exp)
		_, skill = rates.scale(rt.deps.LevelData(), characterLevel(c), 0, skill)
		return rt.applyPricedExperience(c, exp, skill, source)
	}
}
