/*
===========================================================================

monsteractivity_schedule.go - when a monster's next behaviour step falls due

The scheduling doors that arm the behaviour queue
(monsteractivity_queue.go): the gid door the event lanes call
(scheduleBehavior), the carried-slot doors the batch build and the
activity commit re-arm through (scheduleBehaviorCarried,
scheduleBehaviorCommitted), and the due computation they share
(nextBehaviorDue and its idle/acquisition reads). The doors differ
only in how the mover and resident rows are resolved - by gid, or
through verified slot hints that delegate to the gid resolve on a
miss - so the armed due is the same either way, and the family
stays in one file where a due-rule change sees all of them.

===========================================================================
*/

package simulation

import (
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// corpseRecheckMs is how long a corpse sleeps between two steps.
	// The step returns at once for it and its removal takes it off the
	// queue, so nothing waits on this; the bound only keeps an actor a
	// repair raises again (a fortress structure) from sleeping for good.
	corpseRecheckMs int64 = 1000
	// homeSegmentSlack is how far inside the home radius both ends of a
	// walk must lie before the whole walk counts as inside, in units.
	// The distance test rounds through float32; one unit is far above
	// that error at any region-grid displacement.
	homeSegmentSlack float32 = 1.0
)

/*
================
MonsterState.scheduleBehavior
================
*/
func (s *MonsterState) scheduleBehavior(state *divisionMonsterState, gid uint32, now int64) {
	s.scheduleBehaviorSlot(state, gid, now)
}

/*
================
MonsterState.wakeBehavior

Re-arm an actor for the next leg, the event doors' set(gid, 0)
through the division door: a dropped pooled plan replans at its
next due, and the far idle due the batch build armed from the
leg-start row (#2136) must not strand that replan.
================
*/
func (s *MonsterState) wakeBehavior(division string, gid uint32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if state := s.populationForObject(division, gid); state != nil {
		// An event wakes the monster whatever its scans were sleeping for.
		delete(state.sightQuiet, gid)
		state.behavior.set(gid, 0)
	}
}

/*
================
MonsterState.scheduleBehaviorSlot

scheduleBehavior, also returning the mover slot the read resolved.
The batch build carries the slot to the dispatch read
(behaviorActorMover), which verifies it against the gid before use
and falls back to the gid resolve when a despawn recycled it
(#2135). behaviorNoMoverSlot means the actor had no mover row: it
still joins the batch, and its mover is synthesized at the read,
exactly as before the carry.
================
*/
func (s *MonsterState) scheduleBehaviorSlot(state *divisionMonsterState, gid uint32, now int64) uint32 {
	state.forgetDormant(gid)
	m, slot, ok := state.movers.scheduleSlot(gid)
	if !ok {
		state.behavior.remove(gid)
		return behaviorNoMoverSlot
	}
	if s.tryDormant(state, gid, m, now) {
		return slot
	}
	resident, _ := state.instances.hotRowPtr(gid)
	state.behavior.set(gid, s.nextBehaviorDue(state, gid, m, resident, now))
	return slot
}

/*
================
MonsterState.scheduleBehaviorCommitted

scheduleBehaviorSlot for the activity commit's own reschedule
(monsteractivity.go's commitActivityAt): the commit has just
written the mover row under the state lock it still holds, so
the caller hands over the written row's schedule (scheduleOf)
and no mover read remains - post-write, the stored row is the
handed value on both write paths (the cadence path's stored row
differs from it only in the stamp the commit just set, which is
the stamp the schedule carries). The old scheduleSlotAt miss
branch (retire an actor whose row is gone) cannot fire here:
the row exists because the commit wrote it. The resident row
still resolves through the verified monster-slot hint the
commit carried, delegating to the gid resolve on a miss, so
the armed due is scheduleBehaviorSlot's either way. The re-arm
itself lands through the queue slot the caller's snapshot carried
(setAtSlot), verified against the gid and delegating to
behavior.set when the caller holds none, so the commit's arm
resolves no gid through byGID either (#3027).
================
*/
func (s *MonsterState) scheduleBehaviorCommitted(state *divisionMonsterState, gid uint32, m moverSchedule, monsterSlot uint32, queueSlot uint32, now int64) {
	state.forgetDormant(gid)
	if s.tryDormant(state, gid, m, now) {
		return
	}
	resident, hot := state.instances.hotRowPtrAt(monsterSlot, gid)
	if !hot {
		resident, _ = state.instances.hotRowPtr(gid)
	}
	state.behavior.setAtSlot(queueSlot, gid, s.nextBehaviorDue(state, gid, m, resident, now))
}

