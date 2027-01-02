/*
===========================================================================

enraged.go - the Enraged uniques in the monster population

Port-only, custom (SRO_SERVER_MISSIONS, Enraged Unique Hunt). The event
places an Enraged variant (monster/enraged.go) at a point it chose, and
reads back what became of it. This file owns, under the population lock:

  - the spawn: a nest-detached actor at the exact point, announced once
    by the native appear notice with its build and its region's native
    name (F37), and tracked under its own reference, apart from its
    native unique (F39); never GM-made, so the native kill path pays the
    Unique Kill History, the achievements (under the base), the Devil's
    Spirit honor, the seals, the seal pity and the Magic POP tickets;
  - the silent removal: an expiry or a cancellation takes a living unique
    out with no death, no kill notice and no reward, and refuses a corpse,
    so a death that landed first stays a kill (one critical section, no
    window between the HP test and the removal);
  - the fate record: killed (noted where the corpse is settled), removed,
    or vanished, kept until the event forgets it;
  - the leash record the AI step reads (enraged_leash.go).

===========================================================================
*/
package simulation

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
EnragedSpawn

One placement. At is the exact point (already validated by the search);
the leash fields drive enraged_leash.go (ReturnAttempts walk windows of
ReturnMs, then the emergency teleport); LifetimeMs is the event's
lifetime from this spawn, past which no teleport runs (the expiry wins).
Aura is the looping effect the spawn row carries (zero SkillID: none).
Its token is the caller's, from the cast token counter the live
broadcast uses.
================
*/
type EnragedSpawn struct {
	Division       string
	Population     instance.Lease
	RefObjID       uint32
	At             Spawn
	LeashUnits     float64
	ReturnMs       int64
	ReturnAttempts int
	LifetimeMs     int64
	Aura           monster.AttachedSkill
	// ZoneName is the native name of the point's region (textzonename)
	// the appearance notice carries; never a coordinate.
	ZoneName string
	// Forbidden is the ground the leash keeps the unique off beside the
	// safe-zone regions (the town areas); nil adds none.
	Forbidden func(monster.Pose) bool
	NowMs     int64
}

/*
================
EnragedFate

What became of one placed Enraged unique.
================
*/
type EnragedFate struct {
	Known       bool
	Alive       bool
	Killed      bool
	Removed     bool
	SpawnedAtMs int64
	EndedAtMs   int64
}

/*
================
enragedRecord

The record of one placed Enraged unique: its home and leash, its return
episode, and its end. Kept on MonsterState by gid (gids are unique
across every population), not on the population: a retired corpse
leaves its population, its fate must not.
================
*/
type enragedRecord struct {
	division        string
	home            monster.SpawnPoint
	leashUnits      float64
	returnMs        int64
	attempts        int
	forbidden       func(monster.Pose) bool
	returning       bool
	returnStartedMs int64
	nextPlanMs      int64
	teleports       int
	spawnedAtMs     int64
	expiresAtMs     int64
	killedAtMs      int64
	removedAtMs     int64
	removed         bool
	// ledger is the hit-time damage by entry (enraged_ledger.go).
	ledger map[EnragedEntry]*EnragedTally
}

