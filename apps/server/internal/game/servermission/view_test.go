/*
===========================================================================

view_test.go - the client sync the engine publishes (view.go)

===========================================================================
*/
package servermission

import (
	"encoding/json"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
takeSyncs
================
*/
func (h *harness) takeSyncs() []Sync {
	out := h.syncs
	h.syncs = nil
	return out
}

/*
================
decodeView
================
*/
func decodeView(t *testing.T, body []byte) View {
	t.Helper()
	var v View
	if err := json.Unmarshal(body, &v); err != nil || v.Kind != SyncState {
		t.Fatalf("state sync %s: %v", body, err)
	}
	return v
}

/*
================
TestSyncFollowsTheCycle

A mission start publishes the whole state with the mission and no
event; a contribution publishes only the count; the success publishes
the whole state with the revealed event; the running test timer shows
its end; every sync carries a higher revision than the one before.
================
*/
func TestSyncFollowsTheCycle(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	syncs := h.takeSyncs()
	if len(syncs) != 1 || syncs[0].Progress || syncs[0].Division != testDivision {
		t.Fatalf("mission start syncs = %+v", syncs)
	}
	start := decodeView(t, syncs[0].Payload)
	if start.Mission == nil || start.Mission.Name != "Alchemy Challenge" || start.Mission.Target != 3 ||
		start.Mission.ExpiresAtMs != t0+24*msHour || len(start.Events) != 0 || start.ServerNowMs != t0 {
		t.Fatalf("mission start view = %+v", start)
	}

	h.contribute(1, "item:1", t0+500)
	h.tick(t0 + 1000)
	syncs = h.takeSyncs()
	if len(syncs) != 1 || !syncs[0].Progress {
		t.Fatalf("contribution syncs = %+v", syncs)
	}
	var progress ProgressView
	if err := json.Unmarshal(syncs[0].Payload, &progress); err != nil || progress.Kind != SyncProgress ||
		progress.Instance != 1 || progress.Progress != 1 || progress.Revision <= start.Revision {
		t.Fatalf("progress sync %s: %v", syncs[0].Payload, err)
	}

	h.tick(t0 + 2000)
	if syncs := h.takeSyncs(); len(syncs) != 0 {
		t.Fatalf("a step that changed nothing published %d syncs", len(syncs))
	}

	h.contribute(1, "item:2", t0+2500)
	h.contribute(1, "item:3", t0+2600)
	success := t0 + 3000
	h.tick(success)
	syncs = h.takeSyncs()
	if len(syncs) != 1 || syncs[0].Progress {
		t.Fatalf("success syncs = %+v", syncs)
	}
	won := decodeView(t, syncs[0].Payload)
	if won.Mission.Status != domain.ServerMissionSucceeded || won.Mission.CooldownUntilMs != success+4*msHour ||
		len(won.Events) != 1 || won.Events[0].Name != "Enraged Unique Hunt" ||
		won.Events[0].Status != domain.ServerEventScheduled || won.Events[0].ScheduledAtMs != success ||
		won.Events[0].StartAtMs != success+10*msPerMinute || won.Revision <= progress.Revision {
		t.Fatalf("success view = %+v", won)
	}

	h.tick(success + 10*msPerMinute)
	running := decodeView(t, h.takeSyncs()[0].Payload)
	if e := running.Events[0]; e.Status != domain.ServerEventRunning || e.EndsAtMs != success+70*msPerMinute {
		t.Fatalf("running event view = %+v", e)
	}
	// The test timer's details: its duration, and its halfway point for
	// the client to count down to (its end is EndsAtMs, not a detail).
	want := []DetailView{{Label: "Duration", Value: "60:00", Tone: ToneMuted},
		{Label: "Halfway", UntilMs: success + 40*msPerMinute}}
	if got := running.Events[0].Details; len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("running event details = %+v", got)
	}
}

/*
================
TestSnapshotHidesTheEventUntilSuccess

A login during an active mission sees the mission and no event, even
with the event pool configured.
================
*/
func TestSnapshotHidesTheEventUntilSuccess(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	body := h.engine.Snapshot(t0 + 5000)
	v := decodeView(t, body)
	if v.Mission == nil || v.Mission.Status != domain.ServerMissionActive || len(v.Events) != 0 ||
		v.ServerNowMs != t0+5000 || strings.Contains(string(body), "Enraged") {
		t.Fatalf("snapshot = %s", body)
	}
}