/*
================
MonsterState.nextBehaviorDue

When the actor's next behaviour step falls due: the next tick, or
the first time its mode's own read can prove a step may act. A
pending row arms at its cadence phase (pendingBehaviorDue), a
spawning one at the end of its hold (spawnBehaviorDue), an idle one
at its decision (idleBehaviorDue, #2136), a wandering one at the end
of its undisturbed walk (wanderBehaviorDue, #4587); the modes that
fight or walk to a goal keep the next tick, as does any actor whose
read refuses and any with a help command waiting. A corpse has no
behaviour left to step (corpseRecheckMs). The gid door and the batch
build's carried door share it, so both arm the same due for the same
rows.
================
*/
func (s *MonsterState) nextBehaviorDue(state *divisionMonsterState, gid uint32, m moverSchedule, resident *residentMonster, now int64) int64 {
	if resident != nil && resident.currentHP == 0 && resident.ref.Value().MaxHP > 0 {
		return now + corpseRecheckMs
	}
	if resident != nil && resident.help.HasPending() {
		return now + 1
	}
	at, gated := int64(0), false
	switch m.mode {
	case monster.MoverPending:
		at, gated = pendingBehaviorDue(m, now)
	case monster.MoverSpawning:
		at, gated = spawnBehaviorDue(m, resident, now)
	case monster.MoverIdle:
		at, gated = s.idleBehaviorDue(state, gid, m, resident, now)
	case monster.MoverWandering:
		at, gated = s.wanderBehaviorDue(state, gid, m, resident, now)
	}
	if !gated {
		return now + 1
	}
	return at
}

/*
================
activityDue

The first millisecond the activity gate finds this cadence due
(ActivityCadence.Due), the next tick for one that already lapsed.
================
*/
func activityDue(activity monster.ActivityCadence, now int64) int64 {
	elapsed := uint32(now) - activity.LastCheck
	if elapsed > uint32(activity.Interval) {
		return now + 1
	}
	return now + int64(uint32(activity.Interval)-elapsed) + 1
}

/*
================
pendingBehaviorDue

A suspended monster's next step: its cadence phase, brought forward
to the arrival when the mover lands sooner. An unarmed cadence keeps
the next tick.
================
*/
func pendingBehaviorDue(m moverSchedule, now int64) (int64, bool) {
	if m.activity.Interval == 0 {
		return 0, false
	}
	at := activityDue(m.activity, now)
	if m.arriveMs > now && m.arriveMs < at {
		at = m.arriveMs
	}
	return at, true
}

/*
================
spawnBehaviorDue

A spawned monster holds still until its deadline and its step does
nothing before it (advanceInstanceStep's SPAWN branch): the activity
gate, the sight scan and the homing test all pass over the mode.
Damage and help still end the hold early, through the event doors
that wake the actor. The rows a step reads ahead of that branch keep
the next tick: a held target, a stuck latch, an abnormal, a motion
hold, and an attached nest on the other plane, which the step
detaches.
================
*/
func spawnBehaviorDue(m moverSchedule, resident *residentMonster, now int64) (int64, bool) {
	if resident == nil || m.stuck || m.targetGID != 0 {
		return 0, false
	}
	if resident.sparse&sparseAbnormal != 0 || resident.motion.StateAt(now) != 0 {
		return 0, false
	}
	if !resident.nestDetached && !worldgeom.SamePlane(resident.nest.Value().RegionID, m.regionID) {
		return 0, false
	}
	return max(m.deadlineMs, now+1), true
}

