/*
===========================================================================

paramjob_rest_test.go - a timed-row owner rests until its next row ends

The param-job sweep opened the character door of every owner on every tick, and
each door waits for the store's lock (#4587). These tests hold the sweep to a
door per ending row, and to noticing everything that changes an owner's rows
in between.

===========================================================================
*/

package action

import (
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

const (
	// restTick is the simulation's tick.
	restTick = 100 * time.Millisecond
	// restIdleTicks is a minute of ticks with nothing to end.
	restIdleTicks = 600
	restShortJob  = 7
	restLongJob   = 8
	// paramJobEndItem is the item reference in 0x36D4, behind the owner.
	paramJobEndItem = 4
)

/*
================
paramJobSweep

One tracked owner, the doors its sweep opened and the client rows it ended.
inDoor, when set, runs once after a door's own update and before the sweep
goes on: where the next holder of the store's lock gets in.
================
*/
type paramJobSweep struct {
	c      *enterworld.Character
	rt     *Runtime
	clock  *fakeClock
	doors  int
	ended  []uint32
	inDoor func()
}

/*
================
newParamJobSweep
================
*/
func newParamJobSweep(c *enterworld.Character, rt *Runtime, clock *fakeClock) *paramJobSweep {
	s := &paramJobSweep{c: c, rt: rt, clock: clock}
	rt.deps.(*enterworld.Deps).UpdateCharacter = func(_ *enterworld.Character, label string, update func() bool) bool {
		changed := update()
		if label != "param-job-expiry" {
			return changed
		}
		s.doors++
		if next := s.inDoor; next != nil {
			s.inDoor = nil
			next()
		}
		return changed
	}
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) {
		for _, frame := range frames {
			if frame.Opcode == wire.OpParamJobEnd {
				s.ended = append(s.ended, binary.LittleEndian.Uint32(frame.Payload[paramJobEndItem:]))
			}
		}
	}
	return s
}

/*
================
start

Gives the owner a job that ends after the given time, the way an item use
does: the row first, then the hand-over to the sweep.
================
*/
func (s *paramJobSweep) start(item uint32, lasts time.Duration) {
	s.c.ParamJobs, _ = upsertParamJob(s.c.ParamJobs, domain.ParamJob{ItemRefObjID: item, Param: paramExpRate,
		Value: 100, EndUnixMs: s.clock.NowMs() + lasts.Milliseconds()})
	s.rt.paramJobOwners.track(testDivision, s.c.Name)
}

/*
================
tick

Moves the clock on one tick and sweeps, and returns the doors that took.
================
*/
func (s *paramJobSweep) tick() int {
	before := s.doors
	s.clock.Advance(restTick)
	s.rt.advanceParamJobs(s.clock.NowMs())
	return s.doors - before
}

/*
================
plainParamJobSweep
================
*/
func plainParamJobSweep() *paramJobSweep {
	c := testCharacter()
	rt, clock := newTestRuntime(c, testItems())
	return newParamJobSweep(c, rt, clock)
}

/*
================
TestParamJobSweepOpensADoorPerEndingRow

The first look learns when the next row ends. Nothing opens a door until that
tick, which ends the row once and learns the next. The last row's end lets
the owner go.
================
*/
func TestParamJobSweepOpensADoorPerEndingRow(t *testing.T) {
	s := plainParamJobSweep()
	s.start(restShortJob, (restIdleTicks+2)*restTick)
	s.start(restLongJob, (2*restIdleTicks+3)*restTick)
	if got := s.tick(); got != 1 {
		t.Fatalf("the first look opened %d doors, want 1", got)
	}
	for _, item := range []uint32{restShortJob, restLongJob} {
		for range restIdleTicks {
			if got := s.tick(); got != 0 {
				t.Fatalf("a tick with nothing to end opened %d doors", got)
			}
		}
		s.ended = nil
		if got := s.tick(); got != 1 || len(s.ended) != 1 || s.ended[0] != item {
			t.Fatalf("item %d's last tick: %d doors, ended %v", item, got, s.ended)
		}
	}
	if left := s.rt.paramJobOwners.keys(); len(left) != 0 || len(s.c.ParamJobs) != 0 {
		t.Fatalf("after the last row: owners %v, jobs %+v", left, s.c.ParamJobs)
	}
}

/*
================
TestParamJobStartedDuringTheRestEndsOnTime

A job that ends before the one the owner rests for wakes the sweep.
================
*/
func TestParamJobStartedDuringTheRestEndsOnTime(t *testing.T) {
	s := plainParamJobSweep()
	s.start(restLongJob, time.Hour)
	s.tick()
	s.start(restShortJob, 2*restTick)
	s.tick()
	if s.tick(); len(s.ended) != 1 || s.ended[0] != restShortJob {
		t.Fatalf("ended %v, want the short job on its own tick", s.ended)
	}
}

