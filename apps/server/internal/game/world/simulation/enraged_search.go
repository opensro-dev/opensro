/*
===========================================================================

enraged_search.go - where an Enraged unique may be placed

Port-only, custom (SRO_SERVER_MISSIONS, owner decision F15). A point is
drawn around an anchor nest and kept only when the real geometry admits
it. The anchors are the request's spawn points when it names some
(owner, 2026-12-13: the native spawn points of the field uniques it
names, Tiger Girl's, Uruchi's..., one anchor per distinct point), else
every open-world nest of an ordinary monster (OpenWorldNests: outdoor
planes only, no cave, no other world, never a unique's nest). With
hunting grounds (owner, 2026-12-21) a ground's codename is drawn first,
uniformly, then one of its nests. Either way
the point is kept only when:

  - its region is an outdoor quest-spawn plane, available (the water
    validator's region table), not a safe zone, and not forbidden ground
    (the town areas the caller passes);
  - the native surface sampler grounds it (WalkableSpawnHeightAt: a
    walkable nav tile or object cell) and it is not inside a closed
    object (the Hwan trial check, when installed);
  - eight points on its leash circle are outdoor, available, not a safe
    zone and not forbidden, so the leash cannot draw the unique into a
    town;
  - the caller's Reachable admits it: players can walk there.

The attempts are bounded by the caller; an attempt is a few table
lookups and at most nine surface samples. Nothing invalid is ever
forced: no attempt admitted means no point.

===========================================================================
*/
package simulation

import (
	"math"
	"slices"

	"opensro.online/server/internal/game/world/monster"
)

const (
	// enragedLeashProbes is how many points of the leash circle a
	// candidate must keep clear.
	enragedLeashProbes = 8
	// enragedAnchorScatter is the scatter around a nest anchor when the
	// nest names no generate radius, in world units (10 per metre).
	enragedAnchorScatter = 100
	// enragedAnchorMerge is how close two nests of the spawn points stand
	// to count as one point (Lord Yarkan's Niya Remains rows): a point
	// with five rows would otherwise be drawn five times as often.
	enragedAnchorMerge = 100
)

/*
================
EnragedSearch
================
*/
type EnragedSearch struct {
	Division   string
	LeashUnits float64
	Attempts   int
	Forbidden  func(monster.Pose) bool
	// Reachable, when set, says whether players can walk to a point.
	Reachable func(Spawn) bool
	// SpawnPoints are the codenames whose native open-world nests anchor
	// the draw (EnragedSpawnPoints); none: every ordinary open-world nest.
	SpawnPoints []string
	// Grounds, when set, anchor the draw instead (owner, 2026-12-21): a
	// ground drawn uniformly, then one of its nests (EnragedGrounds).
	Grounds []EnragedGround
}

/*
================
EnragedGround

One monster's hunting ground in the hunt's fields: the ordinary
codename and its open-world nests there.
================
*/
type EnragedGround struct {
	Codename string
	Nests    []monster.NestRow
}

/*
================
MonsterState.SearchEnraged

One valid point, or false when none of the attempts found one.
================
*/
func (s *MonsterState) SearchEnraged(request EnragedSearch) (Spawn, bool) {
	at, _, ok := s.SearchEnragedGround(request)
	return at, ok
}

/*
================
MonsterState.SearchEnragedGround

SearchEnraged that also names the ground the point was drawn in ("" when
the request names no grounds). Each attempt draws a ground uniformly,
so a monster with many nests is not drawn more often than one with a
single nest.
================
*/
func (s *MonsterState) SearchEnragedGround(request EnragedSearch) (Spawn, string, bool) {
	if len(request.Grounds) > 0 {
		return s.searchEnragedGrounds(request)
	}
	at, ok := s.searchEnragedAnchors(request)
	return at, "", ok
}

