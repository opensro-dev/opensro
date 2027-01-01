/*
===========================================================================

ai_timed_skills.go - the skills a monster uses on a timer only

The reference server keeps a skill the AI table names out of the list its
weighted choice draws from: it waits for its own condition. A boss's
heaviest attack is one of these, so without the rule it is drawn as often
as any other.

A nest reads its timers through its tactics (NestRow.TimerBindings). The
imported bosses, a GM's spawn and the Survival Arena's copies have no such
join, so a boss brings its timers with it (ai_named_skills.go).

===========================================================================
*/

package monster

import "slices"

// The codename of every skill the AI table gives a condition, resolved or not.
var aiConditionedSkills = loadAIConditionedSkills()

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

Whether the skill waits for this monster's timer, so no weighted choice may
draw it.
================
*/
func SkillOnTimer(ref *MonsterRef, skillID uint32) bool {
	return ref.Boss != nil && skillID != 0 && slices.ContainsFunc(ref.Boss.Timers[:],
		func(row ConditionalSkill) bool { return row.SkillID == skillID })
}

/*
================
SkillTimers

The timers this monster fights with: its nest's, else a boss's own. Nil for
a monster with none.
================
*/
func SkillTimers(instance *Instance) *[MaxConditionalTimers]ConditionalSkill {
	if set := instance.Nest.TimerBindings(); set != nil {
		return set
	}
	if boss := instance.Ref.Boss; boss != nil && carriesAny(&instance.Ref, boss.Timers[:]) {
		return &boss.Timers
	}
	return nil
}