/*
================
TestViewCutsLongText

The operator file's text is cut to its byte budget on a rune boundary.
================
*/
func TestViewCutsLongText(t *testing.T) {
	long := strings.Repeat("é", viewNameBytesMax)
	if got := cutText(long, viewNameBytesMax); len(got) != viewNameBytesMax || !strings.HasPrefix(long, got) {
		t.Fatalf("cut = %d bytes", len(got))
	}
	odd := "a" + long
	if got := cutText(odd, viewNameBytesMax); len(got) != viewNameBytesMax-1 {
		t.Fatalf("cut through a rune: %d bytes", len(got))
	}
}

/*
================
TestDetailRowsAreBounded

A kind's detail rows go out at most DetailRowsMax, text cut, an unknown
tone plain; none at all is no field.
================
*/
func TestDetailRowsAreBounded(t *testing.T) {
	if got := detailViewsOf(nil, nil); got != nil {
		t.Fatalf("no rows = %+v", got)
	}
	rows := make([]DetailRow, DetailRowsMax+4)
	for i := range rows {
		rows[i] = DetailRow{Label: strings.Repeat("x", viewDetailBytesMax+8), Tone: "loud", UntilMs: -1}
	}
	rows[1].Tone = ToneBad
	got := detailViewsOf(rows, nil)
	if len(got) != DetailRowsMax || len(got[0].Label) != viewDetailBytesMax || got[0].Tone != TonePlain ||
		got[1].Tone != ToneBad || got[0].UntilMs != 0 {
		t.Fatalf("bounded rows = %d, first %+v", len(got), got[0])
	}
}

/*
================
TestDetailBadgesAndZones

A row's badge is cut to its bound, an unknown badge tone is plain (info
is kept), and a zone link past the event's zones is none. A row's
own tone never takes info: a client that predates it would refuse it.
================
*/
func TestDetailBadgesAndZones(t *testing.T) {
	got := detailViewsOf([]DetailRow{
		{Label: "a", Badge: strings.Repeat("B", viewBadgeBytesMax+3), BadgeTone: "loud", Zone: 3},
		{Label: "b", Badge: "INT", BadgeTone: ToneInfo, Zone: 2},
		{Label: "c", Tone: ToneInfo, Zone: -1},
	}, []int{1, 2})
	if len(got[0].Badge) != viewBadgeBytesMax || got[0].BadgeTone != TonePlain || got[0].Zone != 0 {
		t.Fatalf("first row = %+v", got[0])
	}
	if got[1].Badge != "INT" || got[1].BadgeTone != ToneInfo || got[1].Zone != 2 {
		t.Fatalf("second row = %+v", got[1])
	}
	if got[2].Tone != TonePlain || got[2].Zone != 0 {
		t.Fatalf("third row = %+v", got[2])
	}
}

/*
================
TestZoneLinksFollowTheirZones

A row keeps pointing at its own zone when an earlier zone is dropped,
and points at none when its own zone is: dropped, or past the bound.
================
*/
func TestZoneLinksFollowTheirZones(t *testing.T) {
	zones := []MapZone{{RegionID: 0x5980, X: 1, Z: 1, Radius: 0}}
	for i := range MapZonesMax + 1 {
		zones = append(zones, MapZone{RegionID: 0x5980, X: float64(i + 2), Z: 1, Radius: 1})
	}
	last := len(zones)
	var v EventView
	v.applyProgress(EventProgress{Zones: zones,
		Details: []DetailRow{{Label: "bad", Zone: 1}, {Label: "first", Zone: 2}, {Label: "sixteenth", Zone: last - 1}, {Label: "past", Zone: last}}})
	if len(v.Zones) != MapZonesMax || v.Details[0].Zone != 0 || v.Details[3].Zone != 0 {
		t.Fatalf("%d zones, details %+v", len(v.Zones), v.Details)
	}
	for i, zone := range map[int]MapZone{1: zones[1], 2: zones[last-2]} {
		link := v.Details[i].Zone
		if link < 1 || link > len(v.Zones) || v.Zones[link-1].X != int64(zone.X) {
			t.Fatalf("row %q links to zone %d of %+v, want x %.0f", v.Details[i].Label, link, v.Zones, zone.X)
		}
	}
}

