/*
===========================================================================

display_test.go - the Enraged Unique Hunt's gauge

===========================================================================
*/
package enragedhunt

import (
	"encoding/json"
	"fmt"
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

The wave reached, the next wave while one is to come, the kills and
expiries, then each living unique with its build as a badge (STR red,
INT blue), its bare name and its region, linked to its map zone when
the event draws zones; a state kept before the region's name shows the
stand-in. No point is ever shown. The counter's unit is "alive" and the
folded line names the wave and the kills.
================
*/
func TestDisplayDetails(t *testing.T) {
	zoneAt := &Placement{RegionID: 0x5980, X: 900, Z: 1400}
	state := eventState{Uniques: []uniqueState{
		{Wave: 0, Build: buildSTR, Name: "[STR] Enraged A", Status: stateKilled},
		{Wave: 0, Build: buildINT, Name: "[INT] Enraged B", Status: stateActive, ZoneAt: zoneAt,
			At: Placement{RegionID: 0x5980, X: 914, Z: 1424, Zone: "Karakoram"}},
		{Wave: 1, Build: buildSTR, Name: "[STR] Enraged C", Status: stateExpired},
		{Wave: 1, Build: buildINT, Name: "[INT] Enraged D", Status: stateScheduled, DueAtMs: 9000},
		{Wave: 2, Build: buildSTR, Name: "[STR] Enraged E", Status: stateActive},
		{Wave: 2, Build: buildINT, Name: "[INT] Enraged F", Status: stateExpiring, ZoneAt: zoneAt},
	}}
	data, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	want := []servermission.DetailRow{
		{Label: "Wave", Value: "3/3"},
		{Label: "Next wave", UntilMs: 9000},
		{Label: "Killed", Value: "1"},
		{Label: "Expired", Value: "1"},
		{Label: "Enraged B", Value: "Karakoram", Badge: "INT", BadgeTone: servermission.ToneInfo, Zone: 1},
		{Label: "Enraged E", Value: UnknownZone, Badge: "STR", BadgeTone: servermission.ToneBad},
		{Label: "Enraged F", Value: UnknownZone, Badge: "INT", BadgeTone: servermission.ToneInfo, Zone: 2},
	}
	def := servermission.EventDef{Params: json.RawMessage(`{"mapZone":{"radiusMetres":300}}`)}
	progress := Handler{MapZones: true}.Display(def, data)
	if fmt.Sprint(progress.Details) != fmt.Sprint(want) {
		t.Fatalf("details = %+v, want %+v", progress.Details, want)
	}
	if progress.Unit != "alive" || progress.Summary != "Wave 3/3 · 1 killed" || len(progress.Zones) != 2 {
		t.Fatalf("unit %q, summary %q, %d zones", progress.Unit, progress.Summary, len(progress.Zones))
	}
	if rows := (Handler{}).Display(servermission.EventDef{}, data).Details; rows[4].Zone != 0 || rows[6].Zone != 0 {
		t.Fatalf("zone links without map zones: %+v", rows)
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
	if len(details) != 5 || details[0].Value != "2/2" || details[1].Label != "Killed" || details[1].Value != "1" ||
		details[2].Label != "Expired" || details[2].Value != "1" || details[3].Value != testZone || details[4].Value != testZone {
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
