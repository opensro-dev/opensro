/*
===========================================================================

enraged_leash.go - the Enraged uniques' leash and walk home

Port-only, custom (SRO_SERVER_MISSIONS, owner decisions F16 / F16.1 /
F16.2 / F38 / F41). An Enraged unique stays within its leash radius of
the point it was placed at, and out of the forbidden ground (safe-zone
regions and town areas). The step gate below runs first in the AI step
of every Enraged unique:

  - an actor that stands, or is headed, outside the radius or on
    forbidden ground starts a walk home: the native HOMING mode, whose
    legs the native route planner walks (planSegment);
  - while the walk lasts the gate owns the whole step (no tactics event,
    no help call, no sight scan, no attack), the population refuses its
    damage, statuses and retaliation (enraged.go), and its natural
    recovery is held (F38): it keeps its HP, its contributions and its
    event deadline;
  - at home it resumes the native AI, and its recovery;
  - a walk still away after its attempts (3 windows of 30 s) ends in the
    emergency teleport (F41): the actor stands at its validated spawn
    point at once, the move published as a source correction its
    viewers snap to and the scope pass re-sorts, and the native AI
    resumes on the next step. The deadline wins: past the event's
    lifetime no teleport runs, the expiry's removal takes the actor.

Native monsters never reach the gate's work: every other monster pays
one field test.

===========================================================================
*/
package simulation

import (
	"math"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// enragedReplanMs bounds how often a walk home that is not in
	// flight asks the route planner again.
	enragedReplanMs int64 = 1000
	// enragedLatchHeld is the HP latch restore time while a walk home
	// lasts: never, until the walk ends.
	enragedLatchHeld int64 = math.MaxInt64
)

// enragedTeleportFallbackAttempts is the attempt count a record without
// one uses: the owner's three windows (F41).
const enragedTeleportFallbackAttempts = 3

/*
================
enragedLeash

A copy of the leash record the step reads.
================
*/
type enragedLeash struct {
	home          monster.Pose
	radius        float64
	returning     bool
	returnStarted int64
	returnMs      int64
	attempts      int
	nextPlan      int64
	expiresAt     int64
	forbidden     func(monster.Pose) bool
}

/*
================
MonsterState.enragedLeashOf
================
*/
func (s *MonsterState) enragedLeashOf(gid uint32) (enragedLeash, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	record := s.enraged[gid]
	if record == nil || record.killedAtMs != 0 || record.removed || record.leashUnits <= 0 {
		return enragedLeash{}, false
	}
	home := record.home
	return enragedLeash{
		home:   monster.Pose{RegionID: home.RegionID, X: home.X, Y: home.Y, Z: home.Z},
		radius: record.leashUnits, returning: record.returning, returnStarted: record.returnStartedMs,
		returnMs: record.returnMs, attempts: record.attempts, nextPlan: record.nextPlanMs,
		expiresAt: record.expiresAtMs, forbidden: record.forbidden,
	}, true
}

/*
================
MonsterState.beginEnragedReturn

The walk home starts: the actor drops its targets and its recovery is
held until the walk ends.
================
*/
func (s *MonsterState) beginEnragedReturn(division string, gid uint32, nowMs int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	record := s.enraged[gid]
	if record == nil || record.returning {
		return
	}
	record.returning, record.returnStartedMs, record.nextPlanMs = true, nowMs, 0
	state := s.populationForObject(division, gid)
	if instance, ok := state.instances.lookup(gid); ok {
		instance.Opponents = [2]monster.Opponent{}
		instance.Help = monster.HelpInbox{}
		state.instances.set(gid, instance)
	}
	s.holdEnragedRecoveryLocked(state, gid, nowMs, true)
}

/*
================
MonsterState.endEnragedReturn

The walk home ends: at home, by its own legs or by the emergency
teleport. Its recovery resumes.
================
*/
func (s *MonsterState) endEnragedReturn(division string, gid uint32, nowMs int64, teleported bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	record := s.enraged[gid]
	if record == nil || !record.returning {
		return
	}
	record.returning = false
	if teleported {
		record.teleports++
	}
	s.holdEnragedRecoveryLocked(s.populationForObject(division, gid), gid, nowMs, false)
}

