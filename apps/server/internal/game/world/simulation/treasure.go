/*
===========================================================================

treasure.go - the Treasure Rush chests in the monster population

Port-only, custom (SRO_SERVER_MISSIONS, Treasure Rush). The event places
a chest (monster/treasure_chest.go) at a point it chose and reads back
what became of it. This file owns, under the population lock:

  - the spawn: a nest-detached, never-acting actor at the exact point,
    never GM-made and never announced;
  - the silent removal: an expiry or a cancellation takes a standing
    chest out with no death, no settlement and no reward, and refuses a
    corpse, so a destruction that landed first stays one (one critical
    section, no window between the HP test and the removal);
  - the fate record: destroyed (noted where the corpse is settled),
    removed, or vanished, kept until the event forgets it.

The chest's own rules - one damage per hit, no status - are applied
where every hit lands (monsterstate_impact.go, monsterstate_abnormal.go).

===========================================================================
*/
package simulation

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

// treasureHitDamage is what one hit takes from a chest, whatever its
// formula said (owner, Treasure Rush).
const treasureHitDamage = 1

/*
================
TreasureSpawn

One placement. At is the exact point (already validated by the search).
================
*/
type TreasureSpawn struct {
	Division   string
	Population instance.Lease
	RefObjID   uint32
	At         Spawn
	NowMs      int64
}

/*
================
TreasureFate

What became of one placed chest.
================
*/
type TreasureFate struct {
	Known       bool
	Alive       bool
	Destroyed   bool
	Removed     bool
	SpawnedAtMs int64
	EndedAtMs   int64
}

/*
================
treasureRecord

The record of one placed chest, kept on MonsterState by gid (gids are
unique across every population): a retired corpse leaves its
population, its fate must not.
================
*/
type treasureRecord struct {
	division    string
	spawnedAtMs int64
	destroyedMs int64
	removedMs   int64
	removed     bool
}

/*
================
MonsterState.SpawnTreasure

Places the chest at the point, or refuses (false) when the reference is
not a chest, the population is gone, or the point does not ground.
================
*/
func (s *MonsterState) SpawnTreasure(request TreasureSpawn) (uint32, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ref, ok := s.template.Refs[request.RefObjID]
	if !ok || ref.TreasureChest == monster.TreasureNone || ref.MaxHP == 0 {
		return 0, false
	}
	state := s.populationForLease(request.Division, request.Population)
	if state == nil || s.counter >= domain.MaxMonsterGIDCounter {
		return 0, false
	}
	at := request.At
	spawn, valid := s.resolveSpawnGround(normalizeGeneratedMonsterSpawn(monster.SpawnPoint{
		RefObjID: ref.RefObjID, RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z,
	}), at.Y)
	if !valid {
		return 0, false
	}
	s.counter++
	actor := monster.Instance{
		Gid: monster.GidBase + s.counter, Ref: ref, Spawn: spawn, NestDetached: true,
		SpawnHeading: HeadingWordFromRadians(float64(s.randomWord()) / nativeRandomMaximum * nativeCircleRadians),
		Nest:         monster.NestRow{SpawnPoint: spawn, PolicyPinned: true},
	}
	actor.CurrentHP = actor.EffectiveMaxHP()
	mover := monster.NewSpawnMover(actor, request.NowMs)
	mover.Activity = monster.NewActivityCadence(uint32(request.NowMs), s.randomWord())
	if state.movers == nil {
		state.movers = newMoverStorage(nil)
	}
	state.instances.set(actor.Gid, actor)
	state.movers.set(actor.Gid, mover)
	state.behavior.set(actor.Gid, 0)
	state.listRegionGid(spawn.RegionID, actor.Gid)
	if s.treasures == nil {
		s.treasures = map[uint32]*treasureRecord{}
	}
	s.treasures[actor.Gid] = &treasureRecord{division: request.Division, spawnedAtMs: request.NowMs}
	return actor.Gid, true
}

