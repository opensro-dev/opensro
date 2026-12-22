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
	if got.Done != 2 || got.Total != 7 || got.EndsAtMs != 0 {
		t.Fatalf("display = %+v, want 2/7", got)
	}
	if got := (Handler{}).Display(servermission.EventDef{}, json.RawMessage(`{`)); got.Total != 0 {
		t.Fatalf("a bad state shows %+v", got)
	}
}

/*
================
TestDisplayDetails

The wave reached, the next wave while one is to come, the kills, then
each living unique with its region; a state kept before the region's
name shows the stand-in. No point is ever shown.
================
*/
func TestDisplayDetails(t *testing.T) {
	state := eventState{Uniques: []uniqueState{
		{Wave: 0, Name: "[STR] Enraged A", Status: stateKilled},
		{Wave: 0, Name: "[INT] Enraged B", Status: stateActive, At: Placement{RegionID: 0x5980, X: 914, Z: 1424, Zone: "Karakoram"}},
		{Wave: 1, Name: "[STR] Enraged C", Status: stateScheduled, DueAtMs: 9000},
		{Wave: 1, Name: "[INT] Enraged D", Status: stateScheduled, DueAtMs: 9000},
		{Wave: 2, Name: "[STR] Enraged E", Status: stateScheduled, DueAtMs: 12000},
		{Wave: 2, Name: "[INT] Enraged F", Status: stateExpiring},
	}}
	data, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	want := []servermission.DetailRow{
		{Label: "Wave", Value: "2/3"},
		{Label: "Next wave", UntilMs: 9000},
		{Label: "Killed", Value: "1"},
		{Label: "[INT] Enraged B", Value: "Karakoram"},
		{Label: "[INT] Enraged F", Value: UnknownZone},
	}
	got := Handler{}.Display(servermission.EventDef{}, data).Details
	if len(got) != len(want) {
		t.Fatalf("details = %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("row %d = %+v, want %+v", i, got[i], want[i])
		}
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
		e := h.eventView(divisionA, instance, nowMs)
		return e.Done, e.Total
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
	details := h.eventView(divisionA, instance, t0+61*msPerMinute).Details
	if len(details) != 4 || details[0].Value != "2/2" || details[1].Label != "Killed" || details[1].Value != "1" ||
		details[2].Value != testZone || details[3].Value != testZone {
		t.Fatalf("details once the second wave stands alone = %+v", details)
	}
}

/*
================
harness.eventView

The hunt's event as the division's sync shows it to the client.
================
*/
func (h *harness) eventView(division string, instance, nowMs int64) servermission.EventView {
	h.t.Helper()
	var v servermission.View
	if err := json.Unmarshal(h.engines[division].Snapshot(nowMs), &v); err != nil {
		h.t.Fatal(err)
	}
	for _, e := range v.Events {
		if e.Instance == instance {
			return e
		}
	}
	h.t.Fatalf("no hunt %d in the sync", instance)
	return servermission.EventView{}
}
