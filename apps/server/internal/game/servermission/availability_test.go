/*
===========================================================================

availability_test.go - mission kinds switched off on the shard

MissionAvailability: an unavailable kind's missions are left out of the
draw, refused by /mission start, and an active one is failed quietly at
the boot that finds its kind switched off (the F5 path). With nothing
available the engine waits without saving or announcing. An unavailable
event kind (EventAvailability) is never drawn and does not outlive a
restart.

===========================================================================
*/
package servermission

import (
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
)

// kindGated is a test mission kind that can be switched off.
const kindGated = "test-gated"

// gatedConfig holds an always-available mission (m1), a gated one (m2)
// and the test event.
const gatedConfig = `{
	"missions": [
		{"id": "m1", "kind": "test-counter", "name": "Counter", "target": 3},
		{"id": "m2", "kind": "test-gated", "name": "Gated", "target": 3}
	],
	"events": [{"id": "e1", "kind": "test-timer", "name": "Timer", "params": {"durationSeconds": 3600}}]
}`

// gatedOnlyConfig holds the gated mission alone.
const gatedOnlyConfig = `{
	"missions": [{"id": "m2", "kind": "test-gated", "name": "Gated", "target": 3}],
	"events": [{"id": "e1", "kind": "test-timer", "name": "Timer", "params": {"durationSeconds": 3600}}]
}`

/*
================
gatedCounter

The test counter with a switch.
================
*/
type gatedCounter struct {
	testCounter
	on *bool
}

func (g gatedCounter) Available() bool {
	return *g.on
}

/*
================
gatedHarness

A harness registering the gated kind; on is read at every check.
================
*/
func gatedHarness(t *testing.T, config string, on *bool) *harness {
	t.Helper()
	h := &harness{t: t, store: newMemoryStore(), config: config}
	h.adjust = func(handlers Handlers) {
		handlers.Missions[kindGated] = gatedCounter{on: on}
	}
	h.open()
	return h
}

/*
================
TestUnavailableMissionNotDrawn

Across several cycles only the available mission is drawn; the
unavailable one is never started.
================
*/
func TestUnavailableMissionNotDrawn(t *testing.T) {
	on := false
	h := gatedHarness(t, gatedConfig, &on)
	now := t0
	for cycle := 0; cycle < 4; cycle++ {
		h.tick(now)
		m := h.mission()
		if m.Definition != "m1" || m.Status != domain.ServerMissionActive {
			t.Fatalf("cycle %d: mission %+v, want m1 active", cycle, m)
		}
		if reply, ok := h.gm(now+1, "fail"); !ok {
			t.Fatalf("fail: %s", reply)
		}
		now += 2000
	}
}

/*
================
TestAvailableMissionStillDrawn

A kind that answers true is drawn like any other: both missions come up
within one round of the pool.
================
*/
func TestAvailableMissionStillDrawn(t *testing.T) {
	on := true
	h := gatedHarness(t, gatedConfig, &on)
	seen := map[string]bool{}
	now := t0
	for cycle := 0; cycle < 2; cycle++ {
		h.tick(now)
		seen[h.mission().Definition] = true
		h.gm(now+1, "fail")
		now += 2000
	}
	if !seen["m1"] || !seen["m2"] {
		t.Fatalf("drawn %v, want m1 and m2", seen)
	}
}

/*
================
TestNothingAvailableWaits

With every mission unavailable no mission starts, nothing is announced
and the state is not saved again tick after tick.
================
*/
func TestNothingAvailableWaits(t *testing.T) {
	on := false
	h := gatedHarness(t, gatedOnlyConfig, &on)
	h.tick(t0)
	revision := h.state().Revision
	for i := int64(1); i <= 5; i++ {
		h.tick(t0 + i*1000)
	}
	if m := h.state().Mission; m != nil {
		t.Fatalf("mission %+v started while none is available", m)
	}
	if got := h.state().Revision; got != revision {
		t.Fatalf("revision %d -> %d: the idle engine kept saving", revision, got)
	}
	h.expectNotices()
}

