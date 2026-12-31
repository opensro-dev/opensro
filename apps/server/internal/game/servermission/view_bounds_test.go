/*
===========================================================================

view_bounds_test.go - every state sync stays inside the client's bounds

The client's decoder refuses a sync past 32 KiB or 64 events, and a
refused frame ends the session (its worker's server-mission.ts). These
cases build the heaviest views the state can hold (too many live events,
ended ones on top, long multibyte and escaped text, full detail rows)
and the same state after a restart, at login and in a live sync. The
golden testdata/server-mission-bounded-view.json is what encodeView
emits for the heaviest state; its canonical copy is the client's
tests/fixtures/native one, which the client decoder must accept
(check:shared-fixtures keeps them identical).

===========================================================================
*/
package servermission

import (
	"bytes"
	"flag"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
)

const (
	// boundedViewGolden is what encodeView emits for the heaviest state.
	boundedViewGolden = "testdata/server-mission-bounded-view.json"
	// boundsPreparationMinutes is the longest preparation a file may set
	// (7 days), so scheduled events pile up across missions.
	boundsPreparationMinutes = 10080
	// boundsExtraEvents is how far past the client's event bound a case
	// goes.
	boundsExtraEvents = 9
)

// updateGolden rewrites boundedViewGolden from encodeView.
var updateGolden = flag.Bool("update-bounded-view", false, "rewrite "+boundedViewGolden)

/*
================
heavyEvent

An event view at every text budget: multibyte and HTML-escaped text, the
full detail rows.
================
*/
func heavyEvent(instance int64, status string, endedAtMs int64) EventView {
	details := make([]DetailView, DetailRowsMax)
	for i := range details {
		details[i] = DetailView{Label: cutText(strings.Repeat("<é", viewDetailBytesMax), viewDetailBytesMax),
			Value: cutText(strings.Repeat("\"漢", viewDetailBytesMax), viewDetailBytesMax), Tone: ToneMuted, UntilMs: t0}
	}
	return EventView{Instance: instance, Mission: instance, Status: status,
		Name:        cutText(strings.Repeat("漢", viewNameBytesMax), viewNameBytesMax),
		Description: cutText(strings.Repeat("<&\\\"é", viewDescriptionBytesMax), viewDescriptionBytesMax),
		StartAtMs:   t0, EndedAtMs: endedAtMs, Details: details}
}

/*
================
requireBounded

body is inside the client's bounds; returns its view.
================
*/
func requireBounded(t *testing.T, body []byte) View {
	t.Helper()
	v := decodeView(t, body)
	if len(body) > viewBytesMax || len(v.Events) > viewEventsMax {
		t.Fatalf("sync of %d bytes, %d events: past the client's bounds", len(body), len(v.Events))
	}
	return v
}

/*
================
TestViewStaysInsideTheClientBounds

Past the bounds a view sheds details, then ended events oldest first,
then descriptions, then live events: scheduled before running.
================
*/
func TestViewStaysInsideTheClientBounds(t *testing.T) {
	var live View
	live.Kind = SyncState
	for i := range viewEventsMax + boundsExtraEvents {
		status := domain.ServerEventScheduled
		if i%2 == 0 {
			status = domain.ServerEventRunning
		}
		live.Events = append(live.Events, heavyEvent(int64(i+1), status, 0))
	}
	v := requireBounded(t, encodeView(live))
	running := 0
	for _, event := range v.Events {
		if event.Details != nil || event.Description != "" {
			t.Fatalf("an oversized view kept details or a description: %+v", event)
		}
		if event.Status == domain.ServerEventRunning {
			running++
		}
	}
	if len(v.Events) == 0 || v.Events[0].Status != domain.ServerEventRunning || running == 0 {
		t.Fatalf("the running events were not kept first: %d of %d", running, len(v.Events))
	}
	if len(live.Events[0].Details) != DetailRowsMax {
		t.Fatal("encodeView changed the caller's events")
	}

	// 60 live events and 8 ended ones: the 4 oldest ended go, the 4
	// newest stay, and the live events stay whole.
	mixed := View{Kind: SyncState}
	for i := range 8 {
		ended := EventView{Instance: int64(i + 1), Status: domain.ServerEventFinished, EndedAtMs: t0 + int64(8-i)}
		mixed.Events = append(mixed.Events, ended)
	}
	for i := range viewEventsMax - 4 {
		mixed.Events = append(mixed.Events, EventView{Instance: int64(100 + i), Status: domain.ServerEventScheduled, Description: "d"})
	}
	v = requireBounded(t, encodeView(mixed))
	if len(v.Events) != viewEventsMax {
		t.Fatalf("kept %d events, want %d", len(v.Events), viewEventsMax)
	}
	for _, event := range v.Events {
		if event.Status == domain.ServerEventFinished && event.Instance > 4 {
			t.Fatalf("an older ended event (%d) outlived a newer one", event.Instance)
		}
		if event.Status == domain.ServerEventScheduled && event.Description == "" {
			t.Fatal("a live event lost its description while ended events could go")
		}
	}
}

