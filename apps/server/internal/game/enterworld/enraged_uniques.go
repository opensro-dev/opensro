/*
===========================================================================

enraged_uniques.go - the boot's Enraged references

Port-only, custom (SRO_SERVER_MISSIONS, owner decision F13). While the
switch is on and the operator file names an Enraged Unique Hunt, the
boot builds the Enraged variants of the announced uniques with that
event's scaling (monster/enraged.go). Off, or with no such event, the
template is the native one.

===========================================================================
*/
package enterworld

import (
	"errors"
	"io/fs"
	"os"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/enragedhunt"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
appendEnragedUniques

A file that is missing or does not parse builds nothing and does not
stop the boot, as the engine's own load does not (the engine then
refuses the event: its scaling has no references behind it). Neither
does a scaling the template cannot build (no reference for the cap).
================
*/
func appendEnragedUniques(template monster.Template, skills SkillDataSource, levelCap uint8) (monster.Template, error) {
	if !servermission.Enabled(os.Getenv(servermission.EnvEnabled)) {
		return template, nil
	}
	data, err := servermission.ReadConfigFile()
	if errors.Is(err, fs.ErrNotExist) {
		return template, nil
	}
	var scaling *monster.EnragedScaling
	if err == nil {
		scaling, err = enragedhunt.BootScaling(data)
	}
	if err != nil {
		log.WithError(err).Error("bootstrap: no Enraged unique references; the server missions file does not load")
		return template, nil
	}
	if scaling == nil {
		return template, nil
	}
	power := MonsterSkillAttackPower(skills)
	out, err := monster.AppendEnragedUniques(template, scaling, levelCap, power)
	if err != nil {
		log.WithError(err).Error("bootstrap: no Enraged unique references")
		return template, nil
	}
	variants := len(out.Refs) - len(template.Refs)
	raised, err := appendEnragedSummons(out, skills, levelCap, power)
	if err != nil {
		// Nothing half-built: without raised summons there is no variant,
		// and the engine refuses the hunt.
		log.WithError(err).Error("bootstrap: no Enraged unique references (summons)")
		return template, nil
	}
	log.Infof("bootstrap: %d Enraged unique references and %d raised summons at level %d (%s, port-only, custom)",
		variants, len(raised.EnragedSummons), levelCap, servermission.EnvEnabled)
	return raised, nil
}

/*
================
appendEnragedSummons

F40.1: the native children the Enraged variants can actually summon,
transitively (their default skills' entries with a count above zero),
raised to the cap (monster/enraged_summons.go).
================
*/
func appendEnragedSummons(template monster.Template, skills SkillDataSource, levelCap uint8, power monster.AttackPowerOf) (monster.Template, error) {
	if skills == nil {
		// No skill table, no summon closure: a boot without skill data
		// summons nothing at all, so there is no child to raise.
		log.Warn("bootstrap: no skill data; the Enraged uniques' summons are not raised")
		return template, nil
	}
	var pending []uint32
	for id, ref := range template.Refs {
		if ref.EnragedOf != 0 {
			pending = append(pending, id)
		}
	}
	seen := map[uint32]bool{}
	var children []uint32
	for i := 0; i < len(pending); i++ {
		for _, child := range summonedChildren(template.Refs[pending[i]], skills) {
			if !seen[child] {
				seen[child] = true
				children = append(children, child)
				pending = append(pending, child)
			}
		}
	}
	return monster.AppendEnragedSummons(template, children, levelCap, power)
}

/*
================
summonedChildren

The children ref's default skills can summon: every entry whose count
may be above zero. A skill the table lacks names nothing.
================
*/
func summonedChildren(ref monster.MonsterRef, skills SkillDataSource) []uint32 {
	// Follow the combat selector. A grade-three reference may carry
	// dormant summon skills from an expansion absent on this shard.
	if monster.UniqueSummonPolicy(ref.BaseCodename()) == monster.NoSummonPolicy {
		return nil
	}
	var out []uint32
	for _, id := range ref.DefaultSkillIDs {
		if id == 0 {
			continue
		}
		skill, ok := skills.SkillByID(id)
		if !ok || !skill.Summon.Present {
			continue
		}
		for _, entry := range skill.Summon.Entries {
			if entry.RefObjID != 0 && entry.Maximum > 0 {
				out = append(out, entry.RefObjID)
			}
		}
	}
	return out
}
