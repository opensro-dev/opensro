/*
===========================================================================

temple_pillar.go - the Forgotten World kill event's narrow action hook

The fatal-hit owner calls this once for the killer, before quest sharing.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
triggerTemplePillar

forgotten-world-entry-v1188.md claims 1.1-1.3 (the pillar trigger's condition
and action rows).
Excluded kills never consult the simulation RNG.
================
*/
func (rt *Runtime) triggerTemplePillar(division string, killer *enterworld.Character, target monster.Instance, nowMs int64) {
	if !monster.ForgottenWorldEntryEnabled() || rt.Monsters == nil || target.Rarity() != 0 ||
		domain.CharacterWorldInstance(killer) != domain.DefaultWorldInstance {
		return
	}
	level := rewardLevel(killer)
	code, qualifies := temple.PillarForKill(int(target.Ref.Level), int(level))
	if !qualifies {
		return
	}
	lease, admitted := rt.EntryPopulationLease(division, killer.Name)
	if !admitted || uint32(lease.ID) != domain.DefaultWorldInstance {
		return
	}
	// Claim 1.3: the pillar stands at the event user. A named point with
	// no radius sample is grounded like a nest respawn, so open-world
	// cave floors (INS_DEFAULT too) admit it where a radius sample is refused.
	rt.Monsters.SpawnTemplePillar(simulation.QuestMonsterSpawn{
		Division: division, Population: lease, Codename: code,
		Position: rt.liveSpawn(simulation.WorldKey(division, killer.Name), killer, nowMs), FixedPosition: true, NowMs: nowMs,
	})
}

/*
================
summonTemplePillarOnDeath

Owner decision (port choice): the defeat lane performs the pillar's
first authored summon skill once. Alive pillars never enter combat AI.
================
*/
func (rt *Runtime) summonTemplePillarOnDeath(division string, gid uint32) {
	if !monster.ForgottenWorldEntryEnabled() || rt.Monsters == nil {
		return
	}
	parent, found := rt.Monsters.Get(division, gid)
	if !found || parent.CurrentHP != 0 || !parent.Ref.TemplePillar() || rt.deps.SkillData() == nil {
		return
	}
	for _, id := range parent.Ref.DefaultSkillIDs {
		row, exists := rt.deps.SkillData().SkillByID(id)
		if exists && row.Summon.Present {
			rt.Monsters.SpawnTemplePillarDeath(division, gid, row.Summon, rt.Now().UnixMilli())
			return
		}
	}
}