/*
================
MonsterState.idleBehaviorDue

When an idle monster next needs its step, and whether that time is
knowable from the rows the scheduler already reads. The step of an
idle monster can only act at three times: its idle deadline
(advanceIdle's decideIdle); the arrival of a segment it is still
gliding on (a wander that expired mid-flight enters IDLE without
stopping, and the step settles the arrival with its 0xB2F5); and,
for an aggressive nest, its acquisition timer (the sight scan;
deferring to the timer's fire time defers nothing, the check
consumes the timer when read). Everything else that can move it -
damage, help, hostility, a queued tactics event - arrives through
an event door that reschedules it at once, so sleeping until the
earliest of the three changes no outcome. Any fact this read cannot
prove keeps the next tick: a pending idle entry or stuck latch, a
summoned control or a held target (the step's own branches), a
held navigation goal (the step commits its next segment), a corpse
or a detached nest, an active abnormal or motion hold, a zero gate
interval, or an acquisition bank not yet created (its first check
arms the timer; the step that runs next tick creates it).

The activity cadence is not one of those times. The gate that
reads it acts only on a wandering or a pending monster
(runActivityGate, monster.MaySuspendWander): for an idle one it
returns before the cadence is looked at, and nothing stamps the
cadence while the monster idles. This read used to wake on it all
the same, and because an idle row's cadence is never stamped, a
monster whose one-to-two-second cadence had lapsed was stepped
every tick for the rest of its two-to-six-second idle, to return
nil each time.

The aggressive read mirrors monster.ResolveTactics' nest branch,
which is what the step resolves in production. An ops whose
TacticsFor replaces that resolver (fixtures only) can make the step
aggressive where the tables say passive; the scheduler sits below
the ops and cannot see it, so while a replacement is installed
(tacticsReplaced) the cadence wake is kept as the conservative
bound it always was for those fixtures.
================
*/
func (s *MonsterState) idleBehaviorDue(state *divisionMonsterState, gid uint32, m moverSchedule, resident *residentMonster, now int64) (int64, bool) {
	if m.idleEntryPending || m.stuck || m.controlMode == monster.ControlSummoned || m.targetGID != 0 || m.goalHeld {
		return 0, false
	}
	if resident == nil || resident.currentHP == 0 || resident.nestDetached || resident.sparse&sparseAbnormal != 0 {
		return 0, false
	}
	if resident.motion.StateAt(now) != 0 || m.activity.Interval == 0 {
		return 0, false
	}
	at := m.deadlineMs + 1
	if at < now+1 {
		at = now + 1
	}
	if m.segmentHeld {
		// The settle falls on the first step at or past the arrival;
		// a matured segment not yet settled is due at once.
		due := m.arriveMs
		if due < now+1 {
			due = now + 1
		}
		if due < at {
			at = due
		}
	}
	if s.tacticsReplaced {
		at = min(at, activityDue(m.activity, now))
	}
	if nest := resident.nest.Value(); nestScansSight(&nest) {
		due, known := s.acquisitionDue(state, gid, now)
		if !known {
			return 0, false
		}
		if due < at {
			at = due
		}
	}
	return at, true
}

/*
================
nestScansSight

Whether a monster of nest looks for targets on its acquisition timer:
monster.ResolveTactics' Aggressive answer, off the nest row alone.
================
*/
func nestScansSight(nest *monster.NestRow) bool {
	return (nest.PolicyPinned || nest.RetailEvidence || nest.HasControls) && nest.Aggressive
}

/*
================
MonsterState.wanderBehaviorDue

When a wandering monster next needs its step: idleBehaviorDue's rule
for a monster on its walk (#4587). Nearly every awake monster walks
or idles, and the walk used to be stepped every tick although the
client moves the monster on its own and the server derives its pose
from the segment whenever somebody asks.

The step of an undisturbed walk (advanceInstanceStep) can act at four
times: the segment's arrival; the end of the wander state; the
activity cadence, where the gate may suspend a wanderer nobody is
near; and, for an aggressive nest, the acquisition timer. The step
also asks three things of the place the monster stands on, and the
walk is a straight line whose place is known in advance, so they are
answered for the whole segment here:

  - whether it must walk home (needsHoming). The home area is a disc,
    so a segment with both ends inside never leaves it.
  - whether it left its nest's plane (detachCrossPlaneNest) or stands
    in a town (vanishInSafeZone). Both read only the region, and a
    segment with both ends in one region never leaves it
    (MoverState.LiveRegionAt).

Everything else that can move the monster - damage, help, hostility,
a tactics event, a status that stops or retimes the walk - arrives
through a door that wakes it. Any fact this read cannot prove keeps
the next tick, as in idleBehaviorDue. A replaced tactics resolver
(fixtures only) keeps it too: the step may then be aggressive where
the tables say passive.
================
*/
func (s *MonsterState) wanderBehaviorDue(state *divisionMonsterState, gid uint32, m moverSchedule, resident *residentMonster, now int64) (int64, bool) {
	if s.tacticsReplaced || m.stuck || m.controlMode != monster.ControlNone || m.targetGID != 0 || m.activity.Interval == 0 {
		return 0, false
	}
	if resident == nil || resident.sparse&sparseAbnormal != 0 || resident.motion.StateAt(now) != 0 {
		return 0, false
	}
	nest := resident.nest.Value()
	if !m.walk.InFlight(now) || !segmentKeepsRules(m.walk, &nest, resident) {
		return 0, false
	}
	at := m.arriveMs
	if m.deadlineMs > 0 {
		at = min(at, max(m.deadlineMs, now)+1)
	}
	if monster.MaySuspendWander(nest.NativeTacticsFlags, false, m.mode) {
		at = min(at, activityDue(m.activity, now))
	}
	if nestScansSight(&nest) {
		due, _, known := state.acquisitionTimerDue(gid, now)
		if !known {
			return 0, false
		}
		at = min(at, due)
	}
	return at, true
}

