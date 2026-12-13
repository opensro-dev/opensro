/*
===========================================================================

lifecycle_test.go - the nominal cycle, the failure rotation, the day
reset, the pools and concurrent event instances

The nominal scenario is the spec's §11 timeline, with the test kinds
standing in for the Alchemy objective and the unique hunt.

===========================================================================
*/
package servermission

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/honor"
)

/*
================
TestNominalCycle

Mission start 0/3 at a day reset, ending at the next one; a repeated key and a contribution
for another instance do not count; the third distinct key completes the
mission once at T; reminders at T+5 and T+9 min; the event starts at
T+10 and ends at T+70; the next mission starts at T+4 h (single-entry
pools repeat across the refill).
================
*/
func TestNominalCycle(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	h.expectNotices(CategoryMissionStart)
	m := h.mission()
	if m.Instance != 1 || m.Progress != 0 || m.Target != 3 || m.ExpiresAtMs != t0+24*msHour {
		t.Fatalf("mission = %+v", m)
	}
	if o := h.engine.Objective(); o == nil || o.Instance != 1 || o.Kind != KindTestCounter {
		t.Fatalf("objective = %+v", o)
	}

	h.contribute(1, "item:1", t0+1000)
	h.contribute(1, "item:1", t0+1500)
	h.contribute(9, "item:2", t0+1500)
	h.tick(t0 + 2000)
	if m := h.mission(); m.Progress != 1 {
		t.Fatalf("progress after a repeat and a stale instance = %d, want 1", m.Progress)
	}
	h.contribute(1, "item:2", t0+3000)
	h.tick(t0 + 4000)
	h.contribute(1, "item:3", t0+5000)
	success := t0 + 6000
	h.tick(success)
	h.expectNotices(CategoryMissionSuccess)
	m = h.mission()
	if m.Status != domain.ServerMissionSucceeded || m.Progress != 3 || m.CooldownUntilMs != success+4*msHour || m.Event != 1 {
		t.Fatalf("after the third item: %+v", m)
	}
	if h.engine.Objective() != nil {
		t.Fatal("a completed mission still takes contributions")
	}
	h.contribute(1, "item:4", success+500)
	h.tick(success + 1000)
	if m := h.mission(); m.Progress != 3 || m.Status != domain.ServerMissionSucceeded {
		t.Fatalf("a contribution after the success moved the mission: %+v", m)
	}
	h.expectNotices()

	h.tick(success + 5*msPerMinute)
	h.expectNotices(CategoryEventReminder)
	h.tick(success + 9*msPerMinute)
	h.expectNotices(CategoryEventReminder)
	h.tick(success + 10*msPerMinute)
	h.expectNotices(CategoryEventStart)
	if e := h.state().Events[0]; e.Status != domain.ServerEventRunning || e.StartedAtMs != success+10*msPerMinute {
		t.Fatalf("event = %+v", e)
	}
	h.tick(success + 70*msPerMinute - 1000)
	h.expectNotices()
	h.tick(success + 70*msPerMinute)
	h.expectNotices(CategoryEventEnd)
	h.tick(success + 4*msHour - 1000)
	h.expectNotices()
	h.tick(success + 4*msHour)
	h.expectNotices(CategoryMissionStart)
	if m := h.mission(); m.Instance != 2 || m.Definition != "m1" || m.Status != domain.ServerMissionActive {
		t.Fatalf("next mission = %+v", m)
	}
}

/*
================
TestExpiredMissionRotates

An incomplete mission fails at the day reset, draws no event, and the
next mission starts at once and runs the whole day.
================
*/
func TestExpiredMissionRotates(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	h.takeNotices()
	h.contribute(1, "a", t0+1000)
	h.tick(t0 + 24*msHour - 1000)
	h.expectNotices()
	h.tick(t0 + 24*msHour)
	h.expectNotices(CategoryMissionFailed, CategoryMissionStart)
	state := h.state()
	if state.Previous == nil || state.Previous.Status != domain.ServerMissionFailed || state.Previous.Event != 0 {
		t.Fatalf("previous = %+v", state.Previous)
	}
	if len(state.Events) != 0 || len(state.EventPool.Consumed) != 0 {
		t.Fatalf("a failure scheduled or consumed an event: %+v", state)
	}
	if m := state.Mission; m.Instance != 2 || m.ExpiresAtMs != t0+48*msHour || m.Progress != 0 {
		t.Fatalf("next mission = %+v", m)
	}
}

