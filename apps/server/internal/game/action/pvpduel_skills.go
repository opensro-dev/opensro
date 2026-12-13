// Reset after a scored round or replay, before any warmup buff can be cast.
// Preserve the world deadlines so disconnects, forfeits and restarts give no free reset.
package action

import "opensro.online/server/internal/domain"

func (rt *Runtime) resetRoundSkills(match *pvpDuelMatch) {
	for _, fighter := range match.fighters {
		if fighter.gone {
			continue
		}
		c := rt.findCharacterByID(match.division, fighter.id)
		if c == nil {
			continue
		}
		rt.ClearCombatIntent(match.division, c.Name)
		rt.clearSkillFinalizes(match.division, c.Name)
		rt.deps.UpdateDeferred(c, "pvp-duel-round-skills", func() bool {
			if c.EventMembership == nil || c.DeletePending {
				return false
			}
			c.EventMembership.Round = &domain.RoundSkills{Skills: map[uint32]int64{}, Shared: map[uint8]int64{}}
			c.SkillActionRecoveryUntilMs = 0
			return true
		})
	}
}