/*
================
MonsterState.noteEnragedLeg

One planner ask of the walk home: the next is a replan interval away.
================
*/
func (s *MonsterState) noteEnragedLeg(gid uint32, nowMs int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if record := s.enraged[gid]; record != nil && record.returning {
		record.nextPlanMs = nowMs + enragedReplanMs
	}
}

/*
================
MonsterState.EnragedTeleports

How many emergency teleports the Enraged unique took (F41).
================
*/
func (s *MonsterState) EnragedTeleports(gid uint32) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	if record := s.enraged[gid]; record != nil {
		return record.teleports
	}
	return 0
}

/*
================
MonsterState.holdEnragedRecoveryLocked

Puts the HP latch down for the walk (held) or back up after it. The
caller holds s.mu.
================
*/
func (s *MonsterState) holdEnragedRecoveryLocked(state *divisionMonsterState, gid uint32, nowMs int64, held bool) {
	if state.vitals == nil {
		state.vitals = make(map[uint32]*monsterVitalRecord)
	}
	rec := state.vitals[gid]
	if rec == nil {
		rec = freshMonsterVitalRecord(nowMs)
		state.vitals[gid] = rec
	}
	rec.hpLatch, rec.hpRestoreMs = !held, 0
	if held {
		rec.hpRestoreMs = enragedLatchHeld
	}
}

/*
================
MonsterMoverOps.enragedLeashStep

The gate. handled reports that the step is the leash's: the caller
returns the frames and runs nothing else.
================
*/
func (ops *MonsterMoverOps) enragedLeashStep(division string, instance *monster.Instance, mover monster.MoverState, nowMs int64) ([]Frame, bool) {
	if instance.Ref.EnragedOf == 0 {
		return nil, false
	}
	leash, ok := ops.Monsters.enragedLeashOf(instance.Gid)
	if !ok || mover.Mode() == monster.MoverSpawning {
		return nil, false
	}
	if !leash.returning {
		if !leash.breached(mover, nowMs) {
			return nil, false
		}
		ops.Monsters.beginEnragedReturn(division, instance.Gid, nowMs)
		leash.returning, leash.returnStarted, leash.nextPlan = true, nowMs, 0
	}
	return ops.enragedWalkHome(division, instance, mover, leash, nowMs), true
}

/*
================
enragedLeash.breached

Outside the radius or on forbidden ground, where the actor stands or
where its leg in flight ends.
================
*/
func (leash enragedLeash) breached(mover monster.MoverState, nowMs int64) bool {
	if leash.outside(mover.LivePoseAt(nowMs, nil)) {
		return true
	}
	return mover.InFlight(nowMs) && leash.outside(mover.To)
}

/*
================
enragedLeash.outside
================
*/
func (leash enragedLeash) outside(pose monster.Pose) bool {
	if planarDistance(pose, leash.home) > leash.radius || SafeZoneRegion(pose.RegionID) {
		return true
	}
	return leash.forbidden != nil && leash.forbidden(pose)
}

/*
================
enragedLeash.teleportDue

The walk has used its attempts (F41) and the event's lifetime has not
run out: past the deadline the expiry's removal wins, no teleport.
================
*/
func (leash enragedLeash) teleportDue(nowMs int64) bool {
	attempts := leash.attempts
	if attempts <= 0 {
		attempts = enragedTeleportFallbackAttempts
	}
	if leash.expiresAt != 0 && nowMs >= leash.expiresAt {
		return false
	}
	return nowMs-leash.returnStarted >= int64(attempts)*leash.returnMs
}

/*
================
MonsterMoverOps.enragedWalkHome

One step of the walk: the emergency teleport once its attempts are
spent, arrival, the leg in flight, or the next leg.
================
*/
func (ops *MonsterMoverOps) enragedWalkHome(division string, instance *monster.Instance, mover monster.MoverState, leash enragedLeash, nowMs int64) []Frame {
	if leash.teleportDue(nowMs) {
		return ops.enragedTeleportHome(division, instance, mover, leash, nowMs)
	}
	if mover.InFlight(nowMs) {
		return nil
	}
	live := mover.LivePoseAt(nowMs, ops.GroundHeight)
	if live.RegionID == leash.home.RegionID && tacticsDistance3D(live, leash.home) < homingArrivalDistance {
		ops.Monsters.endEnragedReturn(division, instance.Gid, nowMs, false)
		return ops.enragedSettle(division, instance, mover, live, nowMs)
	}
	if nowMs < leash.nextPlan {
		return nil
	}
	ops.Monsters.noteEnragedLeg(instance.Gid, nowMs)
	if !enragedEnterHoming(&mover) {
		return nil
	}
	mover.Pose = live
	mover.BehaviorDeadlineMs = 0
	mover.ClearHomingGoal()
	speed, channel := instance.WalkSpeed(), wire.MoveStateWalk
	if instance.Ref.RunSpeed > 0 {
		speed, channel = instance.RunSpeed(), wire.MoveStateRun
	}
	return ops.commitSegment(division, instance, mover, leash.home, speed, channel, nowMs)
}

