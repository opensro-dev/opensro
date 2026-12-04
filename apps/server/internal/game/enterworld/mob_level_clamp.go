/*
===========================================================================

mob_level_clamp.go - the bootstrap side of SRO_MOB_LEVEL_CLAMP
(port-only, not native)

monster.Template.WithLevelClamp owns the rewrite; it needs each
monster's attack power to fit and scale the attack curve, and package
monster holds no skill table. This file answers that from the skill
data and runs the clamp once, when the population template is built.

===========================================================================
*/

package enterworld

import (
	"fmt"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
WithMobLevelClamp

The template with SRO_MOB_LEVEL_CLAMP applied over the shard's level cap,
or unchanged while it is off. A malformed value, an unset cap, or a curve
the population cannot fit refuses the boot.
================
*/
func WithMobLevelClamp(template monster.Template, skills SkillDataSource, levelCap uint8) (monster.Template, error) {
	on, err := monster.MobLevelClampFromEnv()
	if err != nil || !on {
		return template, err
	}
	if levelCap == 0 {
		return template, fmt.Errorf("%s is on but the bootstrap was given no level cap (MonsterSpawnConfig.LevelCap)", monster.EnvMobLevelClamp)
	}
	clamped, result, err := template.WithLevelClamp(levelCap, MonsterSkillAttackPower(skills))
	if err != nil {
		return template, err
	}
	log.Infof("bootstrap: %s (port-only, not native): %s", monster.EnvMobLevelClamp, result.Summary())
	return clamped, nil
}

/*
================
MonsterSkillAttackPower

The clamp's attack source over one skill table. Nil skills answer zero
for every reference, which leaves every attack as authored.
================
*/
func MonsterSkillAttackPower(skills SkillDataSource) monster.AttackPowerOf {
	return func(ref monster.MonsterRef) float64 {
		return monsterSkillAttackPower(ref, skills)
	}
}

/*
================
monsterSkillAttackPower

The mean of the midpoints of the attack ranges of the reference's
default skills (characterdata columns 89..98, the skills the monster
attacks with). A skill with no attack block (a buff, a summon) is not
counted.
================
*/
func monsterSkillAttackPower(ref monster.MonsterRef, skills SkillDataSource) float64 {
	if skills == nil {
		return 0
	}
	var sum float64
	counted := 0
	for _, id := range ref.DefaultSkillIDs {
		row, ok := skills.SkillByID(id)
		if id == 0 || !ok || !row.Attack.Present || row.Attack.Max <= 0 {
			continue
		}
		sum += float64(row.Attack.Min+row.Attack.Max) / 2
		counted++
	}
	if counted == 0 {
		return 0
	}
	return sum / float64(counted)
}
