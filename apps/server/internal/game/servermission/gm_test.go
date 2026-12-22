/*
===========================================================================

gm_test.go - /mission: the owner's F9 commands and their safeguards,
reload (F3) and the lane's hand-off to the tick

===========================================================================
*/
package servermission

import (
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/testsupport/wait"
)

// twoMissionConfig has two missions, so a forced start is visible in the
// pool.
const twoMissionConfig = `{
	"missions": [{"id": "m1", "kind": "test-counter", "name": "One", "target": 3},
		{"id": "m2", "kind": "test-counter", "name": "Two", "target": 5}],
	"events": [{"id": "e1", "kind": "test-timer", "name": "E", "params": {"durationSeconds": 3600}},
		{"id": "e2", "kind": "test-timer", "name": "F", "params": {"durationSeconds": 3600}}]
}`

/*
================
expectGM
================
*/
func expectGM(t *testing.T, h *harness, nowMs int64, text string, wantOK bool) string {
	t.Helper()
	reply, ok := h.gm(nowMs, text)
	if ok != wantOK {
		t.Fatalf("/mission %s = %q (%v), want ok %v", text, reply, ok, wantOK)
	}
	return reply
}

/*
================
TestGMStartReplacesActive

During a cooldown a forced start opens the next cycle and consumes its
entry. Over an active mission it replaces it: the replaced mission ends
without an event or a cooldown, the event already scheduled goes on,
and a late contribution to the replaced instance does not reach the new
one.
================
*/
func TestGMStartReplacesActive(t *testing.T) {
	h := newHarness(t, twoMissionConfig)
	h.tick(t0)
	other := "m1"
	if h.mission().Definition == "m1" {
		other = "m2"
	}
	expectGM(t, h, t0+100, "complete", true)
	h.takeNotices()
	expectGM(t, h, t0+200, "start nosuch", false)
	expectGM(t, h, t0+200, "start "+other, true)
	h.expectNotices(CategoryMissionStart)
	state := h.state()
	if m := state.Mission; m.Definition != other || !m.Forced || m.Instance != 2 {
		t.Fatalf("forced mission = %+v", m)
	}
	if len(state.MissionPool.Consumed) != 2 || len(state.Events) != 1 || state.Events[0].Status != domain.ServerEventScheduled {
		t.Fatalf("pool %v, events %+v", state.MissionPool.Consumed, state.Events)
	}

	h.contribute(2, "a", t0+250)
	h.tick(t0 + 1000)
	reply := expectGM(t, h, t0+1100, "start "+other, true)
	if !strings.Contains(reply, "mission 2 ("+other+") replaced at 1/") {
		t.Fatalf("reply = %q", reply)
	}
	h.expectNotices(CategoryMissionStart)
	h.contribute(2, "b", t0+1050)
	h.tick(t0 + 2000)
	state = h.state()
	if p := state.Previous; p == nil || p.Instance != 2 || p.Status != domain.ServerMissionReplaced || p.CooldownUntilMs != 0 || p.Event != 0 {
		t.Fatalf("replaced mission = %+v", p)
	}
	if m := state.Mission; m.Instance != 3 || m.Status != domain.ServerMissionActive || m.Progress != 0 {
		t.Fatalf("replacing mission = %+v", m)
	}
	if len(state.Events) != 1 || state.Events[0].Status != domain.ServerEventScheduled || len(state.EventPool.Consumed) != 1 {
		t.Fatalf("events %+v, pool %v", state.Events, state.EventPool.Consumed)
	}
}

/*
================
TestGMCompleteUnlocksAnEvent

A forced completion draws and consumes an event like a natural one; a
second completion is refused.
================
*/
func TestGMCompleteUnlocksAnEvent(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	h.takeNotices()
	reply := expectGM(t, h, t0+100, "complete", true)
	if !strings.Contains(reply, "event instance 1") {
		t.Fatalf("reply = %q", reply)
	}
	h.expectNotices(CategoryMissionSuccess)
	expectGM(t, h, t0+200, "complete", false)
	if pool := h.state().EventPool.Consumed; len(pool) != 1 {
		t.Fatalf("event pool = %v", pool)
	}
}

/*
================
TestGMFailRotates

A forced failure draws no event and starts the next mission.
================
*/
func TestGMFailRotates(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	h.takeNotices()
	expectGM(t, h, t0+100, "fail", true)
	h.expectNotices(CategoryMissionFailed, CategoryMissionStart)
	state := h.state()
	if state.Mission.Instance != 2 || len(state.Events) != 0 || len(state.EventPool.Consumed) != 0 {
		t.Fatalf("after /mission fail: %+v", state)
	}
}

