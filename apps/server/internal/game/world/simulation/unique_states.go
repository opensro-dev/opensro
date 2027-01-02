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

	"opensro.online/server/internal/domain"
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

A pair's two copies (unique_pairs.go) file under their species. paired says
that the unique is told as those two (settlePair), pairAtMs when they
spawned.
================
*/
type uniqueTimeline struct {
	copies      map[uint32]UniqueCopy
	spawnedAtMs int64
	regionID    uint16
	paired      bool
	pairAtMs    int64
}

// uniqueSpawn is one unique that just entered the world: the reference it
// stands as, and where and when.
type uniqueSpawn struct {
	refObjID uint32
	gid      uint32
	regionID uint16
	atMs     int64
}

/*
================
UniqueCopy

One living copy of a unique: the reference it stands as (one of a pair has
its own), where it stands and when it spawned.
================
*/
type UniqueCopy struct {
	RefObjID    uint32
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

Versions is the STR and the INT copy of the last spawn when that was a pair,
the dead one included, and nil for a normal unique. CopyRefs names the
species' two copies whatever spawned last, nil for one without.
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
	Versions    []UniqueVersion
	CopyRefs    []uint32
}

/*
================
UniqueVersion

One half of the pair a unique last spawned as. SpawnedAtMs is the pair's
spawn: a kill of the same copy from before it belongs to an earlier pair.
================
*/
type UniqueVersion struct {
	RefObjID    uint32
	Alive       bool
	SpawnedAtMs int64
}

/*
================
UniqueState.LastKill

The kill the unique's own row shows, out of the newest kill of each
reference: the latest of the normal unique and its two copies.
================
*/
func (u *UniqueState) LastKill(newest map[uint32]domain.UniqueKill) (domain.UniqueKill, bool) {
	kill, found := newest[u.RefObjID]
	for _, copyRef := range u.CopyRefs {
		if other, ok := newest[copyRef]; ok && (!found || other.Seq > kill.Seq) {
			kill, found = other, true
		}
	}
	return kill, found
}

/*
================
UniqueVersion.LastKill

The kill that ended this copy, if one did.
================
*/
func (v *UniqueVersion) LastKill(newest map[uint32]domain.UniqueKill) (domain.UniqueKill, bool) {
	kill, found := newest[v.RefObjID]
	if !found || v.Alive || kill.AtMs < v.SpawnedAtMs {
		return domain.UniqueKill{}, false
	}
	return kill, true
}

/*
================
markUniqueSpawn

Files the spawn under ref, which is the species' for one of a pair.
================
*/
func (state *divisionMonsterState) markUniqueSpawn(ref uint32, spawn uniqueSpawn) {
	if state.uniqueTimes == nil {
		state.uniqueTimes = map[uint32]*uniqueTimeline{}
	}
	line := state.uniqueTimes[ref]
	if line == nil {
		line = &uniqueTimeline{copies: map[uint32]UniqueCopy{}}
		state.uniqueTimes[ref] = line
	}
	line.copies[spawn.gid] = UniqueCopy{RefObjID: spawn.refObjID, RegionID: spawn.regionID, SpawnedAtMs: spawn.atMs}
	line.spawnedAtMs = spawn.atMs
	line.regionID = spawn.regionID
	if spawn.refObjID != ref {
		line.pairAtMs = spawn.atMs
	}
	line.settlePair(ref)
}

/*
================
settlePair

Tells the unique as its STR and INT copy while either stands, also beside a
normal one that an event or a game master raised, and as the normal unique
once only that is left. With nothing standing the last answer holds: it says
who fell.
================
*/
func (line *uniqueTimeline) settlePair(ref uint32) {
	if len(line.copies) == 0 {
		return
	}
	line.paired = false
	for _, standing := range line.copies {
		line.paired = line.paired || standing.RefObjID != ref
	}
}

/*
================
markUniqueDeath

Forgets the copy gid names. A gid the timeline never marked (a quest
unique spawned without its announcement) leaves every other copy alone. One
of a pair (unique_pairs.go) is filed under its species.
================
*/
func (state *divisionMonsterState) markUniqueDeath(ref, gid uint32) {
	if member, paired := state.uniquePairs[gid]; paired {
		delete(state.uniquePairs, gid)
		ref = member.baseRef
	}
	if line := state.uniqueTimes[ref]; line != nil {
		delete(line.copies, gid)
		line.settlePair(ref)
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
versions

The two halves of the pair this unique is told as, in copyRefs' order, or
nil for a normal one.
================
*/
func (line *uniqueTimeline) versions(copyRefs []uint32) []UniqueVersion {
	if !line.paired {
		return nil
	}
	living := make(map[uint32]bool, len(line.copies))
	for _, standing := range line.copies {
		living[standing.RefObjID] = true
	}
	out := make([]UniqueVersion, len(copyRefs))
	for i, ref := range copyRefs {
		out[i] = UniqueVersion{RefObjID: ref, Alive: living[ref], SpawnedAtMs: line.pairAtMs}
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
			entry.Versions = line.versions(entry.CopyRefs)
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
		entry := UniqueState{RefObjID: ref.RefObjID, Codename: ref.Codename, Level: ref.Level, RegionID: nest.RegionID}
		if copies, ok := s.pairCopies[ref.RefObjID]; ok {
			entry.CopyRefs = copies[:]
		}
		s.announced = append(s.announced, entry)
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

/*
================
UniqueBuildLabel

"STR" or "INT" for a build-locked copy's reference, else "". No lock, as in
MonsterName.
================
*/
func (s *MonsterState) UniqueBuildLabel(refObjID uint32) string {
	return s.template.Refs[refObjID].UniqueBuild.Label()
}
