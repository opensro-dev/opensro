/*
===========================================================================

legacy_build.go - port-only parity migration for the early beta allowance

===========================================================================
*/
package progression

import (
	"fmt"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"slices"
)

// LegacyBuild prepares detached rows before sessions exist. A failed
// projection must never take a point or clear an unknown skill.
/*
================
LegacyBuild
================
*/
func LegacyBuild(c *domain.Character, data enterworld.SkillDataSource, levels enterworld.LevelDataSource) (*domain.Character, error) {
	if !enterworld.EarlyBetaCharacter(c) {
		return nil, nil
	}
	var spent int64
	for _, m := range c.Masteries {
		if m.Level < 0 || m.Level > enterworld.EarlyBetaMasteryCap {
			return nil, fmt.Errorf("invalid mastery level")
		}
		spent += m.Level
	}
	if spent <= NativeMasteryLimit(c) {
		return nil, nil
	}
	catalog, ok := data.(withdrawalCatalog)
	if !ok {
		return nil, fmt.Errorf("missing skill ladder")
	}
	plan, ok := planSkillRecall(c, catalog, levels)
	if !ok {
		return nil, fmt.Errorf("incomplete skill or mastery costs")
	}
	// This copy will be persisted wholesale. Preserve unrelated nullable
	// fields exactly, including the absence of an event guide mask.
	next := domain.CloneCharacter(c)
	if !applyRecall(next, plan) {
		return nil, fmt.Errorf("skill point overflow")
	}
	// A forgotten buff can have been cast at a lower rank. Keep paid
	// service timers and unrelated buffs intact.
	next.TimedSkillJobs = slices.DeleteFunc(slices.Clone(c.TimedSkillJobs), func(j domain.TimedSkillJob) bool {
		row, found := data.SkillByID(j.SkillID)
		return found && slices.Contains(plan.RemovedGroups, row.Group)
	})
	return next, nil
}