/*
================
TestUnitAndSummaryAreBounded

A kind's counter unit and folded summary go out cut to their bounds.
================
*/
func TestUnitAndSummaryAreBounded(t *testing.T) {
	var v EventView
	v.applyProgress(EventProgress{Done: 1, Total: 2, Unit: strings.Repeat("u", viewUnitBytesMax+4),
		Summary: strings.Repeat("s", viewSummaryBytesMax+4)})
	if v.Done != 1 || v.Total != 2 || len(v.Unit) != viewUnitBytesMax || len(v.Summary) != viewSummaryBytesMax {
		t.Fatalf("view = %+v", v)
	}
	body, _ := json.Marshal(EventView{})
	if strings.Contains(string(body), `"unit"`) || strings.Contains(string(body), `"summary"`) {
		t.Fatalf("an empty unit or summary was sent: %s", body)
	}
}

/*
================
TestMissionUnit

The mission's counter unit comes from its definition in the cycle's
snapshot, cut to the view's bound even if the snapshot holds a longer
one (the client refuses it, which ends the session).
================
*/
func TestMissionUnit(t *testing.T) {
	snapshot := `{"missions":[{"id":"m1","kind":"test-counter","name":"M","unit":"items","target":3}]}`
	v := missionViewOf(&domain.ServerMissionCycle{Definition: "m1", Config: json.RawMessage(snapshot)})
	if v.Unit != "items" {
		t.Fatalf("mission view = %+v", v)
	}
	long := strings.Replace(snapshot, `"items"`, `"`+strings.Repeat("u", viewUnitBytesMax+4)+`"`, 1)
	if v := missionViewOf(&domain.ServerMissionCycle{Definition: "m1", Config: json.RawMessage(long)}); len(v.Unit) != viewUnitBytesMax {
		t.Fatalf("a snapshot's long unit went out as %d bytes", len(v.Unit))
	}
}

/*
================
TestMapZonesAreBounded

A kind's zones go out at most MapZonesMax in whole world units; a zone
in a dungeon, off its region or with a radius out of bounds is dropped,
never moved; none at all is no field.
================
*/
func TestMapZonesAreBounded(t *testing.T) {
	if got, _ := zoneViewsOf(nil); got != nil {
		t.Fatalf("no zones = %+v", got)
	}
	got, _ := zoneViewsOf([]MapZone{
		{RegionID: 0x5980, X: 914.4, Z: 1424.6, Radius: 3000},
		{RegionID: 0x8001, X: 10, Z: 10, Radius: 3000},
		{RegionID: 0x5980, X: -1, Z: 10, Radius: 3000},
		{RegionID: 0x5980, X: 10, Z: viewRegionUnits + 1, Radius: 3000},
		{RegionID: 0x5980, X: 10, Z: 10, Radius: 0},
		{RegionID: 0x5980, X: 10, Z: 10, Radius: viewZoneRadiusMax + 1},
	})
	want := []ZoneView{{RegionID: 0x5980, X: 914, Z: 1425, Radius: 3000}}
	if len(got) != 1 || got[0] != want[0] {
		t.Fatalf("zones = %+v, want %+v", got, want)
	}
	many := make([]MapZone, MapZonesMax+3)
	for i := range many {
		many[i] = MapZone{RegionID: 0x5980, X: 1, Z: 1, Radius: 1}
	}
	if got, _ := zoneViewsOf(many); len(got) != MapZonesMax {
		t.Fatalf("%d zones, want %d", len(got), MapZonesMax)
	}
}

/*
================
TestOversizedViewDropsDetails

A view past the client's sync limit goes without its events' details,
map zones and summaries rather than not at all.
================
*/
func TestOversizedViewDropsDetails(t *testing.T) {
	details := make([]DetailView, DetailRowsMax)
	for i := range details {
		details[i] = DetailView{Label: strings.Repeat("l", viewDetailBytesMax), Value: strings.Repeat("v", viewDetailBytesMax)}
	}
	v := View{Kind: SyncState}
	for i := range 32 {
		v.Events = append(v.Events, EventView{Instance: int64(i + 1), Name: "e", Details: details,
			Zones: []ZoneView{{RegionID: 1, X: 1, Z: 1, Radius: 1}}, Summary: "s"})
	}
	body := encodeView(v)
	if len(body) > viewBytesMax || strings.Contains(string(body), `"details"`) || strings.Contains(string(body), `"zones"`) ||
		strings.Contains(string(body), `"summary"`) {
		t.Fatalf("oversized view = %d bytes", len(body))
	}
	small := encodeView(View{Kind: SyncState, Events: []EventView{{Instance: 1, Details: details[:1]}}})
	if !strings.Contains(string(small), `"details"`) {
		t.Fatalf("a small view lost its details: %s", small)
	}
}

