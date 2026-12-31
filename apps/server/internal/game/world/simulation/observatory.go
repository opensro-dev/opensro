/*
===========================================================================

observatory.go - a read-only copy of the monster population for operators

The operations dashboard and the benchmark harnesses read the population
from here. The reply is capped (observatoryMonsterCap rows) to bound its
size. Living uniques take priority, then monsters in the 3x3 regions around
online players. FocusComplete reports whether all nearby monsters fit.
The living unique count covers the full population, including omitted rows.

The capture walks every resident monster, and the tick needs the same lock
for nearly every step. So it takes the lock for a small group at a time and
pauses in between, or the tick would wait for the whole walk (#4587).

===========================================================================
*/

package simulation

import (
	"slices"
	"sort"
	"time"

	"opensro.online/server/internal/game/world/monster"
)

// observatoryMonsterCap bounds the monster rows in one capture.
const observatoryMonsterCap = 50000

// observatoryHoldMonsters is how many monsters one hold of the population
// lock copies: about a tenth of a millisecond. One hold over the whole
// population (132,000 monsters on 2026-12-30) kept the tick waiting for
// 110 to 130 ms at every read.
const observatoryHoldMonsters = 128

// observatoryPause is the gap between two holds. Without it the capture
// takes the lock back before a waiting tick step wakes, and the walk
// delays the tick as much as one long hold does.
const observatoryPause = 200 * time.Microsecond

/*
================
ObservatoryMonster
================
*/
type ObservatoryMonster struct {
	GID    uint32  `json:"gid"`
	Ref    uint32  `json:"ref"`
	Name   string  `json:"name"`
	Level  uint8   `json:"level"`
	Rarity uint8   `json:"rarity"`
	HP     uint32  `json:"hp"`
	MaxHP  uint32  `json:"maxHp"`
	Region uint16  `json:"region"`
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Z      float64 `json:"z"`
	Mode   string  `json:"mode"`
	Target uint32  `json:"target"`
}

/*
================
ObservatoryPopulation

Truncated: the cap dropped rows. FocusComplete: every monster in the focus
neighbourhood is listed, so absence there proves absence.
================
*/
type ObservatorySector struct {
	Monsters int `json:"monsters"`
	Uniques  int `json:"uniques"`
	Engaged  int `json:"engaged"`
}
type ObservatoryPopulation struct {
	Sectors map[uint16]ObservatorySector `json:"sectors,omitempty"`

	Monsters      []ObservatoryMonster `json:"monsters"`
	Resident      int                  `json:"resident"`
	UniqueAlive   int                  `json:"uniqueAlive"`
	Regions       int                  `json:"regions"`
	Nests         int                  `json:"nests"`
	Respawns      int                  `json:"respawns"`
	Truncated     bool                 `json:"truncated"`
	FocusComplete bool                 `json:"focusComplete"`
}

/*
================
focusNeighbourhood

The regions a focus covers: each focus region's RegionScopeRing (the 3x3
sector ring outdoors, the dungeon region alone underground).
================
*/
func focusNeighbourhood(focus []uint16) map[uint16]bool {
	near := make(map[uint16]bool, len(focus)*9)
	for _, region := range focus {
		for _, ring := range RegionScopeRing(region) {
			near[ring] = true
		}
	}
	return near
}

/*
================
capObservatory

Fits living uniques first, then focus rows, then other monsters. Within
each priority, lowest gids win so captures are stable. Uniques can respawn
with higher gids than the ordinary population; age must not hide them.
The focus is complete only if every focus row fits.
================
*/
func capObservatory(focus, others []ObservatoryMonster, dropped bool, limit int) ([]ObservatoryMonster, bool, bool) {
	focusCount := len(focus)
	rows := append(focus, others...)
	if len(rows) <= limit {
		return rows, dropped, true
	}
	focusGIDs := make(map[uint32]bool, focusCount)
	for _, row := range focus {
		focusGIDs[row.GID] = true
	}
	sort.Slice(rows, func(i, j int) bool {
		a, b := rows[i], rows[j]
		aUnique, bUnique := a.HP > 0 && a.Rarity&15 == 3, b.HP > 0 && b.Rarity&15 == 3
		if aUnique != bUnique {
			return aUnique
		}
		if focusGIDs[a.GID] != focusGIDs[b.GID] {
			return focusGIDs[a.GID]
		}
		return a.GID < b.GID
	})
	rows = rows[:limit]
	for _, row := range rows {
		if focusGIDs[row.GID] {
			focusCount--
		}
	}
	return rows, true, focusCount == 0
}

/*
================
MonsterState.Observatory

Copies only existing state under its owner lock. Never calls division(),
materialization, timers, RNG or notice drains. Living uniques and then
nearby monsters are kept ahead of the cap.
================
*/
func (s *MonsterState) Observatory(division string, focus []uint16) ObservatoryPopulation {
	return s.observatory(division, focus, observatoryMonsterCap)
}