/*
================
TestParamJobStartedBehindTheSweepsDoorEndsOnTime

An item use that waited for the lock the sweep's door held gets it before the
sweep goes on. Its wake-up must outlive what the sweep had just read.
================
*/
func TestParamJobStartedBehindTheSweepsDoorEndsOnTime(t *testing.T) {
	s := plainParamJobSweep()
	s.start(restLongJob, time.Hour)
	s.inDoor = func() { s.start(restShortJob, 2*restTick) }
	s.tick()
	s.tick()
	if s.tick(); len(s.ended) != 1 || s.ended[0] != restShortJob {
		t.Fatalf("ended %v, want the short job on its own tick", s.ended)
	}
}

/*
================
TestPremiumTicketRestsToItsEnd

A premium ticket in use: no door of this sweep while it runs, and its rows end
and its owner is let go on the tick its four weeks are over.
================
*/
func TestPremiumTicketRestsToItsEnd(t *testing.T) {
	s := newParamJobSweep(premiumTicketInUse())
	end := s.c.ParamJobs[0].EndUnixMs
	s.tick()
	for range restIdleTicks {
		if got := s.tick(); got != 0 {
			t.Fatalf("a running premium opened %d doors", got)
		}
	}
	s.clock.Advance(time.Duration(end-s.clock.NowMs())*time.Millisecond - 2*restTick)
	if s.tick(); len(s.ended) != 0 {
		t.Fatalf("ended %v a tick early", s.ended)
	}
	if s.tick(); len(s.ended) != 1 || s.c.PremiumClock != nil || len(s.c.ParamJobs) != 0 {
		t.Fatalf("at the end: rows %v, clock %+v, jobs %+v", s.ended, s.c.PremiumClock, s.c.ParamJobs)
	}
	if left := s.rt.paramJobOwners.keys(); len(left) != 0 {
		t.Fatalf("the ended premium's owner is still swept: %v", left)
	}
}

/*
================
TestParamJobStartedBehindTheLastRowsDoorIsSwept

The same item use, right behind the door that ended the owner's last row: the
sweep lets the owner go before the use hands it in again, never after.
================
*/
func TestParamJobStartedBehindTheLastRowsDoorIsSwept(t *testing.T) {
	s := plainParamJobSweep()
	s.start(restLongJob, restTick)
	s.inDoor = func() { s.start(restShortJob, 2*restTick) }
	s.tick()
	s.tick()
	if s.tick(); len(s.ended) != 2 || s.ended[1] != restShortJob || len(s.c.ParamJobs) != 0 {
		t.Fatalf("ended %v with jobs %+v left, want the new job to end as well", s.ended, s.c.ParamJobs)
	}
}

/*
================
TestPetSkillWindowStartedBehindTheLastOnesDoorIsSwept
================
*/
func TestPetSkillWindowStartedBehindTheLastOnesDoorIsSwept(t *testing.T) {
	c := testCharacter()
	rt, clock := newTestRuntime(c, testItems())
	open := func(item uint32) {
		c.PetSkillWindows = upsertPetSkillWindow(c.PetSkillWindows, item, "", clock.NowMs()+restTick.Milliseconds())
		rt.TrackPetSkillWindows(testDivision, c.Name)
	}
	behind := func() { open(restShortJob) }
	rt.deps.(*enterworld.Deps).UpdateCharacter = func(_ *enterworld.Character, _ string, update func() bool) bool {
		changed := update()
		if next := behind; next != nil {
			behind = nil
			next()
		}
		return changed
	}
	open(restLongJob)
	for range 2 {
		clock.Advance(restTick)
		rt.advancePetSkillWindows(clock.NowMs())
	}
	if len(c.PetSkillWindows) != 0 {
		t.Fatalf("windows %+v left, want the new one to end as well", c.PetSkillWindows)
	}
}

/*
================
TestPKRecordStartedBehindTheReadIsSwept
================
*/
func TestPKRecordStartedBehindTheReadIsSwept(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	c.PK = &domain.PKRecord{}
	rt.pkOwners.track(testDivision, c.Name)
	rt.deps.(*enterworld.Deps).ReadCharacter = func(_ string, read func()) {
		read()
		c.PK.DailyCount = 1
		rt.notePKRecord(testDivision, c)
	}
	rt.advancePKRecords()
	if left := rt.pkOwners.keys(); len(left) != 1 {
		t.Fatalf("owners %v, want the new record still swept", left)
	}
}