/*
================
MonsterMoverOps.enragedSettle

The walk is over: the actor stands where it is and enters IDLE, from
which the native AI resumes.
================
*/
func (ops *MonsterMoverOps) enragedSettle(division string, instance *monster.Instance, mover monster.MoverState, live monster.Pose, nowMs int64) []Frame {
	if mover.Mode() != monster.MoverReturning {
		return nil
	}
	before := ops.stepNavigationAdmission(division, instance.Gid)
	mover.Pose = live
	mover.From, mover.To = monster.Pose{}, monster.Pose{}
	mover.DepartMs, mover.ArriveMs = 0, 0
	mover.CancelNavigation()
	mover.ClearHomingGoal()
	mustMoverTransition(&mover, monster.MoverEventSegmentArrived, 0)
	mover.BehaviorDeadlineMs = nowMs + ops.idleDelayMs()
	committed, _ := ops.commitSteppedNavigation(division, before, mover, []Frame{correctionFrame(instance.Gid, live)})
	return committed
}

/*
================
MonsterMoverOps.enragedTeleportHome

The emergency teleport (F41): the actor stands at its validated spawn
point, facing as it did, idle, its next AI decision due now. The walk
ends first, so the recovery hold lifts with it; HP, contributions and
deadline are untouched. Its viewers get the source correction, and the
scope pass despawns it for those now out of range and spawns it for
those around home.
================
*/
func (ops *MonsterMoverOps) enragedTeleportHome(division string, instance *monster.Instance, mover monster.MoverState, leash enragedLeash, nowMs int64) []Frame {
	if !enragedEnterHoming(&mover) {
		return nil
	}
	before := ops.stepNavigationAdmission(division, instance.Gid)
	home := leash.home
	home.Heading = mover.LivePoseAt(nowMs, nil).Heading
	ops.Monsters.endEnragedReturn(division, instance.Gid, nowMs, true)
	mover.Pose = home
	mover.From, mover.To = monster.Pose{}, monster.Pose{}
	mover.DepartMs, mover.ArriveMs = 0, 0
	mover.CancelNavigation()
	mover.ClearHomingGoal()
	mustMoverTransition(&mover, monster.MoverEventSegmentArrived, 0)
	mover.BehaviorDeadlineMs = nowMs
	committed, _ := ops.commitSteppedNavigation(division, before, mover, []Frame{correctionFrame(instance.Gid, home)})
	log.Infof("server missions: Enraged unique %d teleported home after %d ms away", instance.Gid, nowMs-leash.returnStarted)
	return committed
}

/*
================
enragedEnterHoming

Moves the mover into the native HOMING mode through the edge its
current mode has (mover_state_machine.go). False when it has none.
================
*/
func enragedEnterHoming(mover *monster.MoverState) bool {
	switch mover.Mode() {
	case monster.MoverReturning:
		return true
	case monster.MoverChasing, monster.MoverAttacking:
		mustMoverTransition(mover, monster.MoverEventLeashBroken, 0)
	case monster.MoverIdle, monster.MoverWandering:
		mustMoverTransition(mover, monster.MoverEventHomingRequired, 0)
	case monster.MoverRecovering:
		mustMoverTransition(mover, monster.MoverEventRecoveryElapsed, 0)
	case monster.MoverPending, monster.MoverFollowing, monster.MoverBattleReentry:
		mustMoverTransition(mover, monster.MoverEventStuckIdled, 0)
		mustMoverTransition(mover, monster.MoverEventHomingRequired, 0)
	default:
		return false
	}
	return true
}
