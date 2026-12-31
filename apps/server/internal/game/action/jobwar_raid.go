/*
===========================================================================
jobwar_raid.go - event thieves use an authored attack for a cargo strike

A port-only objective hit uses a share of the caravan bar. It never uses
a player as the source or runs player damage, area or status effects.
===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"sync/atomic"
)

/*
================
JobWarRaid

A single wave shares its swing and cooldown. Try the next member if the
first has died, acquired a player, or lost its line of sight.
================
*/
func (rt *Runtime) JobWarRaid(division string, at simulation.Spawn, wave *simulation.CaravanRaid, now int64) []simulation.DivisionFrames {
	if rt.Monsters == nil || !wave.Ready(now) {
		return nil
	}
	for i, gid := range wave.Raiders {
		plan, ok := rt.raidPlan(division, gid, at, now)
		if !ok {
			continue
		}
		damage := rt.Monsters.RaidCaravan(division, wave, i, now, max(plan.CooldownMs, plan.ActionLifecycleMs))
		if damage == 0 {
			continue
		}
		token := atomic.AddUint32(&rt.castTokenCounter, 1)
		cast := wire.SkillCastSuccess{SkillId: plan.SkillID, CasterGid: gid, InstanceToken: token}
		result := wire.NewStationarySkillCastSingleTargetResult(cast, wave.Target, []wire.SkillCastTargetImpact{{Damage: damage}})
		owner := monsterCastOwner(gid)
		rt.queueSkillFinalize(division, owner, gid, now, wire.SkillCastReleaseFrame(token, wave.Target))
		rt.queueSkillFinalize(division, owner, gid, now+plan.ActionLifecycleMs, wire.SkillCastFinalizeFrame(token))
		return []simulation.DivisionFrames{{SourceGID: gid, DivisionID: division, Frames: []simulation.Frame{simulationFrame(wire.SkillCastSingleTargetResultFrame(result))}}}
	}
	return nil
}

/*
================
raidPlan
================
*/
func (rt *Runtime) raidPlan(division string, gid uint32, at simulation.Spawn, now int64) (simulation.MonsterAttackPlan, bool) {
	actor, ok := rt.Monsters.Get(division, gid)
	if !ok || actor.CurrentHP == 0 || !actor.ThiefMonster() {
		return simulation.MonsterAttackPlan{}, false
	}
	mover, ok := rt.Monsters.Mover(division, gid)
	if !ok || mover.TargetGID() != 0 {
		return simulation.MonsterAttackPlan{}, false
	}
	if rt.LineOfSight != nil && !rt.LineOfSight(rt.monsterSpawn(division, gid, now), mover.LiveNavOwner(now), at) {
		return simulation.MonsterAttackPlan{}, false
	}
	for _, skill := range actor.Ref.DefaultSkillIDs {
		if skill == 0 {
			continue
		}
		plan, valid := rt.MonsterAttackPlan(actor, skill, simulation.AttackPick{})
		if valid && !plan.SelfEffect && !plan.Summon {
			return plan, true
		}
	}
	return simulation.MonsterAttackPlan{}, false
}