/*
================
TestGMProgressBypassesDedup

Manual progress adds no key, so it never blocks a real contribution, and
it completes through the normal transition.
================
*/
func TestGMProgressBypassesDedup(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	h.takeNotices()
	expectGM(t, h, t0+100, "progress 0", false)
	expectGM(t, h, t0+100, "progress 2", true)
	if m := h.mission(); m.Progress != 2 || len(m.Counted) != 0 {
		t.Fatalf("after /mission progress 2: %+v", m)
	}
	expectGM(t, h, t0+200, "progress 5", true)
	h.expectNotices(CategoryMissionSuccess)
	if m := h.mission(); m.Progress != 3 || m.Status != domain.ServerMissionSucceeded || m.Event != 1 {
		t.Fatalf("after the overflow: %+v", m)
	}
}

/*
================
TestGMSkipCooldown

The cooldown ends at once and the next mission starts; the scheduled
event keeps its own clock.
================
*/
func TestGMSkipCooldown(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	expectGM(t, h, t0+100, "skipcooldown", false)
	expectGM(t, h, t0+100, "complete", true)
	h.takeNotices()
	expectGM(t, h, t0+200, "skipcooldown", true)
	h.expectNotices(CategoryMissionStart)
	state := h.state()
	if state.Mission.Instance != 2 || state.Events[0].Status != domain.ServerEventScheduled {
		t.Fatalf("after /mission skipcooldown: %+v", state)
	}
}

/*
================
TestGMCancelEvent

A cancelled instance is released by its handler, is not returned to its
pool, and cannot be cancelled twice.
================
*/
func TestGMCancelEvent(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	expectGM(t, h, t0+100, "complete", true)
	h.takeNotices()
	expectGM(t, h, t0+200, "cancel x", false)
	expectGM(t, h, t0+200, "cancel 7", false)
	expectGM(t, h, t0+200, "cancel 1", true)
	h.expectNotices()
	expectGM(t, h, t0+300, "cancel 1", false)
	state := h.state()
	if state.Events[0].Status != domain.ServerEventCancelled || state.Events[0].CancelReason != CancelGM || len(state.EventPool.Consumed) != 1 {
		t.Fatalf("after /mission cancel: %+v", state)
	}
	if len(h.cancels) != 1 || h.cancels[0] != "1:gm" {
		t.Fatalf("handler cancellations = %v", h.cancels)
	}
}

/*
================
TestGMReloadAppliesNextCycle

F3: a reload that fails keeps the configuration in force; one that loads
changes nothing in the running cycle (its frozen snapshot) and applies
from the next mission.
================
*/
func TestGMReloadAppliesNextCycle(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	h.config = `{"missions": []}`
	expectGM(t, h, t0+100, "reload", false)
	h.config = strings.Replace(testConfig, `"target": 3`, `"target": 7`, 1)
	expectGM(t, h, t0+100, "reload", true)
	if m := h.mission(); m.Target != 3 {
		t.Fatalf("the running mission took the reload: %+v", m)
	}
	expectGM(t, h, t0+200, "progress 3", true)
	expectGM(t, h, t0+300, "skipcooldown", true)
	if m := h.mission(); m.Target != 7 || m.Instance != 2 {
		t.Fatalf("the next mission = %+v", m)
	}
}

/*
================
TestConfiguredFollowsAcceptedFile

The public guide must recover from a bad boot file and keep its last
valid answer when a subsequent reload is refused.
================
*/
func TestConfiguredFollowsAcceptedFile(t *testing.T) {
	h := newHarness(t, "{}")
	if h.engine.Configured() {
		t.Fatal("invalid boot file exposed to the guide")
	}
	h.config = testConfig
	expectGM(t, h, t0, "reload", true)
	if !h.engine.Configured() {
		t.Fatal("valid reload did not enable the guide")
	}
	h.config = "{}"
	expectGM(t, h, t0, "reload", false)
	if !h.engine.Configured() {
		t.Fatal("refused reload hid the valid file")
	}
}

/*
================
TestGMStatus
================
*/
func TestGMStatus(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	reply, ok := h.engine.GM("status")
	if !ok || !strings.Contains(reply, "mission 1 m1 active 0/3") {
		t.Fatalf("status = %q", reply)
	}
}

/*
================
TestGMQueueHandOff

The lane's call waits for the tick; a command the tick has not taken
when the wait ends is withdrawn and never applied late.
================
*/
func TestGMQueueHandOff(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	done := make(chan bool, 1)
	go func() {
		_, ok := h.engine.GM("progress 1")
		done <- ok
	}()
	var ok bool
	wait.Eventually(t, time.Second, "the queued command to be applied", func() bool {
		h.engine.Tick(t0 + 100)
		select {
		case ok = <-done:
			return true
		default:
			return false
		}
	})
	if !ok || h.mission().Progress != 1 {
		t.Fatalf("queued /mission progress: ok %v, %+v", ok, h.mission())
	}

	h.engine.replyWait = time.Millisecond
	if _, ok := h.engine.GM("progress 1"); ok {
		t.Fatal("a command no tick took was reported applied")
	}
	h.engine.Tick(t0 + 200)
	if m := h.mission(); m.Progress != 1 {
		t.Fatalf("a withdrawn command was applied late: %+v", m)
	}
}