/*
================
MonsterState.SpawnEnraged

Places the variant at the point, or refuses (false) when the reference is
not an Enraged variant, the population is gone, or the point does not
ground.
================
*/
func (s *MonsterState) SpawnEnraged(request EnragedSpawn) (uint32, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ref, ok := s.template.Refs[request.RefObjID]
	if !ok || ref.EnragedOf == 0 || ref.MaxHP == 0 {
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
	if request.Aura.SkillID != 0 && request.Aura.Token != 0 {
		actor.LinkedEffects = actor.LinkedEffects.With(request.Aura)
	}
	actor.CurrentHP = actor.EffectiveMaxHP()
	mover := monster.NewSpawnMover(actor, request.NowMs)
	mover.Activity = monster.NewActivityCadence(uint32(request.NowMs), s.randomWord())
	if state.movers == nil {
		state.movers = newMoverStorage(nil)
	}
	state.instances.set(actor.Gid, actor)
	state.noteEnragedLive(actor, s.EnragedScaling())
	state.movers.set(actor.Gid, mover)
	state.behavior.set(actor.Gid, 0)
	state.listRegionGid(spawn.RegionID, actor.Gid)
	armLifetimeLocked(state, actor, request.NowMs)
	if actor.Announces() {
		state.uniqueNotices = append(state.uniqueNotices, enragedAppearNotice(ref.RefObjID, ref.UniqueBuild, request.ZoneName))
		state.markUniqueSpawn(ref.RefObjID, uniqueSpawn{refObjID: ref.RefObjID, gid: actor.Gid, regionID: spawn.RegionID, atMs: request.NowMs})
	}
	if s.enraged == nil {
		s.enraged = map[uint32]*enragedRecord{}
	}
	record := &enragedRecord{division: request.Division, home: spawn, leashUnits: request.LeashUnits, returnMs: request.ReturnMs,
		attempts: request.ReturnAttempts, forbidden: request.Forbidden, spawnedAtMs: request.NowMs}
	if request.LifetimeMs > 0 {
		record.expiresAtMs = request.NowMs + request.LifetimeMs
	}
	s.enraged[actor.Gid] = record
	return actor.Gid, true
}

/*
================
MonsterState.RemoveEnraged

Takes a living Enraged unique out of the world, silently, with its
living summons (F40.1) and its pending summon wave. A corpse is refused
(false): its death was processed first and stays a kill, and its
summons stand on as natively. The HP test and the removals share one
lock, so no hit can land between them; nothing removed here is a kill
(no corpse, no reward, no notice).
================
*/
func (s *MonsterState) RemoveEnraged(division string, gid uint32) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	record := s.enraged[gid]
	if record == nil || record.division != division {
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
	s.removeSilentlyLocked(state, gid, row)
	record.removed, record.removedAtMs, record.returning = true, s.nowMillis(), false
	return true
}

/*
================
MonsterState.removeSilentlyLocked

One unique, its living summons and its pending summon wave, out of the
population with no death. The caller holds s.mu.
================
*/
func (s *MonsterState) removeSilentlyLocked(state *divisionMonsterState, gid uint32, row monster.Instance) {
	s.removeEnragedSummonsLocked(state, gid)
	delete(state.pendingSummons, gid)
	s.removeEnragedActorLocked(state, gid, row)
}

/*
================
MonsterState.removeEnragedActorLocked

One actor out of the population with no death: no corpse, no settlement,
no notice. The caller holds s.mu.
================
*/
func (s *MonsterState) removeEnragedActorLocked(state *divisionMonsterState, gid uint32, row monster.Instance) {
	s.removeInstanceLocked(state, gid, row)
	delete(state.lifetimes, gid)
	delete(state.uniqueDeaths, gid)
	delete(state.uniqueKillers, gid)
	delete(state.sightQuiet, gid)
}

/*
================
MonsterState.removeEnragedSummonsLocked

F40.1: the living children an Enraged parent summoned leave with it at
its expiry or its cancellation, silently, as it does. Ownership is the
child's SummonerGID in the parent's own population: gids are never
reused, so another unique's summons, in this division or another, are
never touched. Children never sleep while their summoner lives
(actorDormancy), so the hot rows hold them all. A parent killed normally never comes here: its children
stay, as natively. The caller holds s.mu.
================
*/
func (s *MonsterState) removeEnragedSummonsLocked(state *divisionMonsterState, parent uint32) {
	var children []uint32
	for gid, row := range state.instances.hotRows() {
		if row.summonerGID == parent {
			children = append(children, gid)
		}
	}
	for _, gid := range children {
		row, ok := state.instances.lookup(gid)
		if !ok || row.CurrentHP == 0 {
			continue
		}
		delete(state.pendingSummons, gid)
		s.removeEnragedActorLocked(state, gid, row)
	}
}

/*
================
MonsterState.EnragedFate

Alive while the actor stands with HP; killed once its corpse was settled;
removed once RemoveEnraged took it; otherwise it left the world some
other way (vanished: Removed false, Killed false, Alive false).
================
*/
func (s *MonsterState) EnragedFate(division string, gid uint32) EnragedFate {
	s.mu.Lock()
	defer s.mu.Unlock()
	record := s.enraged[gid]
	if record == nil || record.division != division {
		return EnragedFate{}
	}
	fate := EnragedFate{Known: true, SpawnedAtMs: record.spawnedAtMs}
	switch {
	case record.killedAtMs != 0:
		fate.Killed, fate.EndedAtMs = true, record.killedAtMs
	case record.removed:
		fate.Removed, fate.EndedAtMs = true, record.removedAtMs
	default:
		row, exists := s.populationForObject(division, gid).instances.lookup(gid)
		fate.Alive = exists && row.CurrentHP > 0
	}
	return fate
}

/*
================
MonsterState.ForgetEnraged
================
*/
func (s *MonsterState) ForgetEnraged(division string, gid uint32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if record := s.enraged[gid]; record != nil && record.division == division {
		delete(s.enraged, gid)
	}
}

/*
================
MonsterState.EnragedReturning

Whether the Enraged unique walks home under its leash: it takes no
damage, no status and no new target (F16.1).
================
*/
func (s *MonsterState) EnragedReturning(division string, gid uint32) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.enragedReturningLocked(gid)
}

/*
================
MonsterState.enragedReturningLocked

The caller holds s.mu.
================
*/
func (s *MonsterState) enragedReturningLocked(gid uint32) bool {
	record := s.enraged[gid]
	return record != nil && record.returning
}

/*
================
MonsterState.noteEnragedDeathLocked

The fatal hit's hook, beside the corpse settlement: the unique died (its
native kill path runs). The caller holds s.mu.
================
*/
func (s *MonsterState) noteEnragedDeathLocked(gid uint32, nowMs int64) {
	if record := s.enraged[gid]; record != nil && record.killedAtMs == 0 && !record.removed {
		record.killedAtMs, record.returning = nowMs, false
	}
}

/*
================
spawnOf
================
*/
func spawnOf(point monster.SpawnPoint) Spawn {
	return Spawn{RegionID: point.RegionID, X: point.X, Y: point.Y, Z: point.Z}
}

/*
================
MonsterState.enragedUntouchableLocked

Whether the population refuses this actor's damage and statuses: an
Enraged unique on its walk home (F16.1). The caller holds s.mu.
================
*/
func (s *MonsterState) enragedUntouchableLocked(gid uint32) bool {
	return s.enraged != nil && s.enragedReturningLocked(gid)
}
