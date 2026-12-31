// Ranked round clocks overlay the persistent world clocks only while seated.
package domain

type RoundSkills struct {
	Skills map[uint32]int64
	Shared map[uint8]int64
}

func (c *Character) RoundSkills() *RoundSkills {
	if c.EventMembership == nil {
		return nil
	}
	return c.EventMembership.Round
}

func (c *Character) ReuseDeadline(group uint32, shared uint8) int64 {
	skills, groups := c.OffensiveSkillCooldowns, c.SharedSkillCooldowns
	if round := c.RoundSkills(); round != nil {
		skills, groups = round.Skills, round.Shared
	}
	if shared != 0 {
		return groups[shared]
	}
	return skills[group]
}

func cloneMembership(source *EventMembership) *EventMembership {
	clone := clonePointer(source)
	if clone == nil || source.Round == nil {
		return clone
	}
	clone.Round = &RoundSkills{Skills: cloneMapValue(source.Round.Skills), Shared: cloneMapValue(source.Round.Shared)}
	return clone
}