/*
================
MonsterState.observatory

The lock is held for the counts and the list of gids, then once for each
group of observatoryHoldMonsters, observatoryPause apart. Sorting and capping
happen outside it. The groups are copied one after another, so a monster that
dies meanwhile is left out, and one that spawns meanwhile waits for the next
capture.
================
*/
func (s *MonsterState) observatory(division string, focus []uint16, limit int) ObservatoryPopulation {
	out, gids := s.observatoryCounts(division)
	near := focusNeighbourhood(focus)
	var others []ObservatoryMonster
	group := make([]ObservatoryMonster, 0, observatoryHoldMonsters)
	for first := 0; first < len(gids); first += observatoryHoldMonsters {
		if first > 0 {
			time.Sleep(observatoryPause)
		}
		held := gids[first:min(first+observatoryHoldMonsters, len(gids))]
		group = s.observatoryRows(division, held, group[:0])
		out.UniqueAlive += livingUniques(group)
		nearRows, otherRows := splitByFocus(group, near)
		out.Monsters = append(out.Monsters, nearRows...)
		others = append(others, otherRows...)
	}
	// Reduce the complete capture before limiting detail.
	if len(out.Monsters)+len(others) > limit {
		out.Sectors = map[uint16]ObservatorySector{}
		addSectorCounts(out.Sectors, out.Monsters)
		addSectorCounts(out.Sectors, others)
	}
	out.Monsters, out.Truncated, out.FocusComplete = capObservatory(out.Monsters, others, false, limit)
	sort.Slice(out.Monsters, func(i, j int) bool { return out.Monsters[i].GID < out.Monsters[j].GID })
	return out
}

/*
================
MonsterState.observatoryCounts

The population's sizes and the gids of its monsters, from one hold.
================
*/
func (s *MonsterState) observatoryCounts(division string) (ObservatoryPopulation, []uint32) {
	out := ObservatoryPopulation{Monsters: []ObservatoryMonster{}, Nests: len(s.template.Nests)}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.divs[division]
	if state == nil {
		return out, nil
	}
	out.Resident = state.instances.len()
	out.Regions = len(state.materialized)
	out.Respawns = state.pendingRefills()
	gids := make([]uint32, 0, out.Resident)
	return out, slices.AppendSeq(gids, state.instances.ids())
}

/*
================
MonsterState.observatoryRows

Copies one group's rows into rows, from one hold. A gid whose monster is
gone since the list was made has no row.
================
*/
func (s *MonsterState) observatoryRows(division string, gids []uint32, rows []ObservatoryMonster) []ObservatoryMonster {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.divs[division]
	if state == nil {
		return rows
	}
	now := s.nowMillis()
	for _, gid := range gids {
		if state.instances.contains(gid) {
			rows = append(rows, state.observatoryRow(gid, now))
		}
	}
	return rows
}

/*
================
observatoryRow

One resident monster as the dashboard lists it: a mover where it is now, a
monster at rest where it spawned. The caller holds the population lock.
================
*/
func (state *divisionMonsterState) observatoryRow(gid uint32, now int64) ObservatoryMonster {
	ref, rarity, hp, maxHP := state.instances.projection(gid)
	row := ObservatoryMonster{GID: gid, Ref: ref.RefObjID, Name: ref.Name, Level: ref.Level, Rarity: rarity, HP: hp, MaxHP: maxHP, Mode: "idle"}
	if mover, ok := state.movers.lookup(gid); ok {
		pose := mover.LivePoseAt(now, nil)
		row.Region, row.X, row.Y, row.Z = pose.RegionID, pose.X, pose.Y, pose.Z
		row.Mode, row.Target = mover.Mode().String(), mover.TargetGID()
		return row
	}
	spawn := state.instances.get(gid).Spawn
	row.Region, row.X, row.Y, row.Z = spawn.RegionID, spawn.X, spawn.Y, spawn.Z
	return row
}

/*
================
livingUniques
================
*/
func livingUniques(rows []ObservatoryMonster) int {
	alive := 0
	for _, row := range rows {
		if row.HP > 0 && monster.RarityAnnounces(row.Rarity) {
			alive++
		}
	}
	return alive
}

/*
================
splitByFocus

The rows inside the focus neighbourhood, and the rest. Reorders rows.
================
*/
func splitByFocus(rows []ObservatoryMonster, near map[uint16]bool) (inside, outside []ObservatoryMonster) {
	kept := 0
	for i := range rows {
		if near[rows[i].Region] {
			rows[kept], rows[i] = rows[i], rows[kept]
			kept++
		}
	}
	return rows[:kept], rows[kept:]
}

/*
================
addSectorCounts

Adds the rows to the counts of the sectors they stand in.
================
*/
func addSectorCounts(sectors map[uint16]ObservatorySector, rows []ObservatoryMonster) {
	for _, row := range rows {
		s := sectors[row.Region]
		s.Monsters++
		if row.HP > 0 && monster.RarityAnnounces(row.Rarity) {
			s.Uniques++
		}
		if row.HP > 0 && row.Target != 0 {
			s.Engaged++
		}
		sectors[row.Region] = s
	}
}
