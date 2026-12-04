/*
===========================================================================

monsterstate_lifecycle.go - native hive and nest population lifecycle

===========================================================================
*/
package simulation

import (
	"math"
	"os"
	"strings"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/monster"
)

// EnvBetaUniqueRespawn turns the beta unique respawn window on ("on", "1", "true").
// Port-only, not native (owner decision 2026-10-18): the operator backup
// authored 20-36 minute respawn delays on the world uniques; when on, a
// respawning unique nest draws over 45-90 minutes instead. Off or unset keeps
// the authored row.
const (
	EnvBetaUniqueRespawn    = "SRO_BETA_UNIQUE_RESPAWN"
	betaUniqueRespawnMinSec = 45 * 60
	betaUniqueRespawnMaxSec = 90 * 60
)

// EnvJanganCaveRespawn turns the fast Ch'in Tomb respawn window on ("on", "1", "true").
// Port-only, not native (owner decision 2026-11-07, #2719): the cave's authored
// 6-8 second respawn delays keep it feeling empty against Wing Tribe's 1-3
// seconds; when on, a respawning non-unique cave nest draws over 1-3 seconds
// instead. Unique nests keep their own rule (the beta unique window, else
// their authored row). Nests and drops are unchanged. Off or unset keeps the
// authored row.
const (
	EnvJanganCaveRespawn    = "SRO_JANGAN_CAVE_RESPAWN"
	janganCaveRespawnMinSec = 1
	janganCaveRespawnMaxSec = 3
)

/*
================
BetaUniqueRespawnEnabled
================
*/
func BetaUniqueRespawnEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvBetaUniqueRespawn))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
JanganCaveRespawnEnabled
================
*/
func JanganCaveRespawnEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvJanganCaveRespawn))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
CaveRespawnWindow

The fast cave respawn window as the operator surfaces read it: the
delay range a respawning non-unique Ch'in Tomb nest draws while the
window is on, and whether it is on. #5162 shipped blind because this
state was on no surface - the boot log announced the tomb door but
never the respawn rule the camp's refill depends on - so the first
investigation could only guess at the deployed state.
================
*/
func CaveRespawnWindow() (minSec, maxSec int, on bool) {
	return janganCaveRespawnMinSec, janganCaveRespawnMaxSec, JanganCaveRespawnEnabled()
}

/*
================
janganCaveRegion

The Ch'in Tomb cave regions: the six tomb floors, 0x8002..0x8007
(32770..32775). Donwhang Stone Cave (0x8001) is a different cave and is not
in the owner's plan.
================
*/
func janganCaveRegion(regionID uint16) bool {
	switch regionID {
	case 32770, 32771, 32772, 32773, 32774, 32775:
		return true
	}
	return false
}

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
MonsterState.nestDelay