/*
================
TestNextDayReset

A mission day starts at 04:00 UTC, the hour Activity Honor's daily caps
restart: an instant at the reset runs to the next one, an instant just
before it ends at it.
================
*/
func TestNextDayReset(t *testing.T) {
	if dayResetHourUTC != honor.EarnDayResetHour {
		t.Fatalf("day reset %d h UTC, Activity Honor's %d h", dayResetHourUTC, honor.EarnDayResetHour)
	}
	cases := []struct{ now, want int64 }{
		{t0, t0 + 24*msHour},
		{t0 - 30_000, t0},
		{t0 + 1, t0 + 24*msHour},
		{t0 + 20*msHour, t0 + 24*msHour},
		{t0 - 4*msHour, t0},
		{0, dayResetMs},
		{-1, dayResetMs},
	}
	for _, c := range cases {
		if got := nextDayReset(c.now); got != c.want {
			t.Errorf("nextDayReset(%d) = %d, want %d", c.now, got, c.want)
		}
	}
}

/*
================
TestMissionsEndAtTheDayReset

Owner decision 2026-12-13: every mission ends at the next day reset. A
success late in the day still runs its cooldown, and the mission after
it is short; one a GM starts mid-day also ends at the reset; the day's
last mission fails there and a full-day one starts.
================
*/
func TestMissionsEndAtTheDayReset(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	h.takeNotices()
	success := t0 + 19*msHour
	for _, key := range []string{"a", "b", "c"} {
		h.contribute(1, key, success-1000)
	}
	h.tick(success)
	h.expectNotices(CategoryMissionSuccess)
	// The unlocked event runs its course before the cooldown ends.
	for _, at := range []int64{10, 70} {
		h.tick(success + at*msPerMinute)
	}
	h.tick(success + 4*msHour)
	h.takeNotices()
	if m := h.mission(); m.Instance != 2 || m.StartedAtMs != success+4*msHour || m.ExpiresAtMs != t0+24*msHour {
		t.Fatalf("mission after a late cooldown = %+v", m)
	}
	h.tick(t0 + 24*msHour)
	h.expectNotices(CategoryMissionFailed, CategoryMissionStart)
	if m := h.mission(); m.Instance != 3 || m.ExpiresAtMs != t0+48*msHour {
		t.Fatalf("mission after the reset = %+v", m)
	}
	if reply, ok := h.gm(t0+34*msHour, "start m1"); !ok {
		t.Fatalf("gm start: %s", reply)
	}
	h.tick(t0 + 34*msHour)
	if m := h.mission(); m.Instance != 4 || m.ExpiresAtMs != t0+48*msHour {
		t.Fatalf("mission a GM started mid-day = %+v", m)
	}
}

/*
================
TestLateContributionStillCounts

A contribution earned before the expiry counts even when the step that
applies it runs after the expiry.
================
*/
func TestLateContributionStillCounts(t *testing.T) {
	h := newHarness(t, `{"missions":[{"id":"m1","kind":"test-counter","name":"M","target":1}],
		"events":[{"id":"e1","kind":"test-timer","name":"E","params":{"durationSeconds":60}}]}`)
	h.tick(t0)
	h.contribute(1, "a", t0+24*msHour-1)
	h.contribute(1, "b", t0+24*msHour)
	h.tick(t0 + 24*msHour + 500)
	if m := h.mission(); m.Status != domain.ServerMissionSucceeded || m.Counted[0] != "a" {
		t.Fatalf("mission = %+v", m)
	}
}