/*
================
TestGMStartRefusesUnavailable

/mission start names the unavailable kind and changes nothing: the
active mission goes on.
================
*/
func TestGMStartRefusesUnavailable(t *testing.T) {
	on := false
	h := gatedHarness(t, gatedConfig, &on)
	h.tick(t0)
	h.takeNotices()
	before := h.state().Revision
	reply, ok := h.gm(t0+1, "start m2")
	if ok || !strings.Contains(reply, "unavailable") || !strings.Contains(reply, kindGated) {
		t.Fatalf("start m2 = %q (%v), want an explicit unavailable refusal", reply, ok)
	}
	if m := h.mission(); m.Definition != "m1" || m.Status != domain.ServerMissionActive || h.state().Revision != before {
		t.Fatalf("after the refusal: %+v revision %d (was %d)", m, h.state().Revision, before)
	}
	h.expectNotices()
}

/*
================
TestRestartFailsUnavailableMission

The gated mission is active with progress; its kind is switched off
across a restart. The boot fails it quietly (no notice, no event, no
cooldown) and starts the available one until the next day reset.
================
*/
func TestRestartFailsUnavailableMission(t *testing.T) {
	on := true
	h := gatedHarness(t, gatedOnlyConfig, &on)
	h.tick(t0)
	h.store.append(domain.ServerMissionContribution{Instance: 1, Kind: kindGated, Key: "a", Amount: 1, AtMs: t0 + 1})
	h.tick(t0 + 1000)
	if m := h.mission(); m.Definition != "m2" || m.Progress != 1 {
		t.Fatalf("before the restart: %+v", m)
	}
	h.takeNotices()
	on = false
	h.config = gatedConfig
	h.open()
	boot := t0 + 5*msHour
	h.tick(boot)
	h.expectNotices(CategoryMissionStart)
	state := h.state()
	if p := state.Previous; p == nil || p.Definition != "m2" || p.Status != domain.ServerMissionFailed || p.EndedAtMs != boot || p.CooldownUntilMs != 0 || p.Event != 0 {
		t.Fatalf("previous = %+v, want m2 failed at the boot without event or cooldown", state.Previous)
	}
	if len(state.Events) != 0 {
		t.Fatalf("events = %+v, want none", state.Events)
	}
	if m := state.Mission; m.Definition != "m1" || m.Instance != 2 || m.StartedAtMs != boot || m.ExpiresAtMs != t0+24*msHour {
		t.Fatalf("mission = %+v, want m1 until the next day reset", m)
	}
}

/*
================
TestRestartUnavailableWithNothingElse

The same restart with no other mission: the gated one fails quietly and
the engine waits.
================
*/
func TestRestartUnavailableWithNothingElse(t *testing.T) {
	on := true
	h := gatedHarness(t, gatedOnlyConfig, &on)
	h.tick(t0)
	h.takeNotices()
	on = false
	h.open()
	h.tick(t0 + 5000)
	h.tick(t0 + 6000)
	h.expectNotices()
	if m := h.mission(); m.Instance != 1 || m.Status != domain.ServerMissionFailed {
		t.Fatalf("mission = %+v, want instance 1 failed and no new one", m)
	}
}

/*
================
TestRestartUnavailableReachedTargetSucceeds

The gated mission stands at 2/3 and its last contribution was kept in
the outbox before the stop; its kind is off at the next boot. The kept
contribution reaches the target first: the mission succeeds (an event,
a cooldown) instead of failing.
================
*/
func TestRestartUnavailableReachedTargetSucceeds(t *testing.T) {
	on := true
	h := gatedHarness(t, gatedOnlyConfig, &on)
	h.tick(t0)
	for _, key := range []string{"a", "b"} {
		h.store.append(domain.ServerMissionContribution{Instance: 1, Kind: kindGated, Key: key, Amount: 1, AtMs: t0 + 1})
	}
	h.tick(t0 + 1000)
	h.store.append(domain.ServerMissionContribution{Instance: 1, Kind: kindGated, Key: "c", Amount: 1, AtMs: t0 + 1500})
	h.takeNotices()
	on = false
	h.open()
	h.tick(t0 + 5000)
	state := h.state()
	m := state.Mission
	if m == nil || m.Instance != 1 || m.Status != domain.ServerMissionSucceeded || m.Progress != 3 || m.Event == 0 || m.CooldownUntilMs <= t0+5000 {
		t.Fatalf("mission = %+v, want instance 1 succeeded with an event and a cooldown", m)
	}
	if len(state.Events) != 1 {
		t.Fatalf("events = %+v, want the one the success unlocked", state.Events)
	}
}

// kindGatedEvent is a test event kind that can be switched off.
const kindGatedEvent = "test-gated-event"

