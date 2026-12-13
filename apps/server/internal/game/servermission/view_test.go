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
	if got := detailViewsOf(nil); got != nil {
		t.Fatalf("no rows = %+v", got)
	}
	rows := make([]DetailRow, DetailRowsMax+4)
	for i := range rows {
		rows[i] = DetailRow{Label: strings.Repeat("x", viewDetailBytesMax+8), Tone: "loud", UntilMs: -1}
	}
	rows[1].Tone = ToneBad
	got := detailViewsOf(rows)
	if len(got) != DetailRowsMax || len(got[0].Label) != viewDetailBytesMax || got[0].Tone != TonePlain ||
		got[1].Tone != ToneBad || got[0].UntilMs != 0 {
		t.Fatalf("bounded rows = %d, first %+v", len(got), got[0])
	}
}

/*
================
TestOversizedViewDropsDetails

A view past the client's sync limit goes without its events' details
rather than not at all.
================
*/
func TestOversizedViewDropsDetails(t *testing.T) {
	details := make([]DetailView, DetailRowsMax)
	for i := range details {
		details[i] = DetailView{Label: strings.Repeat("l", viewDetailBytesMax), Value: strings.Repeat("v", viewDetailBytesMax)}
	}
	v := View{Kind: SyncState}
	for i := range 32 {
		v.Events = append(v.Events, EventView{Instance: int64(i + 1), Name: "e", Details: details})
	}
	body := encodeView(v)
	if len(body) > viewBytesMax || strings.Contains(string(body), `"details"`) {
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