/*
================
TestTimerDetailsFromTheFile

The operator file's detail rows replace the test timer's own, and a
row's untilSeconds counts from the event's start.
================
*/
func TestTimerDetailsFromTheFile(t *testing.T) {
	def := EventDef{ID: "e1", Kind: KindTestTimer, Params: json.RawMessage(
		`{"durationSeconds":120,"details":[{"label":"A","value":"x","tone":"good"},{"label":"Next","value":"","untilSeconds":45}]}`)}
	if err := (testTimer{}).Validate(def); err != nil {
		t.Fatal(err)
	}
	state, _ := json.Marshal(testTimerState{EndsAtMs: t0 + 120*msPerSecond})
	got := testTimer{}.Display(def, state).Details
	want := []DetailRow{{Label: "A", Value: "x", Tone: ToneGood}, {Label: "Next", UntilMs: t0 + 45*msPerSecond}}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("details = %+v", got)
	}
}

/*
================
TestSnapshotIsNeverOlderThanASync

A login or reentry snapshot carries the revision of the last sync
published before it, so a count the wiring still holds (its revision at
most the snapshot's) is stale on arrival and the client keeps the
snapshot.
================
*/
func TestSnapshotIsNeverOlderThanASync(t *testing.T) {
	h := newHarness(t, testConfig)
	h.tick(t0)
	h.takeSyncs()
	h.contribute(1, "item:1", t0+500)
	h.tick(t0 + 1000)
	syncs := h.takeSyncs()
	var count ProgressView
	if len(syncs) != 1 || json.Unmarshal(syncs[0].Payload, &count) != nil {
		t.Fatalf("count syncs = %+v", syncs)
	}
	snapshot := decodeView(t, h.engine.Snapshot(t0+1500))
	if snapshot.Generation != count.Generation || snapshot.Revision < count.Revision ||
		snapshot.Mission == nil || snapshot.Mission.Progress != count.Progress {
		t.Fatalf("snapshot rev %d progress %+v after count rev %d", snapshot.Revision, snapshot.Mission, count.Revision)
	}
}

/*
================
TestZoneGuideIsSentAndBounded

A zone names its hunting ground's codename, cut to its bound; a zone
without one sends no guide key (an older client reads the circle).
================
*/
func TestZoneGuideIsSentAndBounded(t *testing.T) {
	got, _ := zoneViewsOf([]MapZone{
		{RegionID: 24223, X: 10, Z: 10, Radius: 3000, Guide: "MOB_CH_TIGER"},
		{RegionID: 24223, X: 10, Z: 10, Radius: 3000, Guide: strings.Repeat("g", viewGuideBytesMax+16)},
		{RegionID: 24223, X: 10, Z: 10, Radius: 3000},
	})
	if len(got) != 3 || got[0].Guide != "MOB_CH_TIGER" || len(got[1].Guide) != viewGuideBytesMax || got[2].Guide != "" {
		t.Fatalf("zones = %+v", got)
	}
	body, _ := json.Marshal(got[2])
	if strings.Contains(string(body), `"guide"`) {
		t.Fatalf("an empty guide was sent: %s", body)
	}
}

/*
================
TestZoneToneAndMarker

A zone may carry a colour (the badge tones) and a marker (the native
unique icon); an unknown one of either goes out as none, and none sends
no key.
================
*/
func TestZoneToneAndMarker(t *testing.T) {
	got, _ := zoneViewsOf([]MapZone{
		{RegionID: 24223, X: 10, Z: 10, Radius: 3000, Tone: ToneInfo, Marker: MarkerUnique},
		{RegionID: 24223, X: 10, Z: 10, Radius: 3000, Tone: "loud", Marker: "boss"},
		{RegionID: 24223, X: 10, Z: 10, Radius: 3000, Tone: ToneGold, Marker: MarkerTreasure},
	})
	if len(got) != 3 || got[2].Tone != ToneGold || got[2].Marker != MarkerTreasure || got[0].Tone != ToneInfo || got[0].Marker != MarkerUnique || got[1].Tone != "" || got[1].Marker != "" {
		t.Fatalf("zones = %+v", got)
	}
	body, _ := json.Marshal(got[1])
	if strings.Contains(string(body), `"tone"`) || strings.Contains(string(body), `"marker"`) {
		t.Fatalf("an empty tone or marker was sent: %s", body)
	}
}
