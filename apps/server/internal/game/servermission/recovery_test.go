/*
===========================================================================

recovery_test.go - restarts, the feature-off reset and failed saves

The owner's F4, F5, F6 and F8, and the store's commit-or-revert seen
from the engine: a step whose state was not kept emits nothing and is
computed again.

===========================================================================
*/
package servermission

import (
	"errors"
	"sync"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
succeededHarness

A harness whose mission 1 completed at t0+1000 (event 1 due at T+10).
================
*/
func succeededHarness(t *testing.T) *harness {
	h := newHarness(t, testConfig)
	h.tick(t0)
	for _, key := range []string{"a", "b", "c"} {
		h.contribute(1, key, t0+1)
	}
	h.tick(t0 + 1000)
	h.takeNotices()
	return h
}

/*
================
TestFirstBootGenerationIsReadFromOpen

A division never run is reset by its first boot step (generation 0 to
1): producers read 1 from Open on, before that step, and still after it.
================
*/
func TestFirstBootGenerationIsReadFromOpen(t *testing.T) {
	h := newHarness(t, testConfig)
	if got := h.engine.Generation(); got != 1 || h.state().Generation != 0 {
		t.Fatalf("before the first boot step: producers read %d, state %d", got, h.state().Generation)
	}
	h.tick(t0)
	if got := h.engine.Generation(); got != 1 || h.state().Generation != 1 {
		t.Fatalf("after the first boot step: producers read %d, state %d", got, h.state().Generation)
	}
}

/*
================
TestRestartKeepsProgress

A restart with the feature on all along resets nothing: the same
instance, its progress and its counted keys.
================
*/
func TestRestartKeepsProgress(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	h.contribute(1, "a", t0+1)
	h.tick(t0 + 1000)
	h.takeNotices()
	h.open()
	h.tick(t0 + 5000)
	h.expectNotices()
	m := h.mission()
	if m.Instance != 1 || m.Progress != 1 || len(m.Counted) != 1 || h.state().Generation != 1 {
		t.Fatalf("after a restart: %+v (generation %d)", m, h.state().Generation)
	}
	if got := h.engine.Generation(); got != 1 {
		t.Fatalf("producers read generation %d after a restart, want 1", got)
	}
	h.contribute(1, "a", t0+6000)
	h.tick(t0 + 7000)
	if m := h.mission(); m.Progress != 1 {
		t.Fatalf("a counted key counted again after the restart: %+v", m)
	}
}

/*
================
TestRestartCancelsRunningEvent

F4: an event running at the stop is cancelled at boot, quietly; it stays
consumed and the cooldown keeps its deadline.
================
*/
func TestRestartCancelsRunningEvent(t *testing.T) {
	h := succeededHarness(t)
	cooldown := h.mission().CooldownUntilMs
	h.tick(t0 + 1000 + 10*msPerMinute)
	h.takeNotices()
	h.open()
	h.tick(t0 + 1000 + 20*msPerMinute)
	h.expectNotices()
	event := h.state().Events[0]
	if event.Status != domain.ServerEventCancelled || event.CancelReason != CancelRestart {
		t.Fatalf("event = %+v", event)
	}
	if len(h.cancels) != 1 || h.cancels[0] != "1:restart" {
		t.Fatalf("handler cancellations = %v", h.cancels)
	}
	if m := h.mission(); m.CooldownUntilMs != cooldown || len(h.state().EventPool.Consumed) != 1 {
		t.Fatalf("cooldown %d (want %d), pool %v", m.CooldownUntilMs, cooldown, h.state().EventPool.Consumed)
	}
}

/*
================
TestRestartCancelsMissedStart

An event whose start passed while the server was down is cancelled
without replay.
================
*/
func TestRestartCancelsMissedStart(t *testing.T) {
	h := succeededHarness(t)
	h.open()
	h.tick(t0 + 1000 + 30*msPerMinute)
	h.expectNotices()
	if event := h.state().Events[0]; event.Status != domain.ServerEventCancelled || event.CancelReason != CancelMissedStart {
		t.Fatalf("event = %+v", event)
	}
}

/*
================
TestRestartSkipsMissedReminders

F8: a reminder whose time passed during the downtime is skipped, the
next one and the start go out normally.
================
*/
func TestRestartSkipsMissedReminders(t *testing.T) {
	h := succeededHarness(t)
	h.open()
	h.tick(t0 + 1000 + 6*msPerMinute)
	h.expectNotices()
	h.tick(t0 + 1000 + 9*msPerMinute)
	h.expectNotices(CategoryEventReminder)
	h.tick(t0 + 1000 + 10*msPerMinute)
	h.expectNotices(CategoryEventStart)
	if r := h.state().Events[0].Reminders; r[0].Status != domain.ServerReminderSkipped || r[1].Status != domain.ServerReminderSent {
		t.Fatalf("reminders = %+v", r)
	}
}

/*
================
TestRestartAfterExpiry

F5: a mission that expired during the downtime fails silently and a new
one starts at boot, until the next day reset; the missed cycles are not
replayed.
================
*/
func TestRestartAfterExpiry(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	h.takeNotices()
	h.open()
	boot := t0 + 75*msHour
	h.tick(boot)
	h.expectNotices(CategoryMissionStart)
	state := h.state()
	if state.Previous == nil || state.Previous.Status != domain.ServerMissionFailed || state.Previous.Instance != 1 {
		t.Fatalf("previous = %+v", state.Previous)
	}
	if m := state.Mission; m.Instance != 2 || m.StartedAtMs != boot || m.ExpiresAtMs != t0+96*msHour {
		t.Fatalf("mission = %+v", m)
	}
}

/*
================
TestReenableResets

F6: a feature-off boot marked the record; the next enabled boot resets
mission, events, cooldown and pools, releases live events, and carries
the instance counters on.
================
*/
func TestReenableResets(t *testing.T) {
	h := succeededHarness(t)
	h.contribute(1, "late", t0+1500)
	h.store.markDisabled()
	h.open()
	if got := h.engine.Generation(); got != 2 {
		t.Fatalf("producers read generation %d before the boot step's reset, want the reset's 2", got)
	}
	h.tick(t0 + 2*msHour)
	h.expectNotices(CategoryMissionStart)
	state := h.state()
	if state.Generation != 2 || !state.Enabled || len(state.Events) != 0 || state.Previous != nil {
		t.Fatalf("after the reset: %+v", state)
	}
	if got := h.engine.Generation(); got != 2 {
		t.Fatalf("producers read generation %d after the reset, want 2", got)
	}
	if len(state.EventPool.Consumed) != 0 || len(state.MissionPool.Consumed) != 1 {
		t.Fatalf("pools after the reset: %+v / %+v", state.MissionPool, state.EventPool)
	}
	if m := state.Mission; m.Instance != 2 || m.Progress != 0 || state.NextEventInstance != 1 {
		t.Fatalf("mission %+v, next event instance %d", m, state.NextEventInstance)
	}
	if len(h.cancels) != 1 || h.cancels[0] != "1:reset" {
		t.Fatalf("handler cancellations = %v", h.cancels)
	}
	if plane := h.store.ServerMissions(testDivision); len(plane.Outbox) != 0 {
		t.Fatalf("the old outbox survived the reset: %+v", plane.Outbox)
	}
}

/*
================
TestFailedSaveRetries

A step whose save fails emits nothing and changes nothing; once the
store heals the same transition goes out once.
================
*/
func TestFailedSaveRetries(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	h.takeNotices()
	for _, key := range []string{"a", "b", "c"} {
		h.contribute(1, key, t0+1)
	}
	h.store.fail = errors.New("disk on fire")
	h.tick(t0 + 1000)
	h.tick(t0 + 2000)
	h.expectNotices()
	if m := h.mission(); m.Status != domain.ServerMissionActive || h.engine.Objective() == nil {
		t.Fatalf("an unkept step was adopted: %+v", m)
	}
	h.store.fail = nil
	h.tick(t0 + 3000)
	h.expectNotices(CategoryMissionSuccess)
	h.tick(t0 + 4000)
	h.expectNotices()
	if events := h.state().Events; len(events) != 1 {
		t.Fatalf("events = %+v", events)
	}
}

/*
================
TestConcurrentContributions

Producers on many goroutines queue contributions (half of them repeats)
while the engine steps: the mission completes exactly once, at its
target, and only distinct keys are counted.
================
*/
func TestConcurrentContributions(t *testing.T) {
	h := newHarness(t, `{"missions":[{"id":"m1","kind":"test-counter","name":"M","target":40}],
		"events":[{"id":"e1","kind":"test-timer","name":"E","params":{"durationSeconds":60}}]}`)
	h.tick(t0)
	h.takeNotices()
	var wg sync.WaitGroup
	for p := 0; p < 8; p++ {
		wg.Add(1)
		go func(p int) {
			defer wg.Done()
			for i := 0; i < 20; i++ {
				h.contribute(1, string(rune('a'+(p*20+i)%60)), t0+1)
			}
		}(p)
	}
	now := t0
	for i := 0; i < 50; i++ {
		now += 1000
		h.tick(now)
	}
	wg.Wait()
	for i := 0; i < 3; i++ {
		now += 1000
		h.tick(now)
	}
	h.expectNotices(CategoryMissionSuccess)
	m := h.mission()
	if m.Progress != 40 || len(m.Counted) != 40 || len(h.state().Events) != 1 {
		t.Fatalf("mission = %d/%d with %d keys, %d events", m.Progress, m.Target, len(m.Counted), len(h.state().Events))
	}
}
