/*
===========================================================================

noise.go - the Bard's Noise: monsters do not attack its owner first

Noise (SKILL_EU_BARD_FORGETA_ATTACK_A, dura(900000) pola(1,lv) getv(BDMD))
is a timed self effect; enterworld admits it as SkillTimedEffect.Preemptive
and acceptTimedSelfEffect installs it with its buff icon. This module
answers the monster leg's question for one player: which first-attack
protection does it carry right now (simulation.MonsterMoverOps.
FirstAttackGuard), and the acquisition scan applies it (the native hostility check's last
branch, monster.FirstAttackProtected).

Owner's rule: Noise is the Bard's own, lasts its full 15 minutes even when
the Bard attacks (the row authors no skc, so no event retires it), and a
monster the Bard attacks, or one already fighting the Bard, fights back
normally: retaliation and an owned target never pass through the scan.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
FirstAttackGuard

The union of the live Noise instances on the player playerGID: the grade
bits of every one, and the highest level. An instance past its deadline,
or stopped, that the effect tick has not retired yet no longer protects.
The rows are read in place: the monster leg asks for every player each
tick, mostly right after an aura's write retired the player's view, so
Snapshot copied all the rows here (3.2% of all the live GameWorld
allocated, 2027-01-01).
================
*/
func (rt *Runtime) FirstAttackGuard(division string, playerGID uint32, nowMs int64) monster.FirstAttackGuard {
	var guard monster.FirstAttackGuard
	skills := rt.deps.SkillData()
	if skills == nil || rt.effects == nil {
		return guard
	}
	character := rt.findCharacterByGid(division, playerGID)
	if character == nil {
		return guard
	}
	rt.effects.VisitRows(division, character.Name, func(rows []statuseffect.Effect) {
		guard = rowsGuard(skills, rows, nowMs)
	})
	return guard
}

/*
================
rowsGuard

FirstAttackGuard's answer over one player's rows, which it only reads.
================
*/
func rowsGuard(skills enterworld.SkillDataSource, rows []statuseffect.Effect, nowMs int64) monster.FirstAttackGuard {
	var guard monster.FirstAttackGuard
	for i := range rows {
		effect := &rows[i]
		if effect.StopRequested || effect.DurationPresent && nowMs >= effect.ExpiresAtMs {
			continue
		}
		preemptive, ok := skillPreemptive(skills, effect.SkillID)
		if !ok || !preemptive.Present {
			continue
		}
		guard.Mask |= preemptive.Mask
		guard.Level = max(guard.Level, preemptive.Level)
	}
	return guard
}

/*
================
skillPreemptive

One skill's first-attack guard, through the narrow read when the source has
it (enterworld.SkillPreemptiveReader): this runs per live effect per player
in every monster leg, where building the whole row was most of the cost
(#4587).
================
*/
func skillPreemptive(skills enterworld.SkillDataSource, id uint32) (enterworld.SkillPreemptiveGuard, bool) {
	if reader, ok := skills.(enterworld.SkillPreemptiveReader); ok {
		return reader.SkillPreemptive(id)
	}
	row, ok := skills.SkillByID(id)
	return row.TimedEffect.Preemptive, ok
}