/*
================
TestPoolsDrawWithoutRepeat

Three missions are each drawn once before any repeats; the round starts
over only when it is empty.
================
*/
func TestPoolsDrawWithoutRepeat(t *testing.T) {
	h := newHarness(t, `{"missions":[
		{"id":"m1","kind":"test-counter","name":"One","target":1},
		{"id":"m2","kind":"test-counter","name":"Two","target":1},
		{"id":"m3","kind":"test-counter","name":"Three","target":1}],
		"events":[{"id":"e1","kind":"test-timer","name":"E","params":{"durationSeconds":60}}]}`)
	now := t0
	h.tick(now)
	seen := map[string]int{}
	for round := 0; round < 3; round++ {
		seen[h.mission().Definition]++
		now += 24 * msHour
		h.tick(now)
	}
	if len(seen) != 3 {
		t.Fatalf("the first round drew %v, want each mission once", seen)
	}
	if consumed := h.state().MissionPool.Consumed; len(consumed) != 1 {
		t.Fatalf("after the refill the round holds %v, want the one drawn", consumed)
	}
}

/*
================
TestEventsRunConcurrently

An event longer than the cooldown keeps running while the next cycle
completes and schedules a second instance; both run at once and end on
their own clocks.
================
*/
func TestEventsRunConcurrently(t *testing.T) {
	h := newHarness(t, `{"cooldownMinutes":30,"reminderMinutes":[],
		"missions":[{"id":"m1","kind":"test-counter","name":"M","target":1}],
		"events":[{"id":"e1","kind":"test-timer","name":"E","preparationMinutes":0,"params":{"durationSeconds":7200}}]}`)
	h.tick(t0)
	h.contribute(1, "a", t0+1)
	h.tick(t0 + 1000)
	h.tick(t0 + 2000)
	h.tick(t0 + 30*msPerMinute + 1000)
	if m := h.mission(); m.Instance != 2 || m.Status != domain.ServerMissionActive {
		t.Fatalf("second mission = %+v", m)
	}
	h.contribute(2, "a", t0+30*msPerMinute+1500)
	h.tick(t0 + 30*msPerMinute + 2000)
	h.tick(t0 + 30*msPerMinute + 3000)
	events := h.state().Events
	if len(events) != 2 || events[0].Status != domain.ServerEventRunning || events[1].Status != domain.ServerEventRunning {
		t.Fatalf("events = %+v", events)
	}
	h.tick(t0 + 2*msHour + 1000)
	events = h.state().Events
	if events[0].Status != domain.ServerEventFinished || events[1].Status != domain.ServerEventRunning {
		t.Fatalf("the first instance did not end on its own clock: %+v", events)
	}
}

/*
================
TestReminderShorterPreparation

A reminder whose lead is not shorter than the preparation is skipped
from the outset; a step that comes late sends only the latest reminder.
================
*/
func TestReminderShorterPreparation(t *testing.T) {
	h := newHarness(t, `{"missions":[{"id":"m1","kind":"test-counter","name":"M","target":1}],
		"events":[{"id":"e1","kind":"test-timer","name":"E","preparationMinutes":3,"params":{"durationSeconds":60}}]}`)
	h.tick(t0)
	h.contribute(1, "a", t0+1)
	h.tick(t0 + 1000)
	h.takeNotices()
	reminders := h.state().Events[0].Reminders
	if reminders[0].Status != domain.ServerReminderSkipped || reminders[1].Status != domain.ServerReminderPending {
		t.Fatalf("reminders = %+v", reminders)
	}
	h.tick(t0 + 1000 + 2*msPerMinute + 30_000)
	h.expectNotices(CategoryEventReminder)
}

/*
================
TestStepPacing

Between two steps a tick does nothing: a contribution waits for the
next second.
================
*/
func TestStepPacing(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	h.contribute(1, "a", t0+10)
	h.tick(t0 + 500)
	if m := h.mission(); m.Progress != 0 {
		t.Fatalf("a tick inside the second stepped: %+v", m)
	}
	h.tick(t0 + 1000)
	if m := h.mission(); m.Progress != 1 {
		t.Fatalf("the next second did not step: %+v", m)
	}
}
