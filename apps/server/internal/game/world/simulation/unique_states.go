/*
===========================================================================

unique_states.go - every unique monster's spawn and death times

Port-only, not native: the community site's unique tracker shows whether
each unique is alive and when it spawned. The original keeps the same
times on its nests but never publishes them. It lists the uniques the
shard announces (grade 3, monster.NestAnnounces): a grade-8 boss is
neither announced nor tracked (#4921), and neither is a boss of a world
that takes the shard's notices over, the Forgotten World's 22 bands
(temple.SilencesUniqueNotices, #5632). When a dead unique
returns stays secret (owner, 2026-10-11), so no respawn delay or death
time leaves this file.

The timeline is written on the spawn and defeat paths the population
already runs under its lock; UniqueStates copies it for a reader that runs
off the tick.

===========================================================================
*/
package simulation

import (
	"sort"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
uniqueTimeline

One unique reference's living copies in a division, keyed by gid, and its
last spawn. A reference can stand more than once at a time: the Ch'in Tomb's
Sarin generals have their own Floor 3 nests, and the Floor 6 South stage
raises the same four references again (the v1.188 server's Floor 6 spawner
setup). A per-reference counter with one spawn time showed a killed
copy's neighbour as "up since" the dead copy's spawn; each copy is its own
row here, and a death or despawn removes exactly the copy it names.
================
*/
type uniqueTimeline struct {
	copies      map[uint32]UniqueCopy
	spawnedAtMs int64
	regionID    uint16
}

/*
================
UniqueCopy

One living copy of a unique: where it stands and when it spawned.
================
*/
type UniqueCopy struct {
	RegionID    uint16
	SpawnedAtMs int64
}

/*
================
UniqueState

What the public tracker knows about one unique reference. Copies lists the
living copies, oldest first; RegionID and SpawnedAtMs are the oldest living
copy's, or the last spawn's while none lives. SpawnedAtMs is zero until the
first spawn since the server started.
================
*/
type UniqueState struct {
	RefObjID    uint32
	Codename    string
	Level       uint8
	RegionID    uint16
	Alive       bool
	SpawnedAtMs int64
	Copies      []UniqueCopy
}

/*
================
markUniqueSpawn
================
*/
func (state *divisionMonsterState) markUniqueSpawn(ref, gid uint32, regionID uint16, nowMs int64) {
	if state.uniqueTimes == nil {
		state.uniqueTimes = map[uint32]*uniqueTimeline{}
	}
	line := state.uniqueTimes[ref]
	if line == nil {
		line = &uniqueTimeline{copies: map[uint32]UniqueCopy{}}
		state.uniqueTimes[ref] = line
	}
	line.copies[gid] = UniqueCopy{RegionID: regionID, SpawnedAtMs: nowMs}
	line.spawnedAtMs = nowMs
	line.regionID = regionID
}

/*
================
markUniqueDeath

Forgets the copy gid names. A gid the timeline never marked (a quest
unique spawned without its announcement) leaves every other copy alone.
The death of one of a pair (unique_pairs.go) is the death of the one unique
the shard was told of, whichever of the two fell.
================
*/
func (state *divisionMonsterState) markUniqueDeath(ref, gid uint32) {
	if member, paired := state.uniquePairs[gid]; paired {
		delete(state.uniquePairs, gid)
		state.forgetUniqueCopy(member.baseRef, member.partner)
		ref = member.baseRef
	}
	state.forgetUniqueCopy(ref, gid)
}

/*
================
forgetUniqueCopy
================
*/
func (state *divisionMonsterState) forgetUniqueCopy(ref, gid uint32) {
	if line := state.uniqueTimes[ref]; line != nil {
		delete(line.copies, gid)
	}
}

/*
================
livingCopies

The timeline's living copies, oldest first (gid breaks ties so the order
is stable).
================
*/
func (line *uniqueTimeline) livingCopies() []UniqueCopy {
	gids := make([]uint32, 0, len(line.copies))
	for gid := range line.copies {
		gids = append(gids, gid)
	}
	sort.Slice(gids, func(i, j int) bool {
		a, b := line.copies[gids[i]], line.copies[gids[j]]
		if a.SpawnedAtMs != b.SpawnedAtMs {
			return a.SpawnedAtMs < b.SpawnedAtMs
		}
		return gids[i] < gids[j]
	})
	out := make([]UniqueCopy, len(gids))
	for i, gid := range gids {
		out[i] = line.copies[gid]
	}
	return out
}

/*
================
UniqueStates

Every announced unique the division's nests can spawn, outside the worlds
that silence their uniques, ordered by reference id, with
its live state. One reference may own several nests (a hive of alternative
locations), and a trigger stage can raise it beside its nest: it is alive
while any copy lives. The announced list itself is the template's and
built once (announcedUniquesLocked); each call copies it and lays the
division's live state over it.
================
*/
func (s *MonsterState) UniqueStates(division string) []UniqueState {
	s.mu.Lock()
	defer s.mu.Unlock()
	announced, at := s.announcedUniquesLocked()
	out := append(make([]UniqueState, 0, len(announced)), announced...)
	if state := s.divs[division]; state != nil {
		out = s.appendEnragedRowsLocked(state, out)
		for ref, line := range state.uniqueTimes {
			index, ok := at[ref]
			if !ok {
				index, ok = enragedRowIndex(out, len(announced), ref)
			}
			if !ok {
				continue
			}
			entry := &out[index]
			entry.Copies = line.livingCopies()
			entry.Alive = len(entry.Copies) > 0
			entry.SpawnedAtMs = line.spawnedAtMs
			if line.regionID != 0 {
				entry.RegionID = line.regionID
			}
			if entry.Alive {
				entry.SpawnedAtMs = entry.Copies[0].SpawnedAtMs
				entry.RegionID = entry.Copies[0].RegionID
			}
		}
	}
	return out
}

/*
================
MonsterState.appendEnragedRowsLocked

Port-only, custom (SRO_SERVER_MISSIONS, F39): an Enraged variant is its
own row, apart from its native unique, once the division has spawned
it; the rows follow the native ones in reference order. The caller
holds s.mu.
================
*/
func (s *MonsterState) appendEnragedRowsLocked(state *divisionMonsterState, out []UniqueState) []UniqueState {
	first := len(out)
	for refID := range state.uniqueTimes {
		ref, ok := s.template.Refs[refID]
		if !ok || ref.EnragedOf == 0 {
			continue
		}
		out = append(out, UniqueState{RefObjID: ref.RefObjID, Codename: ref.Codename, Level: ref.Level})
	}
	sort.Slice(out[first:], func(i, j int) bool { return out[first+i].RefObjID < out[first+j].RefObjID })
	return out
}

/*
================
enragedRowIndex

The index of ref's row among the Enraged rows, which start at first.
================
*/
func enragedRowIndex(out []UniqueState, first int, ref uint32) (int, bool) {
	for i := first; i < len(out); i++ {
		if out[i].RefObjID == ref {
			return i, true
		}
	}
	return 0, false
}

/*
================
MonsterState.announcedUniquesLocked

Every announced unique of the template, one row per reference at its
first nest's region, ordered by reference id, and its index. A nest in
a world that silences its uniques (temple.SilencesUniqueNotices, the
Forgotten World's bands, #5632) is skipped. The
template is immutable, so the walk of every nest (24,742 with the
tomb overlay) runs once instead of on every unique-status tick, where
it was the hook's whole cost (#4587). The caller holds s.mu.
================
*/
func (s *MonsterState) announcedUniquesLocked() ([]UniqueState, map[uint32]int) {
	if s.announcedAt != nil {
		return s.announced, s.announcedAt
	}
	seen := make(map[uint32]bool)
	for _, nest := range s.template.Nests {
		ref, ok := s.template.Refs[nest.RefObjID]
		if !ok || seen[ref.RefObjID] || !monster.NestAnnounces(nest, ref) || temple.SilencesUniqueNotices(nest.WorldCode) {
			continue
		}
		seen[ref.RefObjID] = true
		s.announced = append(s.announced, UniqueState{RefObjID: ref.RefObjID, Codename: ref.Codename, Level: ref.Level, RegionID: nest.RegionID})
	}
	sort.Slice(s.announced, func(i, j int) bool { return s.announced[i].RefObjID < s.announced[j].RefObjID })
	s.announcedAt = make(map[uint32]int, len(s.announced))
	for i, entry := range s.announced {
		s.announcedAt[entry.RefObjID] = i
	}
	return s.announced, s.announcedAt
}

/*
================
MonsterName

The retail display name of any monster reference, unique or not, or "" for
an id the template does not hold; an Enraged variant's carries its build
(EnragedLabel, F39). The template never changes after boot, so no lock
is taken.
================
*/
func (s *MonsterState) MonsterName(refObjID uint32) string {
	ref, ok := s.template.Refs[refObjID]
	if !ok {
		return ""
	}
	return ref.EnragedLabel()
}
