/*
===========================================================================

loadmonster.go - where the trigger action's created monster lands

One native spawn of the v1.188 trigger action that creates a monster at a
user (LOAD_MONSTER, trigger-load-monster-v1188.md): the monster lands on
the factory's 300-unit banded ring around its anchor player, faces a turn
of its own, and the spawn routine resolves both endpoints and line-checks
the walk between them. A blocked walk keeps a monster whose rarity or
reference class falls back on the anchor; everything else is not spawned.
The pillar trigger and the trigger action share this, so the rule lives
once.

===========================================================================
*/
package simulation

import "opensro.online/server/internal/game/world/monster"

// loadMonsterRadius is the action's spawn radius in world units, its
// minimum distance 0 (trigger-load-monster-v1188.md).
const loadMonsterRadius = 300.0

/*
================
SpawnLoadMonster

One LOAD_MONSTER monster around the request's anchor Position. The
distance is the factory's three-band ring on 300 (FactoryRing: 70 of 101
rolls land in 200..300, 20 in 100..200, 11 in 0..100; the fraction is
uniform inside the band) and the landing angle is uniform, with the
facing a separate uniform turn rolled first. The placement then goes
through loadMonsterLanding.

The caller rolls the action's own chance before this (one roll per action
run, never per monster), and sets HasRarity/Rarity from the action's
parameter. The ring resolves on the anchor's own plane, so the plane
table's outdoor-only inference for a quest guardian's radius sample does
not apply here (PlaneFeatures.QuestMonsterSpawns; native resolves the
anchor and the point in the same world navmesh).
================
*/
func (s *MonsterState) SpawnLoadMonster(request QuestMonsterSpawn) (uint32, bool) {
	request.Ring = FactoryRing(loadMonsterRadius)
	request.LoadMonsterPlacement = true
	return s.spawnQuestMonsterGID(request)
}

/*
================
loadMonsterLanding

The trigger action's spawn routine, in its native order. Both the anchor
and the sampled point must resolve on the ground: either failure spawns
nothing, whatever the rarity. Only then the walk from the anchor to the
point is tested; a blocked walk keeps a monster on the anchor when
monster.SpawnCollisionFallsBackToCentre admits it (any nonzero rarity, or
the rarity-0 references of the admitted classes), and otherwise it is not
spawned. A nil ground or line test admits every point (tests and a shard
without navigation data).

The point is resolved for its own region, so a cave anchor keeps its
dungeon coordinates; the sampler never crosses a plane.
================
*/
func (s *MonsterState) loadMonsterLanding(anchor, point monster.SpawnPoint, ref monster.MonsterRef, rarity uint8) (monster.SpawnPoint, bool) {
	groundedAnchor, ok := s.resolveSpawnGround(anchor, anchor.Y)
	if !ok {
		return monster.SpawnPoint{}, false
	}
	groundedPoint, ok := s.resolveSpawnGround(point, anchor.Y)
	if !ok {
		return monster.SpawnPoint{}, false
	}
	if s.collide == nil {
		return groundedPoint, true
	}
	move := s.collide(spawnPointFrame(anchor), spawnPointFrame(groundedPoint))
	if move.Result&monster.NavResultBlocked == 0 {
		return groundedPoint, true
	}
	if !monster.SpawnCollisionFallsBackToCentre(ref, rarity) {
		return monster.SpawnPoint{}, false
	}
	return groundedAnchor, true
}
