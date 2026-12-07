/*
===========================================================================

jobwar_actor.go - spawn, walk, present and floor the job war Behemoth

Port-only, not native (SRO_JOB_WAR, off by default; monster/jobwar.go).
The Behemoth is a non-respawning, nest-detached monster actor: it never
sleeps (tryDormant needs a respawning nest), the monster AI never steps it
(its reference is an event actor), and only the job war tick moves it, one
scripted segment at a time, through the ordinary mover commit. Its first
sight is a transport spawn (COS band 2) owned by nobody, with the trader
hold, so the client's transport rules decide who may attack it.

Every debit of the Behemoth (hit, status, periodic) goes through
jobWarSwitches.debit: the damage percent, the attacking group's scale,
the immunity after a load and the HP floor. The group is counted twice:
the scale counts every distinct account that struck inside the window
(no floor: scaling is not a reward, alts cannot farm it), the heaps count
(JobWarAttackers, the run's Heaps + n - 1) only the accounts whose damage
inside the window reaches the contribution floor.

===========================================================================
*/

package simulation

import (
	"fmt"
	"math"
	"sync"
	"sync/atomic"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

// JobWarOwnerName is the name the transport row shows above the Behemoth.
const JobWarOwnerName = "Caravan"

// JobWarHPFloor is the HP no hit or periodic debit takes the Behemoth below.
const JobWarHPFloor = 1

const (
	// jobWarBand is the transport band of the COS type word.
	jobWarBand = 2
	// jobWarAttackerWindowMs is the default group window.
	jobWarAttackerWindowMs = 30000
	// jobWarPermille is the contribution floor's denominator.
	jobWarPermille = 1000
	// jobWarSpeedMin and jobWarSpeedMax bound a spawn's walking speed:
	// 35 crosses the Donwhang - Hotan road (about 40,000 units) in
	// about 19 minutes.
	jobWarSpeedMin = 10
	jobWarSpeedMax = 200
	// jobWarArrivedUnits is how close counts as at the goal.
	jobWarArrivedUnits = 3
	// jobWarStunLevel ranks the load's stun record above any a hit
	// could leave (the abnormal engine refreshes a slot only for a higher
	// level).
	jobWarStunLevel = 0xFFFF
	// jobWarMinLegUnits is the least progress a leg must make: a planner
	// that cannot start one returns a leg shorter than this.
	jobWarMinLegUnits = 5
)

// JobWarLog is the job war's tagged logger (field feature=jobwar).
var JobWarLog = log.WithField("feature", "jobwar")

/*
================
jobWarAttacker

The group key: the attacker's account, or its gid when the account is
unknown.
================
*/
type jobWarAttacker struct {
	account string
	gid     uint32
}

/*
================
jobWarHit

One credited debit inside the group window: its weight is the strike's
damage after the damage percent, before the group scale and the floor.
================
*/
type jobWarHit struct {
	attacker jobWarAttacker
	atMs     int64
	weight   uint32
}

/*
================
jobWarSwitches

The job war's runtime state, owned by MonsterState: the area admission,
the share of damage the Behemoth takes, its immunity after a load, its
attacking group and the division each spawned Behemoth lives in. Every
debit of the Behemoth reads it (debit). Lock order: MonsterState.mu,
then mu.
================
*/
type jobWarSwitches struct {
	// area admits the Behemoth as an area-skill victim (AreaCandidatesInPopulation).
	area atomic.Bool
	// damagePct is the share of every debit taken, in percent; 0 is all.
	damagePct atomic.Uint32
	// immune turns every debit to nothing: the cooldown after a load.
	immune atomic.Bool
	// windowMs is how long a hit keeps its source in the group
	// (0: jobWarAttackerWindowMs).
	windowMs atomic.Int64
	// minContribution is the window damage, in permille of max HP, an
	// account needs to count in the heaps count (0: no minimum); the
	// group scale ignores it.
	minContribution atomic.Uint32

	mu sync.Mutex
	// accountOf maps a credited gid to its account; called under mu and
	// MonsterState.mu (SetJobWarAccountOf).
	accountOf func(gid uint32) (string, bool)
	// hits holds the credited debits inside the window (the simulation clock, ms).
	hits []jobWarHit
	// maxHP is the Behemoth's bar, the contribution floor's base.
	maxHP uint32
	// divisions maps each live Behemoth to its division.
	divisions map[uint32]string
}

/*
================
jobWarSwitches.attackerOf

Must be called with mu held.
================
*/
func (c *jobWarSwitches) attackerOf(gid uint32) jobWarAttacker {
	if c.accountOf != nil {
		if account, ok := c.accountOf(gid); ok && account != "" {
			return jobWarAttacker{account: account}
		}
	}
	return jobWarAttacker{gid: gid}
}

/*
================
jobWarSwitches.note

Records a credited debit of weight at nowMs (credit 0: none), drops the
hits past the window and returns the group's two counts, each at least 1:
scaled, every distinct account inside the window (the group scale), and
counted, those whose window weight reaches the contribution floor (the
heaps count).
================
*/
func (c *jobWarSwitches) note(credit, weight, maxHP uint32, nowMs int64) (scaled, counted int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	window := c.windowMs.Load()
	if window <= 0 {
		window = jobWarAttackerWindowMs
	}
	if maxHP != 0 {
		c.maxHP = maxHP
	}
	kept := c.hits[:0]
	for _, hit := range c.hits {
		if nowMs-hit.atMs <= window {
			kept = append(kept, hit)
		}
	}
	c.hits = kept
	if credit != 0 {
		c.hits = append(c.hits, jobWarHit{attacker: c.attackerOf(credit), atMs: nowMs, weight: weight})
	}
	sums := make(map[jobWarAttacker]uint64, len(c.hits))
	for _, hit := range c.hits {
		sums[hit.attacker] += uint64(hit.weight)
	}
	floor := uint64(c.maxHP) * uint64(c.minContribution.Load()) / jobWarPermille
	for _, sum := range sums {
		if sum >= floor {
			counted++
		}
	}
	return max(1, len(sums)), max(1, counted)
}

/*
================
jobWarSwitches.attackers

The heaps count: the accounts at or above the contribution floor.
================
*/
func (c *jobWarSwitches) attackers(nowMs int64) int {
	_, counted := c.note(0, 0, 0, nowMs)
	return counted
}

/*
================
jobWarGroupScale

The share of a debit left once the group is counted: n^(-2/3), so a bar
lasts T x n^(-1/3) for n attackers striking as hard as one: 2 min alone,
about 1 min 15 for four, 1 min for eight. A group is quicker, not
n times quicker.
================
*/
func jobWarGroupScale(attackers int) float64 {
	return math.Pow(float64(max(1, attackers)), -2.0/3)
}

/*
================
jobWarDebit

One debit of the Behemoth: its kind (hit, status, periodic), the
Behemoth, the credited source, its HP and bar, and the raw damage.
================
*/
type jobWarDebit struct {
	kind        string
	gid, credit uint32
	hp, maxHP   uint32
	damage      uint32
	nowMs       int64
}

/*
================
jobWarSwitches.debit

The HP a debit may take: the damage scaled by the damage percent
(SetJobWarDamagePercent) and the attacking group (jobWarGroupScale),
nothing while immune (SetJobWarImmune), never below JobWarHPFloor, so the
Behemoth loses HP but cannot die. The scale applies to the strike's own
damage, not to the HP left, so a strike worth more than the HP left still
reaches the floor.
================
*/
func (c *jobWarSwitches) debit(d jobWarDebit) uint32 {
	if c == nil {
		// A caller with no switches (a test fixture): only the floor.
		c = &jobWarSwitches{}
	}
	pct := c.damagePct.Load()
	weight := float64(d.damage)
	if pct != 0 {
		weight = weight * float64(pct) / 100
	}
	immune := c.immune.Load()
	if immune {
		weight = 0
	}
	// The scale counts every account in the window, floor or not.
	attackers, _ := c.note(d.credit, uint32(weight), d.maxHP, d.nowMs)
	debit := d.damage
	switch {
	case immune:
		debit = 0
	case pct != 0 && debit > 0:
		debit = max(1, uint32(weight*jobWarGroupScale(attackers)))
	}
	applied := uint32(0)
	if d.hp > JobWarHPFloor {
		applied = min(debit, d.hp-JobWarHPFloor)
	}
	if !JobWarLog.Logger.IsLevelEnabled(log.DebugLevel) {
		return applied
	}
	JobWarLog.WithFields(log.Fields{"kind": d.kind, "gid": d.gid, "source": d.credit, "attackers": attackers, "damage": debit,
		"applied": applied, "hp": fmt.Sprintf("%d->%d", d.hp, d.hp-applied), "floored": applied < debit}).Debug("jobwar: damage")
	return applied
}

//============================================================================

/*
================
SetJobWarDamagePercent
================
*/
func (s *MonsterState) SetJobWarDamagePercent(pct uint32) {
	s.jobWar.damagePct.Store(pct)
}

/*
================
SetJobWarImmune
================
*/
func (s *MonsterState) SetJobWarImmune(on bool) {
	s.jobWar.immune.Store(on)
}

/*
================
SetJobWarAttackerWindow
================
*/
func (s *MonsterState) SetJobWarAttackerWindow(ms int64) {
	s.jobWar.windowMs.Store(ms)
}

/*
================
SetJobWarMinContribution

The window damage, in permille of the Behemoth's max HP, an account needs
to count in the heaps count (JobWarAttackers); 0 counts every attacker.
The group scale counts every attacker whatever this floor.
================
*/
func (s *MonsterState) SetJobWarMinContribution(permille uint32) {
	s.jobWar.minContribution.Store(permille)
}

/*
================
SetJobWarArea
================
*/
func (s *MonsterState) SetJobWarArea(on bool) {
	s.jobWar.area.Store(on)
}

/*
================
SetJobWarAccountOf

Installs the gid-to-account lookup the group counts by; nil, or a gid it
does not know, keys the attacker by its gid. accountOf runs under
MonsterState.mu on every debit: it must never take a division lock nor
call back into MonsterState, or a strike deadlocks.
================
*/
func (s *MonsterState) SetJobWarAccountOf(accountOf func(gid uint32) (string, bool)) {
	s.jobWar.mu.Lock()
	defer s.jobWar.mu.Unlock()
	s.jobWar.accountOf = accountOf
}

/*
================
JobWarAttackers

The heaps count: how many accounts within the window reach the
contribution floor, at least 1. The group scale counts every account in
the window instead (jobWarSwitches.note).
================
*/
func (s *MonsterState) JobWarAttackers() int {
	return s.jobWar.attackers(s.nowMillis())
}

/*
================
ResetJobWarAttackers

Forgets the group: a new Behemoth starts with none.
================
*/
func (s *MonsterState) ResetJobWarAttackers() {
	s.jobWar.mu.Lock()
	defer s.jobWar.mu.Unlock()
	s.jobWar.hits = nil
}

/*
================
AreaCandidatesInPopulation

The victims an offensive area may strike (action/areacandidates.go):
CombatCandidatesInPopulation, plus the Behemoth while the area switch is
on; the job rule then admits only a thief's area, or its companion's.
Every other selection keeps CombatCandidatesInPopulation, which never
holds the Behemoth.
================
*/
func (s *MonsterState) AreaCandidatesInPopulation(divisionID string, lease instance.Lease, center Spawn, reach float64, nowMs int64, nearest bool) []monster.Instance {
	return s.combatCandidatesInPopulation(divisionID, lease, center, reach, nowMs, nearest, s.jobWar.area.Load())
}

//============================================================================

/*
================
jobWarDivision

The division a live Behemoth was spawned in.
================
*/
func (s *MonsterState) jobWarDivision(gid uint32) (string, bool) {
	s.jobWar.mu.Lock()
	defer s.jobWar.mu.Unlock()
	division, ok := s.jobWar.divisions[gid]
	return division, ok
}

/*
================
SpawnJobWar

A scripted, non-respawning Behemoth at at, in the division's field
population, walking at speed (clamped to [jobWarSpeedMin,
jobWarSpeedMax]). The speed lives on the instance's own reference copy,
so its spawn rows and its legs agree and the reference table is never
written. The production spawn-ground resolver places it, as it places
the development fixture's leader.
================
*/
func (s *MonsterState) SpawnJobWar(division string, at Spawn, speed float64) (uint32, bool) {
	return s.SpawnJobWarAs(division, monster.JobWarActorRef, at, speed)
}

/*
================
SpawnJobWarAs

SpawnJobWar for the caravan animal refID (monster.JobWarActors): any
event actor reference the template holds.
================
*/
func (s *MonsterState) SpawnJobWarAs(division string, refID uint32, at Spawn, speed float64) (uint32, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ref, ok := s.template.Refs[refID]
	if !ok || !ref.EventActor || s.counter >= domain.MaxMonsterGIDCounter {
		JobWarLog.Errorf("jobwar: spawn refused: reference %d absent or GID capacity", refID)
		return 0, false
	}
	ref.RunSpeed = max(jobWarSpeedMin, min(speed, jobWarSpeedMax))
	spawn := normalizeGeneratedMonsterSpawn(monster.SpawnPoint{RefObjID: ref.RefObjID, RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z})
	spawn, ok = s.resolveSpawnGround(spawn, at.Y)
	if !ok {
		JobWarLog.Errorf("jobwar: spawn refused: no ground at region %d (%.0f, %.0f)", at.RegionID, at.X, at.Z)
		return 0, false
	}
	s.counter++
	behemoth := monster.Instance{Gid: monster.GidBase + s.counter, Ref: ref, Spawn: spawn, NestDetached: true,
		Nest: monster.NestRow{SpawnPoint: spawn, PolicyPinned: true}}
	behemoth.CurrentHP = behemoth.EffectiveMaxHP()
	mover := monster.NewSpawnMover(behemoth, s.nowMillis())
	mover.Activity = monster.NewActivityCadence(uint32(s.nowMillis()), s.randomWord())
	mustMoverTransition(&mover, monster.MoverEventSpawnHoldElapsed, 0)
	mover.BehaviorDeadlineMs = math.MaxInt64
	state := s.division(division)
	if state.movers == nil {
		state.movers = newMoverStorage(nil)
	}
	state.instances.set(behemoth.Gid, behemoth)
	state.movers.set(behemoth.Gid, mover)
	state.behavior.set(behemoth.Gid, 0)
	state.listRegionGid(spawn.RegionID, behemoth.Gid)
	s.jobWar.mu.Lock()
	if s.jobWar.divisions == nil {
		s.jobWar.divisions = map[uint32]string{}
	}
	s.jobWar.divisions[behemoth.Gid] = division
	s.jobWar.mu.Unlock()
	return behemoth.Gid, true
}

/*
================
JobWarHP

The Behemoth's current and max HP; false for an unknown or dead gid.
================
*/
func (s *MonsterState) JobWarHP(gid uint32) (uint32, uint32, bool) {
	division, ok := s.jobWarDivision(gid)
	if !ok {
		return 0, 0, false
	}
	behemoth, ok := s.Get(division, gid)
	if !ok || !behemoth.Ref.EventActor || behemoth.CurrentHP == 0 {
		return 0, 0, false
	}
	return behemoth.CurrentHP, behemoth.EffectiveMaxHP(), true
}

/*
================
SetJobWarHP

Sets the Behemoth's HP, clamped to [JobWarHPFloor, max], and publishes
the change: a heal, or the HP carried across a ferry crossing. False for
an unknown or dead gid.
================
*/
func (s *MonsterState) SetJobWarHP(gid, hp uint32) bool {
	division, ok := s.jobWarDivision(gid)
	if !ok {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	row, ok := state.instances.lookup(gid)
	if !ok || !row.Ref.EventActor || row.CurrentHP == 0 {
		return false
	}
	row.CurrentHP = max(min(hp, row.EffectiveMaxHP()), JobWarHPFloor)
	state.instances.set(gid, row)
	s.noteVitalsLocked(division, gid, VitalsSourceSkillRecovery)
	return true
}

/*
================
HealJobWar

Restores the Behemoth to full HP and publishes the change.
================
*/
func (s *MonsterState) HealJobWar(gid uint32) {
	s.SetJobWarHP(gid, math.MaxUint32)
}

/*
================
DespawnJobWar

Removes the Behemoth silently (DespawnGMMonster's rule): no death, no
loot; the interest pass tells the clients the object left.
================
*/
func (s *MonsterState) DespawnJobWar(gid uint32) {
	division, ok := s.jobWarDivision(gid)
	if !ok {
		return
	}
	s.mu.Lock()
	state, slot := s.locateObject(division, gid)
	if state != nil {
		if row := state.instances.slotValue(gid, &slot); row.Ref.EventActor {
			s.removeInstanceLocked(state, gid, row)
		}
	}
	s.mu.Unlock()
	s.jobWar.mu.Lock()
	delete(s.jobWar.divisions, gid)
	s.jobWar.mu.Unlock()
}

//============================================================================

/*
================
JobWarMove

One MoveJobWar answer. Frames are the leg's movement frames, to publish
to Division. Arrived: the Behemoth already stands within
jobWarArrivedUnits of the goal; no leg started. Blocked: no leg could
start (an unknown gid, a mover the script does not own, or a planner leg
shorter than jobWarMinLegUnits). Neither: a leg runs toward End until
ArriveMs, newly started (Frames) or already in flight (no Frames), or
the caravan stands stunned (StunJobWar) and waits.
================
*/
type JobWarMove struct {
	Division string
	Frames   []Frame
	End      Spawn
	ArriveMs int64
	Arrived  bool
	Blocked  bool
}

/*
================
jobWarSpawnOf
================
*/
func jobWarSpawnOf(pose monster.Pose) Spawn {
	return Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z, Angle: pose.Heading}
}

/*
================
MoveJobWar

One running segment (the instance's own run speed and state) toward to,
committed through the same segment door the AI and the development
leader use, so the frames are the ordinary monster movement frames. A
leg still in flight is left alone; a finished one is first settled where
it stands (DevelopmentMoveLeader's rule). The path planner may stop the
leg short of the goal: the next call continues from there.
================
*/
func (ops *MonsterMoverOps) MoveJobWar(gid uint32, to Spawn) JobWarMove {
	division, ok := ops.Monsters.jobWarDivision(gid)
	if !ok {
		return JobWarMove{Blocked: true}
	}
	result := JobWarMove{Division: division}
	behemoth, ok := ops.Monsters.Get(division, gid)
	mover, moverOK := ops.Monsters.Mover(division, gid)
	if !ok || !moverOK || behemoth.CurrentHP == 0 || !behemoth.Ref.EventActor {
		result.Blocked = true
		return result
	}
	now := ops.Monsters.nowMillis()
	if mover.InFlight(now) {
		result.End, result.ArriveMs = jobWarSpawnOf(mover.To), mover.ArriveMs
		return result
	}
	if behemoth.AbnormalMask()&abnormal.Stun.Bit() != 0 {
		// The load's stun (StunJobWar) still stands until the abnormal
		// pass retires it: the caravan waits, neither arrived nor blocked,
		// so a step a moment early never counts as a blocked leg.
		result.End = jobWarSpawnOf(mover.LivePoseAt(now, ops.GroundHeight))
		return result
	}
	settled := mover.Mode() == monster.MoverWandering
	if settled {
		mover.Pose = mover.LivePoseAt(now, ops.GroundHeight)
		mover.From, mover.To = monster.Pose{}, monster.Pose{}
		mover.DepartMs, mover.ArriveMs = 0, 0
		mustMoverTransition(&mover, monster.MoverEventSegmentArrived, 0)
	}
	pose := mover.LivePoseAt(now, ops.GroundHeight)
	if WorldDistance2D(jobWarSpawnOf(pose), to) <= jobWarArrivedUnits {
		result.End, result.Arrived = jobWarSpawnOf(pose), true
		if settled {
			ops.Monsters.CommitMover(division, gid, mover)
		}
		return result
	}
	if mover.Mode() != monster.MoverIdle {
		JobWarLog.Warnf("jobwar: Behemoth %d not script-idle (%s)", gid, mover.Mode())
		result.Blocked = true
		return result
	}
	mustMoverTransition(&mover, monster.MoverEventStartWander, 0)
	goal := monster.Pose{RegionID: to.RegionID, X: to.X, Y: to.Y, Z: to.Z, Heading: to.Angle}
	result.Frames = ops.commitSegment(division, &behemoth, mover, goal, behemoth.RunSpeed(), wire.MoveStateRun, now)
	moved, _ := ops.Monsters.Mover(division, gid)
	result.End, result.ArriveMs = jobWarSpawnOf(moved.To), moved.ArriveMs
	if !moved.InFlight(now) || WorldDistance2D(jobWarSpawnOf(pose), result.End) < jobWarMinLegUnits {
		result.Blocked = true
	}
	return result
}

//============================================================================

/*
================
StunJobWar

The load's stun (port-only, SRO_JOB_WAR): the caravan gid is stunned for
durationMs through the native abnormal engine, so it halts where it
stands (the B2F5 settle) and every client draws the stun from the
vitals mask; the engine's own update clears it. The caravan takes no
other status (applyAbnormalLocked). The record's source is the caravan
itself, resolved by construction like a field's. Returns the frames to
publish to the division; none when the gid is no live caravan.
================
*/
func (ops *MonsterMoverOps) StunJobWar(gid uint32, durationMs uint32) JobWarMove {
	division, ok := ops.Monsters.jobWarDivision(gid)
	if !ok {
		return JobWarMove{}
	}
	s := ops.Monsters
	s.mu.Lock()
	defer s.mu.Unlock()
	state, slot := s.locateObject(division, gid)
	if state == nil {
		return JobWarMove{}
	}
	behemoth := state.instances.slotValue(gid, &slot)
	if behemoth.CurrentHP == 0 || !behemoth.Ref.EventActor {
		return JobWarMove{}
	}
	record := abnormal.Record{Status: abnormal.Stun, DurationMs: durationMs, Level: jobWarStunLevel, SourceGID: gid}
	effects := s.applyAbnormalLocked(monsterAbnormalInput{division: division, ctx: s.abnormalContext, state: state,
		ground: s.ground, instance: &behemoth, now: s.nowMillis(), scripted: true,
		sources: map[uint32]MonsterAbnormalSource{gid: {Exists: true}}}, abnormal.HitContext{}, []abnormal.Record{record})
	state.instances.set(gid, behemoth)
	result := JobWarMove{Division: division}
	if effects.Halted != nil {
		result.Frames = append(result.Frames, Frame{Opcode: 0xB2F5, Payload: MonsterCorrectionPayload(gid, *effects.Halted)})
	}
	if effects.MaskChanged {
		s.noteVitalsLocked(division, gid, VitalsSourceStatus)
		result.Frames = append(result.Frames, Frame{Opcode: OpVitalsUpdate, Payload: MonsterAbnormalPayload(behemoth)})
	}
	return result
}

/*
================
jobWarSpawnPayload

The first-sight row: a transport (band 2) owned by nobody (owner gid 0),
showing JobWarOwnerName and the trader hold, the same encoder every
summoned transport uses.
================
*/
func jobWarSpawnPayload(behemoth monster.Instance, at Spawn) []byte {
	return wire.EncodeCosSpawnBand2(wire.CosSpawnBand2{
		Band: jobWarBand, RefObjID: behemoth.Ref.RefObjID, Gid: behemoth.Gid,
		Position: wire.Position{RegionID: at.RegionID, X: float32(at.X), Y: float32(at.Y), Z: float32(at.Z), Heading: at.Angle},
		Walk:     float32(behemoth.WalkSpeed()), Run: float32(behemoth.RunSpeed()), Scale: float32(behemoth.Ref.ScaleDenom),
		OwnerName: JobWarOwnerName, HoldType: domain.JobTrader,
	})
}

/*
================
JobWarCreateRow

The object-list (0x3417) row: the first-sight row without the trailing
state byte, which only a single spawn carries (BuildMonsterSpawnSingle's
rule).
================
*/
func JobWarCreateRow(behemoth monster.Instance, at Spawn) []byte {
	row := jobWarSpawnPayload(behemoth, at)
	return row[:len(row)-1]
}
