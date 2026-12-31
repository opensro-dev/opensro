/*
===========================================================================

monsterdummyattack.go - a monster attack that strikes nobody

The winter Snow Slave's only default skill is MSKILL_EV_DUMMY_ATTACK01
(enterworld.parseSkillMonsterDummyAttack): a self-selected cast with an
action range and no hit. The monster chases its target like any other,
and in reach plays the cast; nothing lands on the target or on itself.
Only a monster allowed it (monster.MonsterRef.DummyAttacks) takes such
a row as its attack, so no other monster's malformed data becomes a
visual-only swing.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"sync/atomic"
)

/*
================
monsterAttackRowUsable

A default skill the native weighted choice may take: a complete hostile
attack row, a self effect that no condition holds back, or, for a monster
allowed one, its dummy attack. All need a pinned action lifecycle, timing
and cooldown, and all but the self effect a reach.
================
*/
func monsterAttackRowUsable(instance monster.Instance, skill enterworld.SkillRow) bool {
	if skill.MonsterSelfEffect.Pinned {
		return skill.MonsterSelfEffect.Drawn && !monster.SkillConditioned(skill.Codename)
	}
	lifecycle, pinned := skill.ActionLifecycleMs()
	if !pinned || lifecycle == 0 || !skill.TimingPinned || skill.CoolTimeMs == 0 ||
		!skill.ActionRangePinned || skill.ActionRange <= 0 {
		return false
	}
	if instance.Ref.DummyAttacks() && skill.MonsterDummyAttack {
		return true
	}
	return skill.CombatPinned && skill.Attack.Present && skill.TargetRequired
}

/*
================
playMonsterDummyAttack

The dummy attack at an admitted target: refused for approach while the
target is out of the skill's reach, else the cast begins and releases at
once (no casting time) and closes when its action ends, as a monster's
self cast does (landMonsterSelfCast) but with nothing attached. The
target stays alive and untouched, so the AI keeps fighting it on its
attack interval. The caller holds the division lock.
================
*/
func (rt *Runtime) playMonsterDummyAttack(division string, instance monster.Instance, target *enterworld.Character, skill enterworld.SkillRow, now int64) simulation.MonsterAttackResult {
	result := simulation.MonsterAttackResult{TargetAlive: true}
	mover, exists := rt.Monsters.Mover(division, instance.Gid)
	if !exists {
		return result
	}
	spacing, valid := rt.monsterToPlayerCombatSpacing(instance, target, rt.monsterActionReach(instance, skill))
	pose := mover.LivePoseAt(now, nil)
	here := simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}
	if !valid || !spacing.Contains(here, rt.liveSpawn(simulation.WorldKey(division, target.Name), target, now)) {
		result.Refusal = simulation.MonsterAttackApproachRequired
		return result
	}
	token := atomic.AddUint32(&rt.castTokenCounter, 1)
	rt.queueSkillFinalize(division, monsterCastOwner(instance.Gid), instance.Gid, now+int64(skill.ActionDurationMs), wire.SkillCastFinalizeFrame(token))
	frames := []wire.Frame{
		wire.SkillCastSelfFrame(wire.SkillCastSuccess{SkillId: skill.ID, CasterGid: instance.Gid, InstanceToken: token}),
		wire.SkillCastReleaseFrame(token, 0),
	}
	for _, f := range frames {
		result.Frames = append(result.Frames, simulation.Frame{Opcode: f.Opcode, Payload: f.Payload, Current: f.Current, OnceKey: f.OnceKey, Scope: f.Scope})
	}
	result.Accepted = true
	return result
}