/*
================
TestBoundedViewGolden

What encodeView emits for the heaviest state is the golden the client
decodes.
================
*/
func TestBoundedViewGolden(t *testing.T) {
	heavy := View{Kind: SyncState, Generation: 1, Revision: 1, ServerNowMs: t0}
	for i := range viewEventsMax + boundsExtraEvents {
		heavy.Events = append(heavy.Events, heavyEvent(int64(i+1), domain.ServerEventRunning, 0))
	}
	body := encodeView(heavy)
	requireBounded(t, body)
	if *updateGolden {
		if err := os.MkdirAll(filepath.Dir(boundedViewGolden), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(boundedViewGolden, body, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	golden, err := os.ReadFile(boundedViewGolden)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(golden, body) {
		t.Fatalf("encodeView no longer emits %s: run go test -run TestBoundedViewGolden -update-bounded-view,"+
			" then copy it to the client's tests/fixtures/native", boundedViewGolden)
	}
}

/*
================
TestPiledEventsStayBoundedAfterRestart

A state holding more scheduled events than the client's bound (week-long
preparations piled up across missions) reaches the client bounded after
a restart: at login and re-entry (Snapshot) and in the live sync of the
next phase change.
================
*/
func TestPiledEventsStayBoundedAfterRestart(t *testing.T) {
	h := newHarness(t, `{
	"missions": [{"id": "m1", "kind": "test-counter", "name": "M", "target": 1}],
	"events": [{"id": "e1", "kind": "test-timer", "name": "E", "description": "`+strings.Repeat("<é", maxDescriptionRunes/2)+`",
		"preparationMinutes": `+strconv.Itoa(boundsPreparationMinutes)+`, "params": {"durationSeconds": 60}}]
}`)
	h.tick(t0)
	h.contribute(1, "item:1", t0+1)
	h.tick(t0 + 1000)
	state := h.state()
	if len(state.Events) != 1 {
		t.Fatalf("events after the success = %+v", state.Events)
	}
	scheduled := state.Events[0]
	for i := range viewEventsMax + boundsExtraEvents {
		event := scheduled
		event.Instance = scheduled.Instance + int64(i) + 1
		state.Events = append(state.Events, event)
	}
	// The first one starts at the next step: a phase change, so a live sync.
	state.Events[0].StartAtMs = t0 + 2000
	if err := h.store.SaveServerMissionState(testDivision, state); err != nil {
		t.Fatal(err)
	}
	h.open()
	requireBounded(t, h.engine.Snapshot(t0+1500))
	h.takeSyncs()
	h.tick(t0 + 2000)
	published := 0
	for _, sync := range h.takeSyncs() {
		if !sync.Progress {
			requireBounded(t, sync.Payload)
			published++
		}
	}
	if published == 0 {
		t.Fatal("the event's start published no state sync")
	}
	if got := len(h.state().Events); got != len(state.Events) {
		t.Fatalf("the state lost events: %d of %d", got, len(state.Events))
	}
}
