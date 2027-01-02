/*
===========================================================================

monsterstate_lifecycle.go - native hive and nest population lifecycle

===========================================================================
*/
package simulation

import (
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/monster"
)

// Native nest population lifecycle. Each world's hive owns one timer
// entry per nest; the nest owns the party-monster flag.
//
//	hive callback: runs the hive's mode at most once per 1000 ms.
//	ordinary hive: every enabled nest whose interval elapsed and whose
//	live count is below its authored maximum gets one spawn attempt.
//	overwrite hive (an authored overwrite maximum above zero): while
//	the shared live count is below the limit, only the selected
//	alternate nest, or else each member in hive order, gets one
//	attempt until full.
//	spawn success: live+1, last=now, the interval is re-rolled and a
//	party grade clears the nest's party-monster flag. A clipped
//	creation halves the interval; any other failure retries on the
//	next callback.
//	death: a nest dying from full restarts its timer (last=now); an
//	overwrite hive dying from full picks the next location and
//	restarts every member; then live-1.
//	world init: last=0, interval rolled, enabled and respawn from
//	the authored flags, remaining=the authored maximum.
//
// World creation initializes every nest timer. Only elapsed hive callbacks
// create monsters; observing a region never fast-forwards or retries spawns.

// nestRuntime is one nest's hive timer entry plus its party flag.
/*
================
nestRuntime
================
*/
type nestRuntime struct {
	lastMs     int64   // +00 last spawn or restart
	intervalMs uint32  // +04 after the spawn-speed reduction
	live       int     // +08
	ratePct    float32 // +0C spawn-speed increase percent (hive density)
	reduceMs   uint32  // +10
	enabled    bool    // +14 !btFlag
	respawn    bool    // +18 btRespawn
	remaining  int     // +1C spawns left for a non-respawning nest
	recovering bool    // a cleared ordinary camp can refill in pairs under the cave window
	partyArmed bool    // the nest's party-monster flag
	// tickMs is the hive callback phase of a nest outside an overwrite hive.
	tickMs    int64
	scheduled int64
	// parked: no callback is armed because none could place anything
	// (scheduleNest); tickMs is caught up when one is armed again.
	parked bool
	// vacant and occupant are a fortress structure zone's stored occupant
	// (SetStructureOccupant): a vacant zone spawns nothing, and a nonzero
	// occupant replaces the nest's authored reference.
	vacant   bool
	occupant uint32
	// heldBy is the released unique that still holds the nest
	// (SRO_UNIQUE_HOLDS_NEST, unique_nest_hold.go); noHolder otherwise.
	heldBy uint32
	// openingSlots counts a sanctum keeper nest's authored slots still
	// to place for the current open window. They retry on each callback,
	// separately from deaths, which use the respawn timer
	// (sanctum_keeper.go, #3787).
	openingSlots int
}

/*
================
bool
================
*/
func (n *nestRuntime) elapsed(nowMs int64) bool {
	return nowMs >= n.lastMs+int64(n.intervalMs)
}

// ordinaryEligible is the native eligibility test without its timer.
/*
================
bool
================
*/
func (n *nestRuntime) ordinaryEligible(limit int) bool {
	return n.enabled && (n.respawn || n.remaining > 0) && n.live < limit
}

// hiveRuntime is an overwrite hive's +28 callback tick, +30 live count and
// +3C selected nest (-1 for none).
/*
================
hiveRuntime
================
*/
type hiveRuntime struct {
	density   monster.HiveDensity
	ratePct   float32
	tickMs    int64
	live      int
	selected  int
	scheduled int64
	// parked: an ordinary hive with no eligible member arms no callback
	// (scheduleHive); tickMs is caught up when one is armed again.
	parked bool
}

// spawnGroup is one hive callback: an overwrite hive, or a single nest.
/*
================
spawnGroup
================
*/
type spawnGroup struct {
	hive string
	nest int
}

/*
================
spawnTick
================
*/
type spawnTick struct {
	dueMs int64
	group spawnGroup
}

type spawnQueue []spawnTick

/*
================
int
================
*/
func (q spawnQueue) Len() int { return len(q) }

/*
================
bool
================
*/
func (q spawnQueue) Less(i, j int) bool {
	if q[i].dueMs != q[j].dueMs {
		return q[i].dueMs < q[j].dueMs
	}
	if q[i].group.hive != q[j].group.hive {
		return q[i].group.hive < q[j].group.hive
	}
	return q[i].group.nest < q[j].group.nest
}