/*
================
MonsterState.RemoveTreasure

Takes a standing chest out of the world, silently. A corpse is refused
(false): its destruction was processed first and stays one. The HP test
and the removal share one lock, so no hit can land between them.
================
*/
func (s *MonsterState) RemoveTreasure(division string, gid uint32) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	record := s.treasures[gid]
	if record == nil || record.division != division || record.removed {
		return false
	}
	state, slot := s.locateObject(division, gid)
	if state == nil {
		return false
	}
	row := state.instances.slotValue(gid, &slot)
	if row.CurrentHP == 0 {
		return false
	}
	s.removeEnragedActorLocked(state, gid, row)
	record.removed, record.removedMs = true, s.nowMillis()
	return true
}

/*
================
MonsterState.TreasureFate

Alive while the chest stands with HP; destroyed once its corpse was
settled; removed once RemoveTreasure took it; otherwise it left the
world some other way (vanished).
================
*/
func (s *MonsterState) TreasureFate(division string, gid uint32) TreasureFate {
	s.mu.Lock()
	defer s.mu.Unlock()
	record := s.treasures[gid]
	if record == nil || record.division != division {
		return TreasureFate{}
	}
	fate := TreasureFate{Known: true, SpawnedAtMs: record.spawnedAtMs}
	switch {
	case record.destroyedMs != 0:
		fate.Destroyed, fate.EndedAtMs = true, record.destroyedMs
	case record.removed:
		fate.Removed, fate.EndedAtMs = true, record.removedMs
	default:
		row, exists := s.populationForObject(division, gid).instances.lookup(gid)
		fate.Alive = exists && row.CurrentHP > 0
	}
	return fate
}

/*
================
MonsterState.ForgetTreasure
================
*/
func (s *MonsterState) ForgetTreasure(division string, gid uint32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if record := s.treasures[gid]; record != nil && record.division == division {
		delete(s.treasures, gid)
	}
}

/*
================
MonsterState.noteTreasureDeathLocked

The fatal hit's hook, beside the corpse settlement. The caller holds
s.mu.
================
*/
func (s *MonsterState) noteTreasureDeathLocked(gid uint32, nowMs int64) {
	if record := s.treasures[gid]; record != nil && record.destroyedMs == 0 && !record.removed {
		record.destroyedMs = nowMs
	}
}

/*
================
MonsterState.TreasureLook

The look of a chest reference (monster.TreasureLook); false for any
other reference.
================
*/
func (s *MonsterState) TreasureLook(refObjID uint32) (monster.TreasureLook, bool) {
	return s.template.TreasureLook(refObjID)
}

/*
================
MonsterState.TreasureChestRef

The chest reference of a rarity, from the boot's template; false when
the boot built none.
================
*/
func (s *MonsterState) TreasureChestRef(rarity monster.TreasureRarity) (monster.MonsterRef, bool) {
	ref, ok := s.template.Refs[monster.TreasureChestRefID(rarity)]
	return ref, ok && ref.TreasureChest == rarity
}

/*
================
MonsterState.TreasurePoint

Admits one drawn point by the population's own spawn rules, as the
Enraged search does (enraged_search.go): an outdoor quest-spawn plane,
available, not a safe zone, not forbidden, and grounded by the native
surface sampler nearest authored Y. The caller adds the chest's own
rules (water, decks, closed objects, zones, spacing).
================
*/
func (s *MonsterState) TreasurePoint(at Spawn, forbidden func(monster.Pose) bool) (Spawn, bool) {
	point := normalizeGeneratedMonsterSpawn(monster.SpawnPoint{RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z})
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.enragedGroundAllowed(point, forbidden) {
		return Spawn{}, false
	}
	grounded, valid := s.resolveSpawnGround(point, at.Y)
	if !valid {
		return Spawn{}, false
	}
	return spawnOf(grounded), true
}