// gatedEventConfig holds the test event (e1) and a gated one (e2).
const gatedEventConfig = `{
	"missions": [{"id": "m1", "kind": "test-counter", "name": "Counter", "target": 3}],
	"events": [
		{"id": "e1", "kind": "test-timer", "name": "Timer", "params": {"durationSeconds": 60}},
		{"id": "e2", "kind": "test-gated-event", "name": "Gated", "params": {"durationSeconds": 3600}}
	]
}`

// gatedEventOnlyConfig holds the gated event alone.
const gatedEventOnlyConfig = `{
	"missions": [{"id": "m1", "kind": "test-counter", "name": "Counter", "target": 3}],
	"events": [{"id": "e2", "kind": "test-gated-event", "name": "Gated", "params": {"durationSeconds": 3600}}]
}`

/*
================
gatedTimer

The test timer with a switch; it would go on after a restart.
================
*/
type gatedTimer struct {
	testTimer
	on *bool
}

func (g gatedTimer) Available() bool { return *g.on }

func (g gatedTimer) Resume(*EventRun) bool { return true }

/*
================
gatedEventHarness
================
*/
func gatedEventHarness(t *testing.T, config string, on *bool) *harness {
	t.Helper()
	h := &harness{t: t, store: newMemoryStore(), config: config}
	h.adjust = func(handlers Handlers) {
		handlers.Events[kindGatedEvent] = gatedTimer{on: on}
	}
	h.open()
	return h
}

/*
================
TestUnavailableEventNotDrawn

The mission begins while the kind is on. Switched off across a restart,
its event is not drawn from the snapshot that still lists it, over more
cycles than the round holds; on, both events come up.
================
*/
func TestUnavailableEventNotDrawn(t *testing.T) {
	for _, on := range []bool{false, true} {
		before := true
		h := gatedEventHarness(t, gatedEventConfig, &before)
		h.tick(t0)
		before = on
		h.open()
		seen := map[string]bool{}
		now := t0
		for cycle := 0; cycle < 4; cycle++ {
			h.tick(now + 1000)
			if reply, ok := h.gm(now+2000, "complete"); !ok {
				t.Fatalf("complete: %s", reply)
			}
			events := h.state().Events
			seen[events[len(events)-1].Definition] = true
			h.gm(now+3000, "skipcooldown")
			now += 10_000
		}
		if !seen["e1"] || seen["e2"] != on {
			t.Fatalf("on=%v: drawn %v", on, seen)
		}
	}
}

/*
================
TestRestartCancelsUnavailableEvent

A scheduled and a running event of a kind switched off across the
restart are both cancelled; left on, both are kept.
================
*/
func TestRestartCancelsUnavailableEvent(t *testing.T) {
	const second = int64(1000)
	for _, running := range []bool{false, true} {
		for _, stays := range []bool{false, true} {
			on := true
			h := gatedEventHarness(t, gatedEventOnlyConfig, &on)
			h.tick(t0)
			h.gm(t0+second, "complete")
			now := t0 + 2*second
			if running {
				now = h.state().Events[0].StartAtMs
			}
			h.tick(now)
			before := h.state().Events[0].Status
			if (before == domain.ServerEventRunning) != running {
				t.Fatalf("running=%v: before the restart %s", running, before)
			}
			on = stays
			h.open()
			h.tick(now + second)
			after := h.state().Events[0].Status
			if stays && after != before || !stays && after != domain.ServerEventCancelled {
				t.Fatalf("running=%v stays=%v: %s -> %s", running, stays, before, after)
			}
		}
	}
}

/*
================
TestNoAvailableEventIsSaid

The only event's kind is switched off across a restart. A success keeps
its cooldown, schedules nothing, and both GM replies say so.
================
*/
func TestNoAvailableEventIsSaid(t *testing.T) {
	for _, line := range []string{"complete", "progress 3"} {
		on := true
		h := gatedEventHarness(t, gatedEventOnlyConfig, &on)
		h.tick(t0)
		on = false
		h.open()
		h.tick(t0 + 1000)
		reply, ok := h.gm(t0+2000, line)
		if !ok || !strings.Contains(reply, "completed; no event is available") {
			t.Fatalf("%s = %q (%v)", line, reply, ok)
		}
		if m := h.mission(); m.Status != domain.ServerMissionSucceeded || m.Event != 0 || m.CooldownUntilMs <= t0+2000 || len(h.state().Events) != 0 {
			t.Fatalf("%s: mission %+v, events %+v", line, m, h.state().Events)
		}
	}
}
