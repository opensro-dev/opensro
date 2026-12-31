/*
===========================================================================

ai_health_skills.go - the skills a monster uses once at a share of health

The AI table's kind-0 rows: the skill fires the first time the monster
chooses with its health at or below the named share, and never again. A
nest carries them through its tactics (NestRow.ConditionalSkills). Three
Forgotten World bosses have no such join, so for them the skill itself
leads to its row, as a timed skill does (ai_timed_skills.go): the Togui
Captain, the Togui Elder and the Flame Cow King each call helpers once.

These bosses fight with the reference server's plain skill handler, so
their summon waits for its share of health alone. The damage gate belongs
to the uniques that summon in waves (UniqueSummonPolicy).

===========================================================================
*/

package monster

import "strings"

// forgottenSkillPrefix names the Forgotten World species' skills.
const forgottenSkillPrefix = "MSKILL_GOD_"

// The health rows a carried Forgotten World boss skill belongs to.
var bossHealthBySkill = loadBossHealthSkills()

/*
================
loadBossHealthSkills

One row set per tactics that names a resolved Forgotten World skill, under
each such skill.
================
*/
func loadBossHealthSkills() map[uint32]*[8]ConditionalSkill {
	sets := map[uint32]*[8]ConditionalSkill{}
	for tacticsID := range aiSkillBindings {
		set := nestConditionalSkills(tacticsID)
		for _, binding := range set {
			if binding.SkillID != 0 && strings.HasPrefix(binding.Codename, forgottenSkillPrefix) {
				sets[binding.SkillID] = &set
			}
		}
	}
	return sets
}

/*
================
carriedHealthSkills
================
*/
func carriedHealthSkills(ref *MonsterRef) *[8]ConditionalSkill {
	for _, skill := range ref.DefaultSkillIDs {
		if set := bossHealthBySkill[skill]; set != nil {
			return set
		}
	}
	return nil
}

/*
================
HealthSkills

The health rows this monster fights with: its nest's, else those of the
boss skill it carries. Nil for a monster with none. A slot's index is its
bit in Instance.ConditionalUsed.
================
*/
func HealthSkills(instance *Instance) *[8]ConditionalSkill {
	// Rows fill from the first slot; an unresolved one names only its tactics.
	if first := &instance.Nest.ConditionalSkills[0]; first.TacticsID != 0 || first.SkillID != 0 {
		return &instance.Nest.ConditionalSkills
	}
	return carriedHealthSkills(&instance.Ref)
}

/*
================
CallsHelpers

Whether this monster is one of the bosses that call helpers at a share of
their health. The spawn references need the helpers' rows for it.
================
*/
func CallsHelpers(ref MonsterRef) bool {
	return carriedHealthSkills(&ref) != nil
}

/*
================
SummonAdmitted

Whether the monster may begin this summon now: a unique whose wave is due,
or a boss whose health row has already chosen this very skill.
================
*/
func SummonAdmitted(instance *Instance, skill string) bool {
	if SummonDue(*instance) {
		return true
	}
	set := carriedHealthSkills(&instance.Ref)
	if set == nil || instance.CurrentHP == 0 || instance.SummonActionUntilMs != 0 {
		return false
	}
	for slot, binding := range set {
		if binding.SkillID != 0 && binding.Codename == skill {
			return instance.ConditionalUsed&(1<<slot) != 0
		}
	}
	return false
}