Port-only, not native (owner decision 2026-10-18): with
SRO_BETA_UNIQUE_RESPAWN on, a respawning unique nest draws its respawn
delay over 45-90 minutes instead of the operator backup's 20-36 minute
rows. Port-only, not native (owner decision 2026-11-07, #2719): with
SRO_JANGAN_CAVE_RESPAWN on, a respawning non-unique nest in the Ch'in
Tomb cave regions draws over 1-3 seconds instead of its authored row
(ISRO-R's live table: 1-2 seconds on Floors 1-2, 1-160 seconds on
Floors 3-4); a unique nest keeps the beta window above or its authored row.
Off or unset keeps the authored row.
================
*/
func (s *MonsterState) nestDelay(nest monster.NestRow, ratePct float32) (uint32, uint32) {
	minSec, maxSec := nest.RespawnDelayMinSec, nest.RespawnDelayMaxSec
	if BetaUniqueRespawnEnabled() && nest.Respawn && s.nestUnique(nest) {
		minSec, maxSec = betaUniqueRespawnMinSec, betaUniqueRespawnMaxSec
	}
	if s.janganCaveWindow(nest) {
		minSec, maxSec = janganCaveRespawnMinSec, janganCaveRespawnMaxSec
	}
	return monster.NestDelay(minSec, maxSec, ratePct, s.randomWord)
}

/*
================
MonsterState.nestUnique
================
*/
func (s *MonsterState) nestUnique(nest monster.NestRow) bool {
	ref, ok := s.template.Refs[nest.RefObjID]
	return ok && monster.NestIsUnique(nest, ref)
}

/*
================
MonsterState.janganCaveWindow

Port-only, not native (#2719): the nest draws SRO_JANGAN_CAVE_RESPAWN's
1-3 second window. The cave window never outranks the unique rule: a
unique's authored 1800-3600 seconds (the tomb guardians, Flame Master and
White Snake rows) must not collapse to 1-3 seconds when both flags are on,
as the deployment enables them.
================
*/
func (s *MonsterState) janganCaveWindow(nest monster.NestRow) bool {
	return nest.Respawn && janganCaveRegion(nest.RegionID) && JanganCaveRespawnEnabled() && !s.nestUnique(nest)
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
	n := &nestRuntime{enabled: !s.templeDormantNest(nest), respawn: nest.Respawn, remaining: nest.InstanceLimit(), vacant: nest.StartVacant,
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

/*
================
caughtUpPhase

The callback phase a unit holds at now had its once-a-second callback
kept running while it was parked: an idle callback only restamps the
phase, one period after the last, so the phase is the last whole
period at or before now. The live callbacks ride a wall-clock tick and
land up to one tick late each; the arithmetic phase is the one an
on-time clock gives (an inference: neither binary shows a full nest's
idle visit doing anything but the restamp).
================
*/
func caughtUpPhase(tickMs, nowMs int64) int64 {
	if nowMs-tickMs < monster.NestHiveTickMs {
		return tickMs
	}
	return tickMs + (nowMs-tickMs)/monster.NestHiveTickMs*monster.NestHiveTickMs
}

/*
================
scheduleNest

Arms a nest outside any hive for its next callback, or parks it when
no callback could place anything (full, disabled or spent). The
ordinary callback advances its phase even on a full nest, and the
first eligible tick after a death depends on that phase, so a parked
nest is not forgotten: its phase is caught up when it is armed again
(caughtUpPhase). Polling every full nest each second was the whole
population step: 2,400 callbacks a tick in a 24,742-nest shard, all
of them restamps (#4587). Every write that can make a nest eligible
again re-arms it here: a death (nestDeath), a structure zone's
removal or new occupant, a temple nest's enable.
================
*/
func (s *MonsterState) scheduleNest(state *divisionMonsterState, index int, nowMs int64) {
	if key := s.template.Nests[index].HiveKey; key != "" {
		s.scheduleHive(state, key, nowMs)
		return
	}
	n := state.nests[index]
	if !n.ordinaryEligible(s.template.Nests[index].InstanceLimit()) {
		n.scheduled, n.parked = 0, true
		return
	}
	if n.parked {
		n.tickMs, n.parked = caughtUpPhase(n.tickMs, nowMs), false
	}
	state.schedule(spawnGroup{nest: index}, &n.scheduled, n.tickMs+monster.NestHiveTickMs)
}

/*
================
scheduleHive

An ordinary hive parks as a nest does (scheduleNest) when no member
could place anything; an overwrite hive keeps its native rule (a full
hive neither ticks nor advances its phase).
================
*/
func (s *MonsterState) scheduleHive(state *divisionMonsterState, key string, nowMs int64) {
	h := state.hives[key]
	limit := s.template.Nests[s.template.HiveNestIndexAt(key, 0)].HiveMaxCount
	if limit == 0 {
		s.scheduleOrdinaryHive(state, key, h, nowMs)
		return
	}
	if limit > 0 && h.live >= limit {
		return
	}
	members := s.template.HiveNestIndexes(key)
	if h.selected >= 0 {
		members = []int{h.selected}
	}
	due, found := int64(math.MaxInt64), false
	for _, index := range members {
		n := state.nests[index]
		if limit == 0 && !n.ordinaryEligible(s.template.Nests[index].InstanceLimit()) {
			continue
		}
		if n.live >= s.template.Nests[index].InstanceLimit() {
			continue
		}
		if next := n.lastMs + int64(n.intervalMs); next < due {
			due, found = next, true
		}
	}
	if found {
		state.schedule(spawnGroup{hive: key}, &h.scheduled, nextHiveTick(h.tickMs, due))
	}
}

/*
================
runDueHiveTicks
================
*/
func (s *MonsterState) runDueHiveTicks(state *divisionMonsterState, nowMs int64) {
	for state.due.Len() > 0 && state.due[0].dueMs <= nowMs {
		tick := state.due.popTick()
		if tick.group.hive != "" {
			h := state.hives[tick.group.hive]
			if h == nil || h.scheduled != tick.dueMs {
				continue
			}
			h.scheduled = 0
			spawns := state.spawns
			if s.template.Nests[s.template.HiveNestIndexAt(tick.group.hive, 0)].HiveMaxCount == 0 {
				s.tickOrdinaryHive(state, tick.group.hive, nowMs)
			} else {
				s.tickOverwriteHive(state, tick.group.hive, nowMs)
			}
			s.visitedFillUnit(state, populationFillKey{hive: tick.group.hive}, spawns, h.scheduled != 0)
			continue
		}
		n := state.nests[tick.group.nest]
		if n == nil || n.scheduled != tick.dueMs {
			continue
		}
		n.scheduled = 0
		spawns := state.spawns
		s.tickNest(state, tick.group.nest, nowMs)
		s.visitedFillUnit(state, populationFillKey{nest: tick.group.nest}, spawns, n.scheduled != 0)
	}
}

/*
================
scheduleOrdinaryHive

The ordinary hive's callback: armed one period after its phase while
any member could place something, parked otherwise.
================
*/
func (s *MonsterState) scheduleOrdinaryHive(state *divisionMonsterState, key string, h *hiveRuntime, nowMs int64) {
	eligible := false
	for index := range s.template.HiveNestIndexSequence(key) {
		if state.nests[index].ordinaryEligible(s.template.Nests[index].InstanceLimit()) {
			eligible = true
			break
		}
	}
	if !eligible {
		h.scheduled, h.parked = 0, true
		return
	}
	if h.parked {
		h.tickMs, h.parked = caughtUpPhase(h.tickMs, nowMs), false
	}
	state.schedule(spawnGroup{hive: key}, &h.scheduled, h.tickMs+monster.NestHiveTickMs)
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
			n := state.nests[index]
			if n.ordinaryEligible(s.template.Nests[index].InstanceLimit()) && n.elapsed(nowMs) {
				s.attemptNestSpawn(state, index, nowMs)
			}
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
		if n.ordinaryEligible(s.template.Nests[index].InstanceLimit()) && n.elapsed(nowMs) {
			s.attemptNestSpawn(state, index, nowMs)
		}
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
	s.counter++
	gid := monster.GidBase + s.counter
	instance := monster.Instance{
		Gid:          gid,
		Ref:          ref,
		Nest:         roll.Nest,
		Spawn:        spawn,
		SpawnHeading: HeadingWordFromRadians(float64(roll.HeadingRadians)),
		Owner:        state.structureOwners[index],
	}
	// INFERENCE: native parameter init draws the variant for every mob,
	// reads it, and this server's draws do not replay the CRT rand stream;
	// only the thief and hunter draw, so ordinary spawn rolls keep their
	// sequence.
	if monster.TradeNpcMonster(ref) {
		instance.TradeVariant = uint8(s.randomWord())
	}
	instance.CurrentHP = instance.EffectiveMaxHP()
	state.instances.set(gid, instance)
	state.indexStructureZone(instance.Ref, nest.EventStructID, gid)
	state.spawns++
	armLifetimeLocked(state, instance, nowMs)
	if instance.Announces() {
		state.uniqueNotices = append(state.uniqueNotices, uniqueNotice(5, ref.RefObjID, ""))
		state.markUniqueSpawn(ref.RefObjID, gid, spawn.RegionID, nowMs)
	}
	if state.movers == nil {
		state.movers = newMoverStorage(nil)
	}
	mover := monster.NewSpawnMover(instance, nowMs)
	mover.Activity = monster.NewActivityCadence(uint32(nowMs), s.randomWord())
	state.movers.set(gid, mover)
	state.behavior.set(gid, 0)
	state.listRegionGid(spawn.RegionID, gid)
	state.gidNests[gid] = index
	s.holdAnchor(state, nest, gid)
	// Native bookkeeping: count the spawn before re-rolling the delay.
	n.live++
	n.lastMs = nowMs
	n.intervalMs, n.reduceMs = s.nestDelay(nest, n.ratePct)
	if roll.Grade()&0xf0 == 0x10 {
		n.partyArmed = false
	}
	// A non-respawning nest spends one of its spawns.
	if !n.respawn && n.remaining > 0 {
		n.remaining--
	}
	return true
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
		state.uniqueNotices = append(state.uniqueNotices, uniqueNotice(6, instance.Ref.RefObjID, "???"))
	}
	if instance.Announces() {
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
	delete(state.gidNests, gid)
	state.removeRegionGid(instance.Spawn.RegionID, gid)
	if attached {
		s.nestDeath(state, index, at.UnixMilli())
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
		state.byRegionGeneration++
		gids[index] = gids[len(gids)-1]
		gids = gids[:len(gids)-1]
		if len(gids) == 0 {
			delete(state.byRegion, regionID)
		} else {
			state.byRegion[regionID] = gids
		}
		return
	}
}

/*
================
listRegionGid

The one way into byRegion: the interest scan's static lists key on
byRegionGeneration.
================
*/
func (state *divisionMonsterState) listRegionGid(regionID uint16, gid uint32) {
	state.byRegionGeneration++
	state.byRegion[regionID] = append(state.byRegion[regionID], gid)
}
