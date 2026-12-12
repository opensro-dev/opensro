/*
===========================================================================

enraged_search.go - where an Enraged unique may be placed

Port-only, custom (SRO_SERVER_MISSIONS, owner decision F15). A point is
drawn around an open-world nest of an ordinary monster (OpenWorldNests:
outdoor planes only, no cave, no other world, never a unique's nest) and
kept only when the real geometry admits it:

  - its region is an outdoor quest-spawn plane, available (the water
    validator's region table), not a safe zone, and not forbidden ground
    (the town areas the caller passes);
  - the native surface sampler grounds it (WalkableSpawnHeightAt: a
    walkable nav tile or object cell) and it is not inside a closed
    object (the Hwan trial check, when installed);
  - eight points on its leash circle are outdoor, available, not a safe
    zone and not forbidden, so the leash cannot draw the unique into a
    town.

The attempts are bounded by the caller; an attempt is a few table
lookups and at most nine surface samples. Nothing invalid is ever
forced: no attempt admitted means no point.

===========================================================================
*/
package simulation

import (
	"math"

	"opensro.online/server/internal/game/world/monster"
)

const (
	// enragedLeashProbes is how many points of the leash circle a
	// candidate must keep clear.
	enragedLeashProbes = 8
	// enragedAnchorScatter is the scatter around a nest anchor when the
	// nest names no generate radius, in world units (10 per metre).
	enragedAnchorScatter = 100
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
}

/*
================
MonsterState.SearchEnraged

One valid point, or false when none of the attempts found one.
================
*/
func (s *MonsterState) SearchEnraged(request EnragedSearch) (Spawn, bool) {
	anchors := s.enragedAnchorList()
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
	return at, true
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
