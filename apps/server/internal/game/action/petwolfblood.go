/*
===========================================================================
petwolfblood.go - port-only Bloodscent stacks on the wolf and owner's prey.
===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
)

const wolfBloodWindowMs = 6000

const (
	wolfBloodPet = iota
	wolfBloodOwner
)

/*
================
wolfBloodStack
================
*/
type wolfBloodStack struct {
	book, count uint8
	target      uint32
	until       int64
}

/*
================
wolfBloodStack.retarget
================
*/
func (s *wolfBloodStack) retarget(target uint32) {
	if s.target != target {
		*s = wolfBloodStack{target: target}
	}
}

/*
================
wolfBloodAttack

One charge per damaging primary action, after damage commits.
================
*/
func (rt *Runtime) wolfBloodAttack(step petCombatStep, actor int, target uint32) {
	skill, _, ok := companion.Passive(step.pet, "Bloodscent", companion.ModifiersFor(step.pet))
	if !ok || actor == wolfBloodOwner && skill.Option < 2 {
		return
	}
	stack := &step.state.wolf.blood[actor]
	stack.retarget(target)
	if stack.book != skill.ID || stack.until <= step.nowMs {
		stack.count = 0
	}
	cap := [3]uint8{5, 8, 10}[skill.Option-1]
	before := stack.count
	stack.book, stack.until = skill.ID, step.nowMs+wolfBloodWindowMs
	stack.count = min(cap, stack.count+1)
	if before < cap && stack.count == cap {
		gid := step.pet.GID
		if actor == wolfBloodOwner {
			gid = enterworld.ObjectIDForCharacter(step.snapshot)
		}
		rt.wolfEmote(step.key.division, gid, wolfEmoteBloodFull)
	}
}

/*
================
wolfBloodBonus
================
*/
func wolfBloodBonus(step petCombatStep, actor int, target uint32, mods companion.Modifiers) (damage, crit float64) {
	stack := step.state.wolf.blood[actor]
	if stack.count == 0 || stack.target != target || stack.until <= step.nowMs {
		return
	}
	if skill, level, ok := companion.Passive(step.pet, "Bloodscent", mods); ok && skill.ID == stack.book {
		damage = float64(stack.count) * skill.ValueAt(level)
		damage *= companion.D.Rules.BloodscentDamagePercent / 100
		if skill.Option == 3 {
			crit = float64(stack.count) * 0.5
		}
	}
	return
}

/*
================
wolfOwnerBloodStats

Project the same attack and critical bonuses on the current monster only.
Character-sheet and secondary-target stats use the unmodified projection.
================
*/
func wolfOwnerBloodStats(step petCombatStep, target uint32, stats combat.Stats) combat.Stats {
	if step.state == nil {
		return stats
	}
	step.state.wolf.blood[wolfBloodOwner].retarget(target)
	damage, crit := wolfBloodBonus(step, wolfBloodOwner, target, companion.ModifiersFor(step.pet))
	factor := 1 + damage/100
	stats.PhysicalAttackMin *= factor
	stats.PhysicalAttackMax *= factor
	stats.MagicalAttackMin *= factor
	stats.MagicalAttackMax *= factor
	stats.CriticalRate += crit
	return stats
}
