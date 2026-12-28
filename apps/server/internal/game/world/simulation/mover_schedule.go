/*
===========================================================================

mover_schedule.go - what the behaviour scheduler reads of a stored mover

The behaviour queue asks every due actor when its next step falls
(monsteractivity_schedule.go), and the activity commit asks whether the
row it planned from is still the stored one. Both read a few facts off
the record, by gid or through a slot carried from the last batch build,
and never expand it into a MoverState. The records themselves are
mover_storage.go's; nothing here writes one.

===========================================================================
*/

package simulation

import (
	"opensro.online/server/internal/game/world/monster"
)

/*
================
moverSchedule

What the behaviour queue reads of a mover (scheduleBehavior, tryDormant).
================
*/
type moverSchedule struct {
	mode     monster.MoverMode
	activity monster.ActivityCadence
	arriveMs int64
	regionID uint16
	// The idle gate's facts (#2136): an idle row's decision deadline
	// and the latches that keep its step awake. Live rows only, save
	// that a compact spawning row carries the end of its hold and its
	// stuck latch (spawnBehaviorDue); a pending row's zeros keep the
	// pending cadence branch.
	deadlineMs       int64
	idleEntryPending bool
	controlMode      monster.ControlMode
	targetGID        uint32
	stuck            bool
	// segmentHeld says the row still carries a movement segment
	// (endpoints or times), gliding or matured: an idle row settles
	// it at arrival. goalHeld says a navigation goal is held, whose
	// next segment the step commits. Both false on a pending row,
	// whose compact form admits neither.
	segmentHeld bool
	goalHeld    bool
	// walk is the stored row of a wandering mover, nil in every other
	// mode: wanderBehaviorDue weighs the ends of its segment. Read it
	// only under the state lock the schedule was read under.
	walk *monster.MoverState
}

/*
================
schedule

lookup(gid)'s mode, activity cadence, arrival and region without building
its MoverState. A pending row expands to its stored mode (Spawning or
Pending), pose and cadence with no segment (PendingSnapshot admits only
ArriveMs == 0); the behaviour queue reads one per due actor per tick.
================
*/
func (s *moverStorage) schedule(gid uint32) (moverSchedule, bool) {
	m, _, ok := s.scheduleSlot(gid)
	return m, ok
}

/*
================
scheduleSlot

schedule plus the dense slot the row sits in. The behaviour batch
build carries the slot to the dispatch read (lookupAt), which
verifies it before use: remove swaps the last row into the hole, so
a slot carried across a despawn can name another actor (#2135).
================
*/
func (s *moverStorage) scheduleSlot(gid uint32) (moverSchedule, uint32, bool) {
	if s == nil {
		return moverSchedule{}, 0, false
	}
	slot, ok := s.slotOf(gid)
	if !ok {
		return moverSchedule{}, 0, false
	}
	return s.scheduleRow(slot), slot, true
}

/*
================
scheduleRow

The schedule facts of the row in slot: a live row's mode, cadence,
arrival and region, a pending row's stored mode, pose cadence and
region with no segment, a neither row's zero schedule. The pending
mode reads the record's cached spawning bit: this read runs per
due actor per leg, and expanding the interned shared row out of
its handle for the one field was the mover schedule's flat cost
in the seeded profile (#3027).
================
*/
func (s *moverStorage) scheduleRow(slot uint32) moverSchedule {
	r := s.slots[slot].rec
	if r.live != nil {
		return scheduleOf(r.live)
	}
	if r.pending != nil {
		m := moverSchedule{mode: monster.MoverPending, activity: r.pending.activity, regionID: r.pending.pose.RegionID}
		if r.pending.spawning {
			// The hold's end sits in the interned row. A spawning
			// actor reads it off the copy the snapshot fill of the
			// same leg made (sharedRow), not out of the handle.
			m.mode, m.deadlineMs, m.stuck = monster.MoverSpawning, r.pending.sharedRow().BehaviorDeadlineMs, r.pending.stuck
		}
		return m
	}
	return moverSchedule{}
}

/*
================
scheduleOf

scheduleRow for a mover value in hand: the activity commit has
just written its row under the state lock it still holds, so its
reschedule reads the schedule off the written value instead of
re-reading the stored row (#3027). scheduleRow's live branch is
this same projection, so the two can never drift. The row
arrives by pointer: the projection reads a dozen scalars, and
copying the whole mover to read them was the schedule read's
flat cost in the seeded profile (#3027).
================
*/
func scheduleOf(row *monster.MoverState) moverSchedule {
	_, goalHeld := row.NavigationGoal()
	m := moverSchedule{mode: row.Mode(), activity: row.Activity, arriveMs: row.ArriveMs,
		regionID: row.Pose.RegionID, deadlineMs: row.BehaviorDeadlineMs,
		idleEntryPending: row.IdleEntryPending(), controlMode: row.ControlMode(),
		targetGID: row.TargetGID(), stuck: row.Stuck(),
		segmentHeld: row.From != (monster.Pose{}) || row.To != (monster.Pose{}) || row.ArriveMs != 0 || row.DepartMs != 0,
		goalHeld:    goalHeld}
	if m.mode == monster.MoverWandering {
		m.walk = row
	}
	return m
}

/*
================
moverStorage.activityGuardAt

The activity commit's guard read through a carried slot: the
row's commit generation and activity cadence, and whether the
row exists, without expanding the row into a MoverState. The
commit compares the pair against the generation and cadence its
plan was read from: a whole-value write since then has bumped
the generation (setRow), and the only writes that leave it
alone stamp the cadence (stampActivity), so an unchanged pair
proves the stored row is still the planned one (#3027). The
slot is verified against the gid before use and delegates to
the gid resolve on a miss, as every carried read does (#2133).
================
*/
func (s *moverStorage) activityGuardAt(slot uint32, gid uint32) (uint64, monster.ActivityCadence, bool) {
	if s == nil || int(slot) >= len(s.slots) || s.slots[slot].gid != gid {
		resolved, ok := s.slotOf(gid)
		if !ok {
			return 0, monster.ActivityCadence{}, false
		}
		slot = resolved
	}
	return s.slots[slot].gen, s.scheduleRow(slot).activity, true
}

/*
================
scheduleSlotAt

scheduleSlot through a slot carried from the last batch build,
verified against the gid before use (#2133): a slot that no longer
names gid (remove swapped another row into it, or the hint is the
no-slot sentinel) delegates to scheduleSlot, so the answer is the
row's either way.
================
*/
func (s *moverStorage) scheduleSlotAt(slot uint32, gid uint32) (moverSchedule, uint32, bool) {
	if s == nil || int(slot) >= len(s.slots) || s.slots[slot].gid != gid {
		return s.scheduleSlot(gid)
	}
	return s.scheduleRow(slot), slot, true
}
