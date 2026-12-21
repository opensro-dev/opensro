/*
===========================================================================

display_test.go - the Enraged Unique Hunt's gauge

===========================================================================
*/
package enragedhunt

import (
	"encoding/json"
	"testing"

	"opensro.online/server/internal/game/servermission"
)

/*
================
TestDisplayCountsTheLivingUniques

Alive are the active and expiring uniques; the total leaves out the
failed and cancelled ones, which never stood in the world.
================
*/
func TestDisplayCountsTheLivingUniques(t *testing.T) {
	state := eventState{Uniques: []uniqueState{
		{Status: stateScheduled}, {Status: stateSearching}, {Status: stateSpawning},
		{Status: stateActive}, {Status: stateExpiring}, {Status: stateKilled}, {Status: stateExpired},
		{Status: stateFailed}, {Status: stateCancelled},
	}}
	data, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	got := Handler{}.Display(servermission.EventDef{}, data)
	if got.Done != 2 || got.Total != 7 || got.EndsAtMs != 0 || len(got.Details) != 0 {
		t.Fatalf("display = %+v, want 2/7", got)
	}
	if got := (Handler{}).Display(servermission.EventDef{}, json.RawMessage(`{`)); got.Total != 0 {
		t.Fatalf("a bad state shows %+v", got)
	}
}

/*
================
TestGaugeFollowsTheHunt

On the division's sync: 0/4 before the first spawn, 2/4 once the
first wave stands, 4/4 with the second, 3/4 after a kill, and 2/4 once
the first wave's survivor has expired (the second wave still stands).
================
*/
func TestGaugeFollowsTheHunt(t *testing.T) {
	h := newHarness(t, 1)
	instance := h.startHunt(divisionA, t0)
	gauge := func(nowMs int64) (int64, int64) {
		t.Helper()
		var v servermission.View
		if err := json.Unmarshal(h.engines[divisionA].Snapshot(nowMs), &v); err != nil {
			t.Fatal(err)
		}
		for _, e := range v.Events {
			if e.Instance == instance {
				return e.Done, e.Total
			}
		}
		t.Fatalf("no hunt %d in the sync", instance)
		return 0, 0
	}
	if done, total := gauge(t0 + engineStepMs); done != 0 || total != 4 {
		t.Fatalf("before the first spawn = %d/%d, want 0/4", done, total)
	}
	h.run(divisionA, t0+tickMs, t0+2*tickMs)
	if done, total := gauge(t0 + 2*tickMs); done != 2 || total != 4 {
		t.Fatalf("first wave = %d/%d, want 2/4", done, total)
	}
	h.run(divisionA, t0+3*tickMs, t0+16*msPerMinute)
	if done, total := gauge(t0 + 16*msPerMinute); done != 4 || total != 4 {
		t.Fatalf("both waves = %d/%d, want 4/4", done, total)
	}
	h.world.kill(divisionA, Key(instance, 0), t0+20*msPerMinute)
	h.run(divisionA, t0+16*msPerMinute+tickMs, t0+21*msPerMinute)
	if done, total := gauge(t0 + 21*msPerMinute); done != 3 || total != 4 {
		t.Fatalf("after a kill = %d/%d, want 3/4", done, total)
	}
	h.run(divisionA, t0+21*msPerMinute+tickMs, t0+61*msPerMinute)
	if done, total := gauge(t0 + 61*msPerMinute); done != 2 || total != 4 {
		t.Fatalf("after the first wave's hour = %d/%d, want 2/4", done, total)
	}
}
