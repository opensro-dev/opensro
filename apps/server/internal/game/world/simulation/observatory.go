/*
===========================================================================

observatory.go - a read-only copy of the monster population for operators

The operations dashboard and the benchmark harnesses read the population
from here. The reply is capped (observatoryMonsterCap rows) to bound its
size. Living uniques take priority, then monsters in the 3x3 regions around
online players. FocusComplete reports whether all nearby monsters fit.
The living unique count covers the full population, including omitted rows.

===========================================================================
*/

package simulation

import (
	"sort"

	"opensro.online/server/internal/game/world/monster"
)

// observatoryMonsterCap bounds the monster rows in one capture.
const observatoryMonsterCap = 50000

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
materialization, timers, RNG or notice drains. Sorting occurs after
unlocking. Living uniques and then nearby monsters are kept ahead of the cap.
================
*/
func (s *MonsterState) Observatory(division string, focus []uint16) ObservatoryPopulation {
	return s.observatory(division, focus, observatoryMonsterCap)
}

/*
================
MonsterState.observatory
================
*/
func (s *MonsterState) observatory(division string, focus []uint16, limit int) ObservatoryPopulation {
	out := ObservatoryPopulation{Monsters: []ObservatoryMonster{}, Nests: len(s.template.Nests)}
	near := focusNeighbourhood(focus)
	var others []ObservatoryMonster
	s.mu.Lock()
	if state := s.divs[division]; state != nil {
		out.Resident = state.instances.len()
		out.Regions = len(state.materialized)
		out.Respawns = state.pendingRefills()
		now := s.nowMillis()
		for gid := range state.instances.ids() {
			ref, rarity, hp, maxHP := state.instances.projection(gid)
			if hp > 0 && monster.RarityAnnounces(rarity) {
				out.UniqueAlive++
			}
			pose := monster.Pose{}
			mode := "idle"
			var target uint32
			if mover, ok := state.movers.lookup(gid); ok {
				pose = mover.LivePoseAt(now, nil)
				mode = mover.Mode().String()
				target = mover.TargetGID()
			} else {
				actor := state.instances.get(gid)
				pose = monster.Pose{RegionID: actor.Spawn.RegionID, X: actor.Spawn.X, Y: actor.Spawn.Y, Z: actor.Spawn.Z}
			}
			row := ObservatoryMonster{GID: gid, Ref: ref.RefObjID, Name: ref.Name, Level: ref.Level, Rarity: rarity, HP: hp, MaxHP: maxHP, Region: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z, Mode: mode, Target: target}
			if near[pose.RegionID] {
				out.Monsters = append(out.Monsters, row)
			} else {
				others = append(others, row)
			}
		}
	}
	s.mu.Unlock()
	// Reduce the complete capture outside the simulation lock before limiting detail.
	if len(out.Monsters)+len(others) > limit {
		out.Sectors = map[uint16]ObservatorySector{}
		addSectorCounts(out.Sectors, out.Monsters)
		addSectorCounts(out.Sectors, others)
	}
	out.Monsters, out.Truncated, out.FocusComplete = capObservatory(out.Monsters, others, false, limit)
	sort.Slice(out.Monsters, func(i, j int) bool { return out.Monsters[i].GID < out.Monsters[j].GID })
	return out
}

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
