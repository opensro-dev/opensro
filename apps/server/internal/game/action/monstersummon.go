/*
===========================================================================

monstersummon.go - native skill admission and lifecycle ownership

Share the existing authority and publication owners across skill families.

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
MonsterSummonPlan

The summon choice on its own, for the selection order of the
band/ordered tactics classes: the reference server's A/B selector
runs this pick before its conditional entries once the damage gate
trips, so the mover asks it first (simulation's
summonBeforeConditional). The full MonsterAttackPlan asks the same
question before its weighted pick; both read the one answer
monsterSummonPlan computes.
================
*/
func (rt *Runtime) MonsterSummonPlan(instance monster.Instance, sample float64) (simulation.MonsterAttackPlan, bool) {
	if rt.deps.SkillData() == nil {
		return simulation.MonsterAttackPlan{}, false
	}
	return rt.monsterSummonPlan(instance, sample)
}

/*
================
monsterSummonPlan

================
*/
func (rt *Runtime) monsterSummonPlan(instance monster.Instance, sample float64) (simulation.MonsterAttackPlan, bool) {
	if !monster.SummonDue(instance) {
		return simulation.MonsterAttackPlan{}, false
	}
	var rows []enterworld.SkillRow
	var specs []monster.SummonSkill
	for _, id := range instance.Ref.DefaultSkillIDs {
		row, ok := rt.deps.SkillData().SkillByID(id)
		if ok && row.Summon.Present {
			rows = append(rows, row)
			specs = append(specs, row.Summon)
		}
	}
	index, ok := monster.SelectSummon(instance, specs, sample)
	if !ok {
		return simulation.MonsterAttackPlan{}, false
	}
	row := rows[index]
	duration, valid := row.ActionLifecycleMs()
	if !valid || !row.TimingPinned || row.CoolTimeMs == 0 {
		return simulation.MonsterAttackPlan{}, false
	}
	return simulation.MonsterAttackPlan{SkillID: row.ID, Summon: true, CooldownMs: int64(row.CooldownDurationMs((monsterAbnormalContext{rt}).Param(instance, actionSpeedParameter))), ActionLifecycleMs: int64(duration)}, true
}

/*
================
monsterSummon

Called inside the existing division action transaction. The population
owner commits children; the visibility owner sends their reference/create
rows on its next pass before any child movement or combat can be emitted.
================
*/
func (rt *Runtime) monsterSummon(divisionID string, instance monster.Instance, skill enterworld.SkillRow, nowMs int64) simulation.MonsterAttackResult {
	result := simulation.MonsterAttackResult{TargetAlive: true}
	duration, valid := skill.ActionLifecycleMs()
	if !valid || !skill.TimingPinned || skill.CoolTimeMs == 0 {
		return result
	}
	ranges := make(map[uint32]float64)
	ids := []uint32{instance.Ref.RefObjID}
	for _, id := range ids {
		ref, ok := rt.Monsters.Reference(id)
		if !ok {
			return result
		}
		maximum := 0.0
		for _, skillID := range ref.DefaultSkillIDs {
			if skillID == 0 {
				continue
			}
			row, ok := rt.deps.SkillData().SkillByID(skillID)
			if !ok || !row.ActionRangePinned {
				return result
			}
			maximum = max(maximum, row.ActionRange)
		}
		ranges[id] = maximum
	}
	// The Pharaoh gods pick each child's landing place by the casting
	// skill's codename; the wave carries it from here, its one
	// production caller.
	summon := skill.Summon
	summon.SkillCodename = skill.Codename
	// The mover planned this wave from its step's snapshot; a hit or a
	// damage-over-time tick since then moved the live HP and summon
	// accumulator, and BeginSummon compares against both. This runs inside
	// the division's action transaction, so the live actor is the one to
	// begin from: a stale snapshot refused the wave as an unavailable
	// action, and a unique under steady damage dropped its target and
	// walked home instead of summoning or attacking (Captain Ivy).
	live, exists := rt.Monsters.Get(divisionID, instance.Gid)
	if !exists {
		return result
	}
	if _, ok := rt.Monsters.BeginSummon(divisionID, live, summon, nowMs, nowMs+int64(skill.ActionCastingTimeMs), nowMs+int64(duration), ranges); !ok {
		return result
	}
	result.Accepted = true
	result.Frames = append(result.Frames, rt.monsterUntargetedCast(divisionID, instance.Gid, skill, duration, nowMs)...)
	return result
}

/*
================
Runtime.monsterUntargetedCast

A monster's untargeted cast of skill at nowMs (a summon, the Pandora
box's opening): the start, then the release after the casting time and
the finalize after the action's duration, each sent now when its time
is zero and queued on the monster's control lane otherwise. Returns the
frames due now, for the caller to publish from the monster.
================
*/
func (rt *Runtime) monsterUntargetedCast(divisionID string, gid uint32, skill enterworld.SkillRow, duration uint64, nowMs int64) []simulation.Frame {
	token := atomic.AddUint32(&rt.castTokenCounter, 1)
	start := wire.SkillCastUntargetedFrame(wire.SkillCastSuccess{SkillId: skill.ID, CasterGid: gid, InstanceToken: token})
	frames := []simulation.Frame{{Opcode: start.Opcode, Payload: start.Payload, Current: start.Current, OnceKey: start.OnceKey}}
	key := monsterCastOwner(gid)
	if skill.ActionCastingTimeMs == 0 {
		release := wire.SkillCastReleaseFrame(token, 0)
		frames = append(frames, simulation.Frame{Opcode: release.Opcode, Payload: release.Payload, Current: release.Current, OnceKey: release.OnceKey})
	} else {
		rt.queueSkillFinalize(divisionID, key, gid, nowMs+int64(skill.ActionCastingTimeMs), wire.SkillCastReleaseFrame(token, 0))
	}
	if duration == 0 {
		finalize := wire.SkillCastFinalizeFrame(token)
		frames = append(frames, simulation.Frame{Opcode: finalize.Opcode, Payload: finalize.Payload, Current: finalize.Current, OnceKey: finalize.OnceKey})
	} else {
		rt.queueSkillFinalize(divisionID, key, gid, nowMs+int64(duration), wire.SkillCastFinalizeFrame(token))
	}
	return frames
}
