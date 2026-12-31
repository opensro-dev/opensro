/*
===========================================================================

ai_timed_skills.go - the skills a monster uses on a timer only

The reference server keeps a skill the AI table names out of the list its
weighted choice draws from: it waits for its own condition. A boss's
heaviest attack is one of these, so without the rule it is drawn as often
as any other.

A nest reads its timers through its tactics (NestRow.TimerBindings). The
imported bosses, a GM's spawn and the Survival Arena's copies have no such
join, so for them the skill itself leads to its timers: each is carried by
one species, whose tactics is the one that names it.

===========================================================================
*/

package monster

// The timer set a resolved timed skill belongs to.
var aiTimersBySkill = loadAITimersBySkill()

// The codename of every skill the AI table gives a condition, resolved or not.
var aiConditionedSkills = loadAIConditionedSkills()

/*
================
loadAITimersBySkill
================
*/
func loadAITimersBySkill() map[uint32]*[MaxConditionalTimers]ConditionalSkill {
	sets := map[uint32]*[MaxConditionalTimers]ConditionalSkill{}
	for _, set := range aiSkillTimerSets {
		for _, binding := range set {
			if binding.SkillID != 0 {
				sets[binding.SkillID] = set
			}
		}
	}
	return sets
}

/*
================
loadAIConditionedSkills
================
*/
func loadAIConditionedSkills() map[string]bool {
	skills := map[string]bool{}
	for _, bindings := range aiSkillBindings {
		for _, binding := range bindings {
			skills[binding.Codename] = true
		}
	}
	return skills
}

/*
================
SkillConditioned

Whether the AI table gives the skill a condition of its own, so it is not in
the list the weighted choice draws from. A row whose skill has no ID here
still counts: the skill waits for a condition this build cannot tell.
================
*/
func SkillConditioned(codename string) bool {
	return aiConditionedSkills[codename]
}

/*
================
SkillOnTimer

Whether the skill waits for its timer, so no weighted choice may draw it.
================
*/
func SkillOnTimer(skillID uint32) bool {
	return aiTimersBySkill[skillID] != nil
}

/*
================
SkillTimers

The timers this monster fights with: its nest's, else those of the timed
skill it carries. Nil for a monster with none.
================
*/
func SkillTimers(instance *Instance) *[MaxConditionalTimers]ConditionalSkill {
	if set := instance.Nest.TimerBindings(); set != nil {
		return set
	}
	for _, skill := range instance.Ref.DefaultSkillIDs {
		if set := aiTimersBySkill[skill]; set != nil {
			return set
		}
	}
	return nil
}
