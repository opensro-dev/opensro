/*
===========================================================================

gmmonster.go - GM /LOADMONSTER: monsters created at the GM's position

The retail server's summon command (the SpecialCommand LOADMONSTER
case) creates count instances of one monster reference at the GM's own
position, each with a random heading, through the ordinary world factory. They are ordinary monsters: production AI, aggro, attacks, damage
and death. Like script-created monsters they have no respawning nest.

===========================================================================
*/
package simulation

import (
	"opensro.online/server/internal/domain"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

// The retail server clamps the requested count to 1..250.
const gmMonsterMaxCount = 250

// gmNestPlacementTries bounds a nest-radius spawn's draws per monster: a
// draw the placement refuses (a wall, a clipped edge) is drawn again, as a
// nest's next hatch would, but never forever.
const gmNestPlacementTries = 4

/*
================
GMMonsterSpawn

The action owner supplies residency and the GM's live pose under division
authority.
================
*/
type GMMonsterSpawn struct {
	Division   string
	Population instance.Lease
	RefObjID   uint32
	Count      uint8
	Type       uint8
	Position   Spawn
	// Port-only, not native: event encounters target the solo entrant.
	Arena      bool
	ArenaLevel uint8
	// Port-only: non-immediate spawns retain their native proximity acquisition.
	ArenaPassive bool
	// NestRadius, when set, makes the spawn behave as a nest of that radius
	// (port-only, not native: the Battle Arena's Score spots, #3910). Each
	// instance draws its own point inside it with the native nest
	// placement and keeps it as its containment radius, as a
	// _RefGameWorldNPC row's radius would; zero is the GM's single point.
	NestRadius float64
	NowMs      int64
}

/*
================
GMSpawnRarity

The retail server resolves the requested type byte against the reference's own type
(+0x89): a unique (3) or type-8 reference keeps its own; otherwise a
requested normal (0), champion (1), giant (4) or 7 is kept and any other
value falls back to the reference's type.
================
*/
func GMSpawnRarity(requested, referenceType uint8) uint8 {
	requested &= 0x0f
	own := referenceType & 0x0f
	if monster.RarityIsUnique(own) {
		return own
	}
	switch requested {
	case 0, 1, 4, 7:
		return requested
	}
	return own
}

/*
================
SpawnGMMonsters

Returns how many monsters were created; zero refuses the command. Every
instance shares the GM's point; only its heading is drawn, as rand()/32767
of a full turn in radians, passed as a float to the world
factory like the nest path's heading.

INFERENCE: SpawnHeading is the wire word, which the client decodes as
degrees * 65535 / 360 (the inverse of its client serializer CNavigationDeadreckon_WriteMovementPayloadToStream). The
server's own spawn-record writer was not traced, so a native quirk there is
not ruled out; this takes the nest path's radians -> word conversion so the
client sees the drawn direction.
================
*/
func (s *MonsterState) SpawnGMMonsters(request GMMonsterSpawn) int {
	return len(s.SpawnGMMonstersTracked(request))
}

/*
================
SpawnGMMonstersTracked

The same command path, returning the created gids so a caller that must act
on the spawns (/ZOE kills them immediately) can name them.
================
*/
func (s *MonsterState) SpawnGMMonstersTracked(request GMMonsterSpawn) []uint32 {
	count := int(request.Count)
	if count < 1 {
		count = 1
	}
	if count > gmMonsterMaxCount {
		count = gmMonsterMaxCount
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	ref, ok := s.template.Refs[request.RefObjID]
	// The job war's Behemoth spawns only through its controller
	// (jobwar_actor.go): a GM copy would share its immunity and group.
	if !ok || ref.MaxHP == 0 || ref.EventActor {
		return nil
	}
	state := s.populationForLease(request.Division, request.Population)
	if state == nil {
		return nil
	}
	center := request.Position
	spawn := normalizeGeneratedMonsterSpawn(monster.SpawnPoint{
		RefObjID: ref.RefObjID, RegionID: center.RegionID, X: center.X, Y: center.Y, Z: center.Z,
	})
	spawn, valid := s.resolveSpawnGround(spawn, center.Y)
	if !valid {
		return nil
	}
	if request.Arena && request.ArenaLevel > ref.Level {
		ref = monster.RaiseArenaLevel(ref, request.ArenaLevel)
	}
	rarity := GMSpawnRarity(request.Type, ref.MonsterType)
	if request.Arena && (request.Type == 0x14 || request.Type == 6 && ref.MonsterType == 0) {
		// Port-only: survival may request elites; native GM grade resolution stays unchanged.
		rarity = request.Type
	}
	created := make([]uint32, 0, count)
	for attempt := 0; len(created) < count && attempt < count*gmNestPlacementTries; attempt++ {
		if s.counter >= domain.MaxMonsterGIDCounter {
			break
		}
		at := spawn
		if request.NestRadius > 0 {
			placed, how := s.placeNativeSpawn(monster.NestRow{SpawnPoint: spawn, Radius: request.NestRadius,
				GenerateRadius: request.NestRadius}, ref, rarity)
			if how != spawnPlaced {
				continue
			}
			at = placed
		}
		angle := float64(float32(float64(float32(float64(s.randomWord())/nativeRandomMaximum)) * nativeCircleRadians))
		s.counter++
		actor := monster.Instance{
			Gid: monster.GidBase + s.counter, Ref: ref, Spawn: at, NestDetached: true, GMSpawned: true, Arena: request.Arena,
			SpawnHeading: HeadingWordFromRadians(angle),
			Nest: monster.NestRow{
				SpawnPoint: spawn, PolicyPinned: true, HasRarityOverride: true, RarityOverride: rarity,
				Radius: request.NestRadius, GenerateRadius: request.NestRadius,
			},
		}
		actor.CurrentHP = actor.EffectiveMaxHP()
		if tactics, found := monster.ResolveSummonTactics(ref, 0, s.random); found {
			actor.Nest.NativeTacticsFlags = tactics.NativeFlags
			actor.Nest.TargetPolicy = tactics.TargetPolicy
			if tactics.HasControls {
				actor.Nest.Controls, actor.Nest.HasControls = tactics.Controls, true
				actor.Nest.ConditionalSkills = tactics.ConditionalSkills
				actor.Nest.SightRange = float64(tactics.Controls.SightRange)
				actor.Nest.Aggressive = monster.SightAggressive(tactics.Controls, s.randomWord)
			}
		}
		if request.Arena {
			actor.Arena = true
			actor.Nest.TargetPolicy = 2
			// Keep native sight/aggression for the other 70%; passive must not disable proximity aggro.
			if !request.ArenaPassive {
				actor.Nest.Aggressive = true
				actor.Nest.SightRange = 640
				actor.Nest.Controls.AggressType = 0
				actor.Nest.Controls.SightRange = 640
			}
		}
		mover := monster.NewSpawnMover(actor, request.NowMs)
		mover.Activity = monster.NewActivityCadence(uint32(request.NowMs), s.randomWord())
		if state.movers == nil {
			state.movers = newMoverStorage(nil)
		}
		state.instances.set(actor.Gid, actor)
		state.movers.set(actor.Gid, mover)
		state.behavior.set(actor.Gid, 0)
		state.listRegionGid(at.RegionID, actor.Gid)
		created = append(created, actor.Gid)
		// The retail spawn arms every spawned monster's timers, a GM's included.
		armLifetimeLocked(state, actor, request.NowMs)
	}
	return created
}

/*
================
DespawnGMMonster

Port-only: removes one tracked GM spawn silently - no death, no loot,
no credit; the caller's event simply ends (an EventBot hider at round
end, #3536). The interest pass tells nearby clients the object left,
as it does for any population exit. False when no such live monster.
================
*/
func (s *MonsterState) DespawnGMMonster(division string, gid uint32) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	state, slot := s.locateObject(division, gid)
	if state == nil {
		return false
	}
	row := state.instances.slotValue(gid, &slot)
	if !row.GMSpawned {
		return false
	}
	s.removeInstanceLocked(state, gid, row)
	return true
}

/*
================
RecallArenaMonster

At the solo arena hunt, bring a stray outside the player's interest
blocks back to the player's ground. Keep its GID, health and kill credit.
================
*/
func (s *MonsterState) RecallArenaMonster(division string, lease instance.Lease, gid uint32, at Spawn, now int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(division, lease)
	if state == nil || state.movers == nil {
		return
	}
	actor := state.instances.get(gid)
	if !actor.Arena || !actor.GMSpawned || actor.CurrentHP == 0 || actor.Spawn.RegionID != at.RegionID {
		return
	}
	live := state.movers.get(gid).LivePoseAt(now, nil)
	if worldgeom.InterestVisible(worldgeom.RegionXZ{RegionID: at.RegionID, X: at.X, Z: at.Z}, monsterPoseRegionXZ(live)) {
		return
	}
	dest, ok := s.resolveSpawnGround(monster.SpawnPoint{RefObjID: actor.Ref.RefObjID, RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z}, at.Y)
	if !ok || dest.RegionID != at.RegionID {
		return
	}
	actor.Spawn = dest
	actor.Nest.SpawnPoint = dest
	mover := monster.NewSpawnMover(actor, now)
	mover.Activity = monster.NewActivityCadence(uint32(now), s.randomWord())
	state.instances.set(gid, actor)
	state.movers.set(gid, mover)
	state.behavior.set(gid, 0)
}