/*
================
segmentKeepsRules

Whether no point of the segment in flight can trip a rule the wander
step reads off the monster's place: the walk home, the cross-plane
nest detach and the town vanish (wanderBehaviorDue). An Enraged
unique answers to a leash of its own instead (enraged_leash.go) and
is never proven.
================
*/
func segmentKeepsRules(walk *monster.MoverState, nest *monster.NestRow, resident *residentMonster) bool {
	if walk.From.RegionID != walk.To.RegionID {
		return false
	}
	if !resident.nestDetached && !worldgeom.SamePlane(nest.RegionID, walk.From.RegionID) {
		return false
	}
	ref := resident.ref.Value()
	if ref.EnragedOf != 0 {
		return false
	}
	if !nestCallsHome(nest, ref.RunSpeed, resident.nestDetached) {
		return true
	}
	return insideHome(nest, walk.From, homeSegmentSlack) && insideHome(nest, walk.To, homeSegmentSlack)
}

/*
================
MonsterState.noteTacticsReplaced

Whether the running leg's ops resolves tactics through a replacement
of monster.ResolveTactics (fixtures only). Written by the leg before
it schedules anything; idleBehaviorDue reads it under the same lock.
================
*/
func (s *MonsterState) noteTacticsReplaced(replaced bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.tacticsReplaced = replaced
}

/*
================
divisionMonsterState.acquisitionTimerDue

When the actor's acquisition timer next fires, read off its bank
without consuming it: an armed-immediate entry fires at the first
check, so the next tick; otherwise the first millisecond whose
uint32 clock reaches LastCheckMs + IntervalMs. The fire test subtracts
instead (fireAITimer), so for one interval after that clock starts
again from zero, every 49.7 days, it wraps and may fire long before
the sum: there the next tick is due, and the timer decides. The second
answer marks the armed-immediate entry, the third is false when the
bank does not exist yet.
================
*/
func (state *divisionMonsterState) acquisitionTimerDue(gid uint32, now int64) (int64, bool, bool) {
	timers := state.aiTimer(gid)
	if timers == nil {
		return 0, false, false
	}
	entry := timers.GetTimer(monster.TimerIDAcquisition)
	if entry.ArmedImmediate {
		return now + 1, true, true
	}
	if uint32(now) < entry.IntervalMs {
		return now + 1, false, true
	}
	due := now + 1
	if delta := entry.LastCheckMs + entry.IntervalMs - uint32(now); delta <= 1<<31 {
		due = now + int64(delta)
	}
	return due, false, true
}

/*
================
MonsterState.acquisitionDue

When an idle actor next scans: its timer's due, pushed to the end of
the quiet its last empty scan left (monster_sightquiet.go). An
armed-immediate timer ignores the quiet. False when the bank does not
exist yet.
================
*/
func (s *MonsterState) acquisitionDue(state *divisionMonsterState, gid uint32, now int64) (int64, bool) {
	due, immediate, known := state.acquisitionTimerDue(gid, now)
	if !known || immediate {
		return due, known
	}
	return state.sightQuietDue(gid, due, now), true
}

/*
================
MonsterState.scheduleBehaviorCarried

scheduleBehaviorSlot for one ref out of the batch build (#2133):
the mover schedule reads through the mover slot the ref carried
(scheduleSlotAt), the resident row through its monster slot, and
the re-arm lands through the ref's queue slot (setAt), noting the
resolved storage slots back for the next leg's drain. Every hint
is verified against the gid before use and delegates to the gid
resolve on a miss, so the armed due and the ref's slots are
scheduleBehaviorSlot's either way: ref.slot ends as the mover slot
the read resolved, behaviorNoMoverSlot when the actor has no mover
row and still joins the batch, exactly as the build stamped it
before the carry.
================
*/
func (s *MonsterState) scheduleBehaviorCarried(state *divisionMonsterState, ref *behaviorActorRef, now int64) {
	gid := ref.gid
	state.forgetDormant(gid)
	m, slot, ok := state.movers.scheduleSlotAt(ref.slot, gid)
	if !ok {
		state.behavior.removeAt(ref.queueSlot, gid)
		ref.slot = behaviorNoMoverSlot
		return
	}
	ref.slot = slot
	if s.tryDormant(state, gid, m, now) {
		return
	}
	resident, hot := state.instances.hotRowPtrAt(ref.monsterSlot, gid)
	if !hot {
		resident, _ = state.instances.hotRowPtr(gid)
	}
	state.behavior.setAt(*ref, s.nextBehaviorDue(state, gid, m, resident, now))
}
