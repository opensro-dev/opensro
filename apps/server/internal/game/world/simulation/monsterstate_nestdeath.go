/*
===========================================================================

monsterstate_nestdeath.go - the native nest death path

When a nest's monster dies (Defeat), its nest is told: a hive that was
full redraws its next location and restarts every member, and the
nest's refill is scheduled. Split from monsterstate_lifecycle.go,
which keeps the defeat itself.

===========================================================================
*/
package simulation

import (
	"opensro.online/server/internal/game/world/monster"
)

// nestDeath is the native nest death path.
/*
================
nestDeath
================
*/
func (s *MonsterState) nestDeath(state *divisionMonsterState, index int, nowMs int64) {
	n := state.nests[index]
	nest := s.template.Nests[index]
	if n.live == nest.InstanceLimit() {
		n.lastMs = nowMs
	}
	if nest.HiveMaxCount > 0 {
		s.overwriteHiveDeath(state, nest.HiveKey, nowMs)
	}
	if n.live > 0 {
		n.live--
		n.recovering = janganCaveRegion(nest.RegionID) && n.live*2 < nest.InstanceLimit()
	}
	if nest.HiveMaxCount > 0 {
		s.scheduleHive(state, nest.HiveKey, nowMs)
	} else {
		s.scheduleNest(state, index, nowMs)
	}
}

// overwriteHiveDeath: a hive losing a member while full draws the
// next location (single-occupant hives only) and restarts every member.
/*
================
overwriteHiveDeath
================
*/
func (s *MonsterState) overwriteHiveDeath(state *divisionMonsterState, key string, nowMs int64) {
	h := state.hives[key]
	members := s.template.HiveNestIndexes(key)
	limit := s.template.Nests[members[0]].HiveMaxCount
	if h.live == limit {
		selected := monster.HiveRespawnSelection(len(members), s.randomWord)
		for i, index := range members {
			n := state.nests[index]
			nest := s.template.Nests[index]
			if i == selected && limit == 1 {
				h.selected = index
				// Rolled into the selected nest, then re-rolled afresh.
				n.intervalMs, n.reduceMs = s.nestDelay(nest, n.ratePct)
			}
			n.lastMs = nowMs
			n.intervalMs, n.reduceMs = s.nestDelay(nest, n.ratePct)
		}
	}
	if h.live > 0 {
		h.live--
	}
}