/*
================
Swap
================
*/
func (q spawnQueue) Swap(i, j int) { q[i], q[j] = q[j], q[i] }

/*
================
Push
================
*/
func (q *spawnQueue) Push(value any) {
	*q = append(*q, value.(spawnTick))
}

/*
================
any
================
*/
func (q *spawnQueue) Pop() any {
	old := *q
	last := old[len(old)-1]
	*q = old[:len(old)-1]
	return last
}

// SetTimeSource replaces the population clock. Composition should install it
// before listeners start; tests use it to drive respawn deterministically.
/*
================
time
================
*/
func (s *MonsterState) SetTimeSource(clock func() time.Time) {
	if clock == nil {
		panic("simulation: nil monster time source")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.clock = clock
}

// SetRandomSource replaces the population PRNG. Every population draw is
// projected into the VC CRT rand() domain; it is always called under s.mu.
/*
================
float64
================
*/
func (s *MonsterState) SetRandomSource(random func() float64) {
	if random == nil {
		panic("simulation: nil monster random source")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.random = random
}

/*
================
int64
================
*/
func (s *MonsterState) nowMillis() int64 {
	return s.clock().UnixMilli()
}

/*
================
uint32
================
*/
func (s *MonsterState) randomWord() uint32 {
	return monster.SummonRandomWord(s.random())
}

// nextHiveTick is the first hive callback at or after dueMs; callbacks run
// once per NestHiveTickMs from the previous one.
/*
================
nextHiveTick
================
*/
func nextHiveTick(tickMs, dueMs int64) int64 {
	next := tickMs + monster.NestHiveTickMs
	if dueMs > next {
		steps := (dueMs - tickMs + monster.NestHiveTickMs - 1) / monster.NestHiveTickMs
		next = tickMs + steps*monster.NestHiveTickMs
	}
	return next
}

// schedule keeps one live queue entry per group: the earliest. A popped entry
// whose time no longer matches the group's is stale and skipped.
/*
================
schedule
================
*/
func (state *divisionMonsterState) schedule(group spawnGroup, scheduled *int64, dueMs int64) {
	if *scheduled != 0 && *scheduled <= dueMs {
		return
	}
	*scheduled = dueMs
	state.due.pushTick(spawnTick{dueMs: dueMs, group: group})
}

/*
================
newNestRuntime
================
*/
func (s *MonsterState) newNestRuntime(index int) *nestRuntime {
	nest := s.template.Nests[index]
	// A population-evidence nest of authored spawn kind 1 starts armed:
	// the hatch reads its live spawn-kind byte, which the nest row's kind
	// fills at creation, and a hatched party monster clears it. The
	// cap-110 families carry their own kind on the same field without
	// population evidence; that kind's spawn-time meaning stays with
	// its own slices, so it never arms here.
	n := &nestRuntime{enabled: !s.templeDormantNest(nest) && !nest.SanctumKeeper, respawn: nest.Respawn, remaining: nest.InstanceLimit(), vacant: nest.StartVacant,
		partyArmed: nest.RetailEvidence && nest.SpawnType == 1}
	n.intervalMs, n.reduceMs = s.nestDelay(nest, n.ratePct)
	return n
}

/*
================
materializeNest
================
*/
func (s *MonsterState) materializeNest(state *divisionMonsterState, index int, nowMs int64) {
	if _, ok := state.nests[index]; ok {
		return
	}
	n := s.newNestRuntime(index)
	state.nests[index] = n
	s.scheduleNest(state, index, nowMs)
	// A hive member is visited as its hive, which materializeHive awaits; a
	// vacant structure site has nothing to fill.
	if s.template.Nests[index].HiveKey == "" && !n.vacant {
		state.awaitFill(populationFillKey{nest: index}, n.scheduled, nowMs)
	}
}

/*
================
materializeHive
================
*/
func (s *MonsterState) materializeHive(state *divisionMonsterState, key string, nowMs int64) {
	if _, ok := state.hives[key]; ok {
		return
	}
	members := s.template.HiveNestIndexes(key)
	h := &hiveRuntime{selected: -1}
	state.hives[key] = h
	for _, index := range members {
		state.nests[index] = s.newNestRuntime(index)
	}
	s.scheduleHive(state, key, nowMs)
	state.awaitFill(populationFillKey{hive: key}, h.scheduled, nowMs)
}

/*
================
populationFillKey

One callback unit of the boot fill: a hive, or a nest outside any hive.
================
*/
type populationFillKey struct {
	hive string
	nest int
}

/*
================
divisionMonsterState.awaitFill

A unit joins the fill only when its first visit is due within the next
native nest tick. One with nothing to place is never scheduled (0), and
one first due later (a long spawn timer: uniques wait tens of minutes)
places nothing while the world loads, so neither holds readiness.
================
*/
func (state *divisionMonsterState) awaitFill(key populationFillKey, dueMs, nowMs int64) {
	if dueMs == 0 || dueMs > nowMs+monster.NestHiveTickMs {
		return
	}
	if state.fillPending == nil {
		state.fillPending = make(map[populationFillKey]struct{})
	}
	state.fillPending[key] = struct{}{}
}

/*
================
divisionMonsterState.visitedFill

A callback visit ended. It settles its unit when it placed nothing, or
when the unit was not rescheduled (a full overwrite hive, or one with no
eligible member, is not visited again and has nothing left to fill).
================
*/
func (state *divisionMonsterState) visitedFill(key populationFillKey, spawnsBefore uint64, rescheduled bool) {
	if state.spawns == spawnsBefore || !rescheduled {
		delete(state.fillPending, key)
	}
}

/*
================
MonsterState.visitedFillUnit

visitedFill, except that a unit with a member in the cave window settles
at its first visit that places a monster. Port-only, not native: the boot
fill is the first placement, not the steady respawn. A 1-3 second timer
elapses again by the next once-a-second visit whenever the tick runs
late, so an ordinary tomb hive placed something at nearly every visit
until every member was full, and admission waited for the whole tomb
(about 40 s against 2 s with the flag off). The boot visit already placed
every member whose timer elapsed (the hive's spawn states start at
last hatch 0); later visits are respawn pacing. Every other unit keeps
the native rule.
================
*/
func (s *MonsterState) visitedFillUnit(state *divisionMonsterState, key populationFillKey, spawnsBefore uint64, rescheduled bool) {
	if _, pending := state.fillPending[key]; pending && state.spawns != spawnsBefore && s.caveWindowUnit(key) {
		delete(state.fillPending, key)
		return
	}
	state.visitedFill(key, spawnsBefore, rescheduled)
}

/*
================
MonsterState.caveWindowUnit

A nest, or a hive with a member, that draws the cave window.
================
*/
func (s *MonsterState) caveWindowUnit(key populationFillKey) bool {
	if key.hive == "" {
		return s.janganCaveWindow(s.template.Nests[key.nest])
	}
	for _, index := range s.template.HiveNestIndexes(key.hive) {
		if s.janganCaveWindow(s.template.Nests[index]) {
			return true
		}
	}
	return false
}

// The native ordinary hive visits members in the same authored order
// as overwrite hives. A single callback phase owns every member's
// admission.
/*
================
tickOrdinaryHive
================
*/
func (s *MonsterState) tickOrdinaryHive(state *divisionMonsterState, key string, nowMs int64) {
	h := state.hives[key]
	if nowMs-h.tickMs >= monster.NestHiveTickMs {
		h.tickMs = nowMs
		for index := range s.template.HiveNestIndexSequence(key) {
			s.tickOrdinaryNest(state, index, nowMs)
		}
	}
	s.scheduleHive(state, key, nowMs)
}

// tickNest is the ordinary-hive tick for one nest.
/*
================
tickNest
================
*/
func (s *MonsterState) tickNest(state *divisionMonsterState, index int, nowMs int64) {
	n := state.nests[index]
	if nowMs-n.tickMs >= monster.NestHiveTickMs {
		n.tickMs = nowMs
		s.tickOrdinaryNest(state, index, nowMs)
	}
	s.scheduleNest(state, index, nowMs)
}

// tickOverwriteHive ticks an overwrite hive.
/*
================
tickOverwriteHive
================
*/
func (s *MonsterState) tickOverwriteHive(state *divisionMonsterState, key string, nowMs int64) {
	h := state.hives[key]
	members := s.template.HiveNestIndexes(key)
	limit := s.template.Nests[members[0]].HiveMaxCount
	// Native: a full hive neither ticks nor advances its callback phase.
	if h.live < limit && nowMs-h.tickMs >= monster.NestHiveTickMs {
		h.tickMs = nowMs
		members = s.hiveMembers(state, members, h.selected, nowMs)
		for _, index := range members {
			n := state.nests[index]
			if n.elapsed(nowMs) && n.live < s.template.Nests[index].InstanceLimit() &&
				s.attemptNestSpawn(state, index, nowMs) {
				h.live++
			}
			if h.live >= limit {
				break
			}
		}
	}
	s.scheduleHive(state, key, nowMs)
}

type spawnPlacement uint8

const (
	spawnPlaced spawnPlacement = iota
	// spawnPlacementRejected: creation returned zero; retry next callback.
	spawnPlacementRejected
	// spawnPlacementClipped: the native clipped flag; the interval halves.
	spawnPlacementClipped
)

// attemptNestSpawn is one native spawn attempt for a materialized nest.
/*
================
bool
================
*/
func (s *MonsterState) attemptNestSpawn(state *divisionMonsterState, index int, nowMs int64) bool {
	n := state.nests[index]
	if n.vacant {
		return false
	}
	nest := s.template.Nests[index]
	if n.occupant != 0 {
		nest.RefObjID = n.occupant
	}
	// Port-only (SRO_STR_INT_UNIQUES): a copy never spawns on a point another
	// living copy of the species already holds.
	if s.anchorHeld(state, nest) {
		return false
	}
	// Port-only (SRO_STR_INT_UNIQUES=pairs): the last pair's other copy makes
	// way, and this spawn may be a unique's two copies again (unique_pairs.go).
	if !s.clearLeftoverCopy(state, nest) {
		return false
	}
	pair, paired := s.planUniquePair(state, index, nest)
	if paired {
		nest.RefObjID = pair.hereRef
	}
	ref := s.template.Refs[nest.RefObjID]
	roll := monster.RollNativeSpawn(ref, nest, n.partyArmed, s.randomWord)
	// The replace table applies in a normal world only (the v1.188 nest
	// spawn tests the world first): the open world's nests, never an
	// instance's.
	if s.replacements != nil && (nest.WorldCode == "" || nest.WorldCode == fieldDefaultWorld) {
		if replaced, next, ok := monster.ApplySpawnReplacement(roll, s.replacements(nowMs)); ok {
			ref, roll = replaced, next
		}
	}
	// The nest disarms on the grade it rolled; a world without party
	// monsters creates that grade without its party nibble (party_strip.go).
	rolled := roll.Grade()
	if nest.PartyStripped {
		roll.Nest.RarityOverride = monster.StripPartyGrade(rolled)
	}
	spawn, placement := s.placeNativeSpawn(nest, ref, roll.Grade())
	switch placement {
	case spawnPlacementClipped:
		n.intervalMs = monster.HalvedNestInterval(n.intervalMs)
		n.lastMs = nowMs
		return false
	case spawnPlacementRejected:
		return false
	}
	if s.counter >= domain.MaxMonsterGIDCounter {
		return false
	}
	hatched := nestHatch{index: index, nest: nest, ref: ref, roll: roll, spawn: spawn, baseRef: ref.RefObjID}
	if paired {
		hatched.baseRef = pair.baseRef
	}
	gid := s.hatchNest(state, hatched, nowMs)
	if rolled&0xf0 == 0x10 {
		n.partyArmed = false
	}
	if paired {
		s.hatchPairPartner(state, pair, gid, nowMs)
	}
	return true
}

// nestHatch is one monster a nest is about to place. baseRef is the
// reference its appearance is told as and the tracker files it under: its
// own, except for a unique pair, whose second copy (partner) has no
// appearance notice of its own (unique_pairs.go).
type nestHatch struct {
	index   int
	nest    monster.NestRow
	ref     monster.MonsterRef
	roll    monster.NativeSpawnRoll
	spawn   monster.SpawnPoint
	baseRef uint32
	partner bool
}

/*
================
hatchNest

Puts the placed monster into the world and books it on its nest. Returns
its gid; the caller has checked that one is left.
================
*/
func (s *MonsterState) hatchNest(state *divisionMonsterState, hatch nestHatch, nowMs int64) uint32 {
	index, nest, ref, spawn := hatch.index, hatch.nest, hatch.ref, hatch.spawn
	n := state.nests[index]
	s.counter++
	gid := monster.GidBase + s.counter
	instance := monster.Instance{
		Gid:          gid,
		Ref:          ref,
		Nest:         hatch.roll.Nest,
		Spawn:        spawn,
		SpawnHeading: HeadingWordFromRadians(float64(hatch.roll.HeadingRadians)),
		Owner:        state.structureOwners[index],
	}
	// Only Uniques need provenance. Ordinary monsters must still round-trip through dormant storage.
	instance.NaturalUnique = instance.IsUnique()
	// INFERENCE: native parameter init draws the variant for every mob,
	// reads it, and this server's draws do not replay the CRT rand stream;
	// only the thief and hunter draw, so ordinary spawn rolls keep their
	// sequence.
	if monster.TradeNpcMonster(ref) {
		instance.TradeVariant = uint8(s.randomWord())
	}
	instance.CurrentHP = instance.EffectiveMaxHP()
	if ref.TypeID4 == structureKindGodGate && ref.Structure && state.openTempleZones[nest.EventStructID] {
		instance.StructureState = templeGateOpen
	}
	state.instances.set(gid, instance)
	state.indexStructureZone(instance.Ref, nest.EventStructID, gid)
	state.spawns++
	armLifetimeLocked(state, instance, nowMs)
	if instance.Announces() {
		if !hatch.partner {
			state.uniqueNotices = append(state.uniqueNotices, uniqueNotice(uniqueNoticeAppear, hatch.baseRef, ""))
		}
		state.markUniqueSpawn(hatch.baseRef, uniqueSpawn{refObjID: ref.RefObjID, gid: gid, regionID: spawn.RegionID, atMs: nowMs})
	}
	if state.movers == nil {
		state.movers = newMoverStorage(nil)
	}
	mover := monster.NewSpawnMover(instance, nowMs)
	mover.Activity = monster.NewActivityCadence(uint32(nowMs), s.randomWord())
	state.movers.set(gid, mover)
	if !s.deferBootAI(state, &instance) {
		state.behavior.set(gid, 0)
	}
	state.listRegionGid(spawn.RegionID, gid)
	state.gidNests[gid] = index
	if nest.SanctumKeeper {
		if state.sanctumKeeperRoots == nil {
			state.sanctumKeeperRoots = map[int][]uint32{}
		}
		state.sanctumKeeperRoots[index] = append(state.sanctumKeeperRoots[index], gid)
	}
	s.holdAnchor(state, nest, gid)
	// Native bookkeeping: count the spawn before re-rolling the delay.
	n.live++
	n.lastMs = nowMs
	n.intervalMs, n.reduceMs = s.nestDelay(nest, n.ratePct)
	// A non-respawning nest spends one of its spawns.
	if !n.respawn && n.remaining > 0 {
		n.remaining--
	}
	return gid
}

// placeNativeSpawn is the native spawn position stage: a banded
// random offset from the float32 centre, the navmesh move test from
// the centre admits the candidate, and a
// blocked candidate falls back to the centre for promoted grades.
/*
================
placeNativeSpawn
================
*/
func (s *MonsterState) placeNativeSpawn(nest monster.NestRow, ref monster.MonsterRef, grade uint8) (monster.SpawnPoint, spawnPlacement) {
	centre := nest.SpawnPoint
	candidate := centre
	// The authored centre is grounded at its authored height. An admitted
	// candidate keeps the height its walk from the centre came to rest at:
	// The native spawn uses the move test's written position, so a
	// only stand where walking reaches (never a bridge parapet above a gorge
	// that nearest-height arbitration from the nest's Y would pick).
	surfaceY := nest.Y
	cx, cz := float32(nest.X), float32(nest.Z)
	x, z, moved := monster.NativeSpawnPosition(cx, cz, float32(nest.GenerateRadius), s.randomWord)
	// A zero-length move test returns zero.
	if moved && (x != cx || z != cz) {
		candidate = normalizeGeneratedMonsterSpawn(monster.SpawnPoint{
			RefObjID: nest.RefObjID,
			RegionID: nest.RegionID,
			X:        float64(x),
			Y:        nest.Y,
			Z:        float64(z),
		})
		admitted := ClampGeneratedSpawnRegion(spawnPointFrame(centre), spawnPointFrame(candidate), s.spawnRegionAvailable)
		candidate.RegionID, candidate.X, candidate.Y, candidate.Z = admitted.RegionID, admitted.X, admitted.Y, admitted.Z
		if s.collide != nil {
			move := s.collide(spawnPointFrame(centre), spawnPointFrame(candidate))
			result := move.Result
			if result&monster.NavResultBlocked != 0 {
				if !monster.SpawnCollisionFallsBackToCentre(ref, grade) {
					return monster.SpawnPoint{}, spawnPlacementRejected
				}
				candidate = centre
			}
			if result&monster.NavResultClipped != 0 {
				return monster.SpawnPoint{}, spawnPlacementClipped
			}
			if result == 0 {
				surfaceY = move.Rest.Y
			}
		}
	}
	grounded, ok := s.resolveSpawnGround(candidate, surfaceY)
	if !ok {
		return monster.SpawnPoint{}, spawnPlacementRejected
	}
	return grounded, spawnPlaced
}

/*
================
spawnPointFrame
================
*/
func spawnPointFrame(point monster.SpawnPoint) Spawn {
	return Spawn{RegionID: point.RegionID, X: point.X, Y: point.Y, Z: point.Z}
}

// Defeat removes one live monster and runs the native nest death
// path. A later spawn receives a new gid and a freshly generated
// position, matching entity lifecycle rather than resurrecting a stale wire
// identity. Non-population/dev gids are not accepted.
/*
================
bool
================
*/
func (s *MonsterState) Defeat(divisionID string, gid uint32, at time.Time) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	state := s.populationForObject(divisionID, gid)
	index, attached := state.gidNests[gid]
	instance, exists := state.instances.lookup(gid)
	if !exists || !attached && !instance.NestDetached && instance.SummonerGID == 0 {
		return false
	}
	if !instance.Arena && instance.Announces() && !state.uniqueDeaths[gid] {
		state.uniqueNotices = append(state.uniqueNotices, uniqueNotice(uniqueNoticeDeath, instance.Ref.RefObjID, "???"))
	}
	if instance.Announces() {
		state.freePairPartnerNest(gid)
		state.markUniqueDeath(instance.Ref.RefObjID, gid)
	}
	delete(state.uniqueDeaths, gid)
	delete(state.uniqueKillers, gid)
	delete(state.lifetimes, gid)
	if instance.SiegeGuildID != 0 {
		// A summoned siege object left the world: its stored row's
		// owner releases the row (TakeSiegeObjectExits).
		s.siegeExits = append(s.siegeExits, SiegeObjectExit{Division: divisionID, GID: gid})
	}
	state.instances.remove(gid)
	s.releaseAnchorHeldBy(state, gid)
	state.forgetDormant(gid)
	delete(state.contributions, gid)
	state.releaseApproachActor(gid)
	state.movers.remove(gid)
	state.behavior.remove(gid)
	delete(state.aiTimers, gid)
	delete(state.sightQuiet, gid)
	delete(state.gidNests, gid)
	state.removeRegionGid(instance.Spawn.RegionID, gid)
	if attached {
		s.nestDeath(state, index, at.UnixMilli())
	}
	if instance.NestDetached {
		s.releaseHeldNest(state, gid, at.UnixMilli())
	}
	if s.tombChain != nil {
		s.tombChain.onInstanceDefeated(s, state, gid, at.UnixMilli())
	}
	return true
}

// pendingRefills counts materialized groups waiting for a hive callback.
/*
================
int
================
*/
func (state *divisionMonsterState) pendingRefills() int {
	pending := 0
	for _, n := range state.nests {
		if n.scheduled != 0 {
			pending++
		}
	}
	for _, h := range state.hives {
		if h.scheduled != 0 {
			pending++
		}
	}
	return pending
}

/*
================
removeRegionGid
================
*/
func (state *divisionMonsterState) removeRegionGid(regionID uint16, gid uint32) {
	gids := state.byRegion[regionID]
	for index, candidate := range gids {
		if candidate != gid {
			continue
		}
		state.dropRegionStatics(regionID)
		gids[index] = gids[len(gids)-1]
		gids = gids[:len(gids)-1]
		if len(gids) == 0 {
			delete(state.byRegion, regionID)
		} else {
			state.byRegion[regionID] = gids
		}
		state.forgetListing(regionID, gid)
		return
	}
}

/*
================
listRegionGid

The one way into byRegion: the interest scan's static rows are dropped
per region on its listing changes (monster_statics.go).
================
*/
func (state *divisionMonsterState) listRegionGid(regionID uint16, gid uint32) {
	state.dropRegionStatics(regionID)
	state.noteListing(regionID, gid)
	state.byRegion[regionID] = append(state.byRegion[regionID], gid)
}
