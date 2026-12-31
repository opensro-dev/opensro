/*
===========================================================================
jobwar_raid.go - bounded objective damage by the current scripted wave

The road controller owns the wave. Only its actual successful spawns get
a place here. No regional monster search and no player credit or loot.
===========================================================================
*/
package simulation

import (
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/world/monster"
)

const (
	raidFloorDivisor  = 2
	raidDamageDivisor = 20
	raidReach         = 180
	raidWarmupMs      = 3000
	raidWindowMs      = 20000
	raidIntervalMs    = 2000
)

type CaravanRaid struct {
	Target  uint32
	Raiders []uint32
	SpawnMs int64
	NextMs  int64
}

/*
================
CaravanRaid.Ready

Idle bandits expire after twenty seconds. A long pause never banks hits.
================
*/
func (wave *CaravanRaid) Ready(now int64) bool {
	age := now - wave.SpawnMs
	return wave.Target != 0 && age >= raidWarmupMs && age < raidWindowMs && now >= wave.NextMs
}

/*
================
raidDamage

Round the floor up. Even a player hit racing a wave below half HP can
never be healed or pushed to the break threshold by a bandit.
================
*/
func raidDamage(cur, maximum uint32) uint32 {
	floor := maximum - maximum/raidFloorDivisor
	if cur <= floor {
		return 0
	}
	return min(cur-floor, maximum/raidDamageDivisor)
}

/*
================
RaidCaravan

Revalidate both ends inside the HP mutation. Skill resolution and sight
queries happen outside the population lock. One strike per pack interval.
================
*/
func (s *MonsterState) RaidCaravan(division string, wave *CaravanRaid, index int, now int64, delay int64) uint32 {
	if !wave.Ready(now) || index < 0 || index >= len(wave.Raiders) {
		return 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, wave.Target)
	if state == nil || state.movers == nil || s.jobWar.immune.Load() {
		return 0
	}
	target, ok := state.instances.lookup(wave.Target)
	if !ok || !target.Ref.EventActor || target.CurrentHP == 0 {
		return 0
	}
	actor, ok := state.instances.lookup(wave.Raiders[index])
	if !ok || !canRaid(actor, now) || !state.raidInReach(actor.Gid, target.Gid, now) {
		return 0
	}
	damage := raidDamage(target.CurrentHP, target.EffectiveMaxHP())
	if damage == 0 {
		return 0
	}
	target.CurrentHP -= damage
	state.instances.set(target.Gid, target)
	s.noteVitalsLocked(division, target.Gid, VitalsSourceCombatDamage)
	wave.NextMs = now + max(raidIntervalMs, delay)
	return damage
}

/*
================
canRaid
================
*/
func canRaid(actor monster.Instance, now int64) bool {
	block := abnormal.Stun.Bit() | abnormal.Freeze.Bit() | abnormal.Sleep.Bit()
	return actor.ThiefMonster() && actor.CurrentHP > 0 && actor.Motion.UntilMs <= now && actor.AbnormalMask()&block == 0
}

/*
================
raidInReach

Keep fighting players the priority. An idle raider can harass the animal
in the immediate ambush area until the caravan has walked clear.
================
*/
func (state *divisionMonsterState) raidInReach(source, target uint32, now int64) bool {
	m, ok := state.movers.lookup(source)
	if !ok || m.TargetGID() != 0 || (m.Mode() != monster.MoverIdle && m.Mode() != monster.MoverWandering && m.Mode() != monster.MoverSpawning) {
		return false
	}
	other, ok := state.movers.lookup(target)
	if !ok {
		return false
	}
	return WorldDistance2D(jobWarSpawnOf(m.LivePoseAt(now, nil)), jobWarSpawnOf(other.LivePoseAt(now, nil))) <= raidReach
}