/*
================
MonsterState.searchEnragedGrounds

The bounded draw over the request's grounds.
================
*/
func (s *MonsterState) searchEnragedGrounds(request EnragedSearch) (Spawn, string, bool) {
	if request.Attempts <= 0 {
		return Spawn{}, "", false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for range request.Attempts {
		ground := request.Grounds[int(s.randomWord())%len(request.Grounds)]
		if len(ground.Nests) == 0 {
			continue
		}
		nest := ground.Nests[int(s.randomWord())%len(ground.Nests)]
		if point, ok := s.enragedCandidateLocked(nest, request); ok {
			return point, ground.Codename, true
		}
	}
	return Spawn{}, "", false
}

/*
================
MonsterState.searchEnragedAnchors

The bounded draw around the spawn points or every ordinary nest.
================
*/
func (s *MonsterState) searchEnragedAnchors(request EnragedSearch) (Spawn, bool) {
	anchors := s.enragedAnchorList()
	if len(request.SpawnPoints) > 0 {
		anchors = s.EnragedSpawnPoints(request.SpawnPoints)
	}
	if len(anchors) == 0 || request.Attempts <= 0 {
		return Spawn{}, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for range request.Attempts {
		nest := anchors[int(s.randomWord())%len(anchors)]
		point, ok := s.enragedCandidateLocked(nest, request)
		if ok {
			return point, true
		}
	}
	return Spawn{}, false
}

/*
================
MonsterState.enragedAnchorList

The open-world nests, computed once: the template never changes.
================
*/
func (s *MonsterState) enragedAnchorList() []monster.NestRow {
	s.enragedAnchorsOnce.Do(func() {
		s.enragedAnchors = s.OpenWorldNests()
	})
	return s.enragedAnchors
}

/*
================
MonsterState.EnragedGrounds

The hunting grounds inside the regions (owner, 2026-12-21): every
ordinary open-world nest there (enragedAnchorList: no unique, no cave,
no other world), grouped by its monster's codename, codenames sorted so
a draw over them is reproducible. The template never changes; the
caller keeps the answer per field set.
================
*/
func (s *MonsterState) EnragedGrounds(regions map[uint16]bool) []EnragedGround {
	byCodename := map[string][]monster.NestRow{}
	for _, nest := range s.enragedAnchorList() {
		ref, found := s.template.Refs[nest.RefObjID]
		if !found || !regions[nest.RegionID] {
			continue
		}
		byCodename[ref.Codename] = append(byCodename[ref.Codename], nest)
	}
	codenames := make([]string, 0, len(byCodename))
	for codename := range byCodename {
		codenames = append(codenames, codename)
	}
	slices.Sort(codenames)
	grounds := make([]EnragedGround, 0, len(codenames))
	for _, codename := range codenames {
		grounds = append(grounds, EnragedGround{Codename: codename, Nests: byCodename[codename]})
	}
	return grounds
}

/*
================
MonsterState.EnragedSpawnPoints

The native open-world nests of the codenames (a unique's nests
included), one per distinct point: a nest within enragedAnchorMerge of
one already kept in its region is the same point. The template never
changes, so the answer does not either.
================
*/
func (s *MonsterState) EnragedSpawnPoints(codenames []string) []monster.NestRow {
	wanted := make(map[string]bool, len(codenames))
	for _, codename := range codenames {
		wanted[codename] = true
	}
	var points []monster.NestRow
	for _, nest := range s.template.Nests {
		ref, found := s.template.Refs[nest.RefObjID]
		if !found || !wanted[ref.Codename] || ref.EnragedOf != 0 || !FeaturesAt(nest.RegionID).QuestMonsterSpawns ||
			nest.WorldCode != "" && nest.WorldCode != fieldDefaultWorld {
			continue
		}
		if !enragedPointKept(points, nest) {
			points = append(points, nest)
		}
	}
	return points
}

/*
================
enragedPointKept

Whether points already holds a nest at nest's point.
================
*/
func enragedPointKept(points []monster.NestRow, nest monster.NestRow) bool {
	for _, kept := range points {
		if kept.RegionID == nest.RegionID && math.Hypot(kept.X-nest.X, kept.Z-nest.Z) < enragedAnchorMerge {
			return true
		}
	}
	return false
}

/*
================
MonsterState.enragedCandidateLocked

One draw around the nest, grounded and admitted, or false. The caller
holds s.mu.
================
*/
func (s *MonsterState) enragedCandidateLocked(nest monster.NestRow, request EnragedSearch) (Spawn, bool) {
	scatter := nest.GenerateRadius
	if scatter <= 0 {
		scatter = enragedAnchorScatter
	}
	angle := float64(s.randomWord()) / nativeRandomMaximum * nativeCircleRadians
	distance := float64(s.randomWord()) / nativeRandomMaximum * scatter
	point := normalizeGeneratedMonsterSpawn(monster.SpawnPoint{
		RegionID: nest.RegionID, X: nest.X + math.Cos(angle)*distance, Y: nest.Y, Z: nest.Z + math.Sin(angle)*distance,
	})
	if !s.enragedGroundAllowed(point, request.Forbidden) {
		return Spawn{}, false
	}
	grounded, valid := s.resolveSpawnGround(point, nest.Y)
	if !valid {
		return Spawn{}, false
	}
	at := spawnOf(grounded)
	if s.closedObject != nil && s.closedObject(at) {
		return Spawn{}, false
	}
	if !s.enragedLeashClear(grounded, request) {
		return Spawn{}, false
	}
	return at, request.Reachable == nil || request.Reachable(at)
}

/*
================
MonsterState.enragedLeashClear

The leash circle's probe points all stand on allowed ground.
================
*/
func (s *MonsterState) enragedLeashClear(centre monster.SpawnPoint, request EnragedSearch) bool {
	for probe := range enragedLeashProbes {
		angle := float64(probe) / enragedLeashProbes * nativeCircleRadians
		point := normalizeGeneratedMonsterSpawn(monster.SpawnPoint{
			RegionID: centre.RegionID, X: centre.X + math.Cos(angle)*request.LeashUnits, Y: centre.Y,
			Z: centre.Z + math.Sin(angle)*request.LeashUnits,
		})
		if !s.enragedGroundAllowed(point, request.Forbidden) {
			return false
		}
	}
	return true
}

/*
================
MonsterState.enragedGroundAllowed

Outdoor quest-spawn plane, available, no safe zone, not forbidden.
================
*/
func (s *MonsterState) enragedGroundAllowed(point monster.SpawnPoint, forbidden func(monster.Pose) bool) bool {
	if !FeaturesAt(point.RegionID).QuestMonsterSpawns || SafeZoneRegion(point.RegionID) {
		return false
	}
	if s.spawnRegionAvailable != nil && !s.spawnRegionAvailable(point.RegionID) {
		return false
	}
	pose := monster.Pose{RegionID: point.RegionID, X: point.X, Y: point.Y, Z: point.Z}
	return forbidden == nil || !forbidden(pose)
}

/*
================
MonsterState.EnragedVariant

The Enraged reference of a base unique for a build, from the boot's
template.
================
*/
func (s *MonsterState) EnragedVariant(base string, build monster.UniqueBuild) (monster.MonsterRef, bool) {
	for _, ref := range s.template.Refs {
		if ref.EnragedOf != 0 && ref.VariantOf == base && ref.UniqueBuild == build {
			return ref, true
		}
	}
	return monster.MonsterRef{}, false
}

/*
================
MonsterState.EnragedScaling

The scaling the boot built the variants with; nil when it built none.
================
*/
func (s *MonsterState) EnragedScaling() *monster.EnragedScaling {
	return s.template.EnragedScaling
}

/*
================
MonsterState.EnragedSummonModel

The native child a raised Enraged summon wears the model of (F40.1).
================
*/
func (s *MonsterState) EnragedSummonModel(raised uint32) (uint32, bool) {
	return s.template.EnragedSummonModel(raised)
}
