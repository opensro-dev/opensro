/*
===========================================================================

caravanbandit.go - bandits generated around a trade caravan

The retail server's caravan spawn hands its monster factory the vehicle's
position, the bandit reference, its numbered tactics, a random heading and
a 150-unit spawn radius. The actor joins the trader's population like any
other generated monster but belongs to no nest and never respawns; like
every monster it leaves 20 s after its spawn or its last attack
(monsterlifetime.go).

===========================================================================
*/
package simulation

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

// caravanBanditRadius is the native spawn radius around the vehicle.
const caravanBanditRadius = 150

/*
================
BanditTables

The native thief and hunter tables over the whole reference catalog (job
monsters have no nest, so the spawnable set would miss them). Built once;
the template never changes.
================
*/
func (s *MonsterState) BanditTables() *monster.BanditTables {
	s.banditsOnce.Do(func() {
		refs := make([]monster.MonsterRef, 0, len(s.template.Refs))
		for _, ref := range s.template.Refs {
			refs = append(refs, ref)
		}
		s.bandits = monster.NewBanditTables(refs)
	})
	return s.bandits
}

/*
================
CaravanBanditSpawn

The action owner supplies the trader's population, the vehicle position
and every native draw already made: reference, tactics, heading, rarity.
================
*/
type CaravanBanditSpawn struct {
	// EventWave belongs to this single scripted ambush. Ordinary bandits have no wave.
	EventWave  *CaravanRaid
	Division   string
	Population instance.Lease
	Ref        monster.MonsterRef
	Vehicle    Spawn
	// HeadingRadians is the float32 angle the native draws per bandit.
	HeadingRadians float32
	Tactics        monster.SummonTactics
	// Rarity is the low nibble the native rolls: 1 for a 2% champion.
	Rarity uint8
	NowMs  int64
}

/*
================
SpawnCaravanBandit

Place the bandit by the native nest placement around the vehicle (radius
sample, region clamp, collision and ground) and admit it detached from any
nest. Its heading is the truncated angle word, as other generated monsters.
================
*/
func (s *MonsterState) SpawnCaravanBandit(request CaravanBanditSpawn) bool {
	if !FeaturesAt(request.Vehicle.RegionID).CaravanBandits || request.Ref.MaxHP == 0 {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(request.Division, request.Population)
	if state == nil || s.counter >= domain.MaxMonsterGIDCounter {
		return false
	}
	centre := monster.SpawnPoint{
		RefObjID: request.Ref.RefObjID, RegionID: request.Vehicle.RegionID,
		X: request.Vehicle.X, Y: request.Vehicle.Y, Z: request.Vehicle.Z,
	}
	nest := monster.NestRow{
		SpawnPoint: centre, GenerateRadius: caravanBanditRadius, PolicyPinned: true,
		HasRarityOverride: true, RarityOverride: request.Rarity,
	}
	spawn, placement := s.placeNativeSpawn(nest, request.Ref, request.Rarity)
	if placement != spawnPlaced {
		return false
	}
	nest.SpawnPoint = spawn
	nest.NativeTacticsFlags = request.Tactics.NativeFlags
	nest.TargetPolicy = request.Tactics.TargetPolicy
	if request.Tactics.HasControls {
		nest.Controls, nest.HasControls = request.Tactics.Controls, true
		nest.ConditionalSkills = request.Tactics.ConditionalSkills
		nest.SightRange = float64(request.Tactics.Controls.SightRange)
		nest.Aggressive = monster.SightAggressive(request.Tactics.Controls, s.randomWord)
	}
	s.counter++
	actor := monster.Instance{
		Gid: monster.GidBase + s.counter, Ref: request.Ref, Spawn: spawn, NestDetached: true,
		SpawnHeading: uint16(request.HeadingRadians), Nest: nest,
	}
	actor.CurrentHP = actor.EffectiveMaxHP()
	mover := monster.NewSpawnMover(actor, request.NowMs)
	if monster.JobMonsterAggressionFromEnv() {
		// Port-only, not native (#2474): a job monster attacks as soon
		// as it spawns - its mover holds no spawn hold, so the first AI
		// leg can acquire and strike. Off, the native 3 s hold stands.
		mover.BehaviorDeadlineMs = request.NowMs
	}
	mover.Activity = monster.NewActivityCadence(uint32(request.NowMs), s.randomWord())
	if state.movers == nil {
		state.movers = newMoverStorage(nil)
	}
	state.instances.set(actor.Gid, actor)
	state.movers.set(actor.Gid, mover)
	state.behavior.set(actor.Gid, 0)
	state.listRegionGid(spawn.RegionID, actor.Gid)
	// The retail server's monster spawn arms a bandit's timers like any
	// monster's: a thief or hunter leaves 20 s after its spawn or its last attack.
	armLifetimeLocked(state, actor, request.NowMs)
	if request.EventWave != nil {
		request.EventWave.Raiders = append(request.EventWave.Raiders, actor.Gid)
	}
	return true
}

/*
================
VisitJobMonstersInRing

Calls visit on each living Thief or Hunter monster in the 3x3 region ring
around center without reconciling world-wide mover blocks or allocating an
instance slice.
================
*/
func (s *MonsterState) VisitJobMonstersInRing(
	division string,
	lease instance.Lease,
	center uint16,
	nowMs int64,
	visit func(npc monster.Instance, live monster.Pose, targetGID uint32),
) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(division, lease)
	if state == nil || state.movers == nil {
		return
	}
	for _, region := range RegionScopeRing(center) {
		for _, gid := range state.byRegion[region] {
			// The type filter runs on the hot slot's cached verdict,
			// before the instance is filled: the ring holds every monster
			// of nine regions and only a handful are job monsters, so
			// filling each instance - or copying its interned reference
			// out for the type word - was the walk's cost (#4587). A row
			// the hot tier does not hold falls through to lookup, which
			// resolves the cold tier the same way.
			if slot, hot := state.instances.hotSlotOf(gid); hot && !state.instances.hot[slot].jobMonster {
				continue
			}
			npc, exists := state.instances.lookup(gid)
			if !exists || npc.CurrentHP == 0 || !npc.JobMonster() {
				continue
			}
			mover, mExists := state.movers.lookup(gid)
			if !mExists {
				continue
			}
			visit(npc, mover.LivePoseAt(nowMs, nil), mover.TargetGID())
		}
	}
}
