/*
===========================================================================

monsterstate_schedule.go - when a nest or hive next gets its callback

The population callback scheduler: a nest or hive that could place
something is armed one period after its phase in the due heap
(runDueHiveTicks drains it); one that cannot is parked and its phase
caught up when a death, a structure change or a temple enable arms it
again. Split from monsterstate_lifecycle.go, which owns the nest and
hive state and the spawn attempts themselves.

===========================================================================
*/

package simulation

import (
	"math"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
caughtUpPhase

The callback phase a unit holds at now had its once-a-second callback
kept running while it was parked: an idle callback only restamps the
phase, one period after the last, so the phase is the last whole
period at or before now. The live callbacks ride a wall-clock tick and
land up to one tick late each; the arithmetic phase is the one an
on-time clock gives (an inference: neither binary shows a full nest's
idle visit doing anything but the restamp).
================
*/
func caughtUpPhase(tickMs, nowMs int64) int64 {
	if nowMs-tickMs < monster.NestHiveTickMs {
		return tickMs
	}
	return tickMs + (nowMs-tickMs)/monster.NestHiveTickMs*monster.NestHiveTickMs
}

/*
================
scheduleNest

Arms a nest outside any hive for its next callback, or parks it when
no callback could place anything (full, disabled or spent). The
ordinary callback advances its phase even on a full nest, and the
first eligible tick after a death depends on that phase, so a parked
nest is not forgotten: its phase is caught up when it is armed again
(caughtUpPhase). Polling every full nest each second was the whole
population step: 2,400 callbacks a tick in a 24,742-nest shard, all
of them restamps (#4587). Every write that can make a nest eligible
again re-arms it here: a death (nestDeath), a structure zone's
removal or new occupant, a temple nest's enable.
================
*/
func (s *MonsterState) scheduleNest(state *divisionMonsterState, index int, nowMs int64) {
	if key := s.template.Nests[index].HiveKey; key != "" {
		s.scheduleHive(state, key, nowMs)
		return
	}
	n := state.nests[index]
	if !n.ordinaryEligible(s.template.Nests[index].InstanceLimit()) {
		n.scheduled, n.parked = 0, true
		return
	}
	if n.parked {
		n.tickMs, n.parked = caughtUpPhase(n.tickMs, nowMs), false
	}
	state.schedule(spawnGroup{nest: index}, &n.scheduled, n.tickMs+monster.NestHiveTickMs)
}

/*
================
scheduleHive

An ordinary hive parks as a nest does (scheduleNest) when no member
could place anything; an overwrite hive keeps its native rule (a full
hive neither ticks nor advances its phase).
================
*/
func (s *MonsterState) scheduleHive(state *divisionMonsterState, key string, nowMs int64) {
	h := state.hives[key]
	limit := s.template.Nests[s.template.HiveNestIndexAt(key, 0)].HiveMaxCount
	if limit == 0 {
		s.scheduleOrdinaryHive(state, key, h, nowMs)
		return
	}
	if limit > 0 && h.live >= limit {
		return
	}
	members := s.template.HiveNestIndexes(key)
	if h.selected >= 0 {
		members = []int{h.selected}
	}
	due, found := int64(math.MaxInt64), false
	for _, index := range members {
		n := state.nests[index]
		if limit == 0 && !n.ordinaryEligible(s.template.Nests[index].InstanceLimit()) {
			continue
		}
		if n.live >= s.template.Nests[index].InstanceLimit() {
			continue
		}
		if next := n.lastMs + int64(n.intervalMs); next < due {
			due, found = next, true
		}
	}
	if found {
		state.schedule(spawnGroup{hive: key}, &h.scheduled, nextHiveTick(h.tickMs, due))
	}
}

/*
================
runDueHiveTicks
================
*/
func (s *MonsterState) runDueHiveTicks(state *divisionMonsterState, nowMs int64) {
	for state.due.Len() > 0 && state.due[0].dueMs <= nowMs {
		tick := state.due.popTick()
		if tick.group.hive != "" {
			h := state.hives[tick.group.hive]
			if h == nil || h.scheduled != tick.dueMs {
				continue
			}
			h.scheduled = 0
			spawns := state.spawns
			if s.template.Nests[s.template.HiveNestIndexAt(tick.group.hive, 0)].HiveMaxCount == 0 {
				s.tickOrdinaryHive(state, tick.group.hive, nowMs)
			} else {
				s.tickOverwriteHive(state, tick.group.hive, nowMs)
			}
			s.visitedFillUnit(state, populationFillKey{hive: tick.group.hive}, spawns, h.scheduled != 0)
			continue
		}
		n := state.nests[tick.group.nest]
		if n == nil || n.scheduled != tick.dueMs {
			continue
		}
		n.scheduled = 0
		spawns := state.spawns
		s.tickNest(state, tick.group.nest, nowMs)
		s.visitedFillUnit(state, populationFillKey{nest: tick.group.nest}, spawns, n.scheduled != 0)
	}
}

/*
================
scheduleOrdinaryHive

The ordinary hive's callback: armed one period after its phase while
any member could place something, parked otherwise.
================
*/
func (s *MonsterState) scheduleOrdinaryHive(state *divisionMonsterState, key string, h *hiveRuntime, nowMs int64) {
	eligible := false
	for index := range s.template.HiveNestIndexSequence(key) {
		if state.nests[index].ordinaryEligible(s.template.Nests[index].InstanceLimit()) {
			eligible = true
			break
		}
	}
	if !eligible {
		h.scheduled, h.parked = 0, true
		return
	}
	if h.parked {
		h.tickMs, h.parked = caughtUpPhase(h.tickMs, nowMs), false
	}
	state.schedule(spawnGroup{hive: key}, &h.scheduled, h.tickMs+monster.NestHiveTickMs)
}
