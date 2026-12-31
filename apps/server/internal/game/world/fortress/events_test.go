package fortress

import (
	"slices"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestAWarLeavesItsStartCaptureAndEnd

One served war: a start for every fortress, the capture that moved one,
and an end that names who held it before. A fortress that stood keeps
its holder; a refused or repeated change reports nothing.
================
*/
func TestAWarLeavesItsStartCaptureAndEnd(t *testing.T) {
	a := New([]Catalog{{ID: 1}, {ID: 3}, {ID: 6, Off: true}})
	a.Occupy("a", 1, 5)
	a.AccumulateTax("a", 1, 700)
	var got []Event
	a.Observe(func(event Event) { got = append(got, event) })
	a.SetPeriod("a", PeriodRequest, true)
	a.SetPeriod("a", PeriodWar, true)
	a.SetPeriod("a", PeriodWar, true)
	if a.Capture("a", 1, 0, 0) || a.Capture("a", 6, 7, 0) {
		t.Fatal("a refused capture stood")
	}
	a.Capture("a", 1, 7, 0)
	a.SetPeriod("a", PeriodWar, false)
	a.FinishWar("a", 1)
	a.FinishWar("a", 3)
	want := []Event{
		{Division: "a", Fortress: 1, Kind: EventWarStart, Guild: 5, Former: 5, Treasury: 700, Saved: true},
		{Division: "a", Fortress: 3, Kind: EventWarStart, Saved: true},
		{Division: "a", Fortress: 1, Kind: EventCaptured, Guild: 7, Former: 5, Treasury: 700, Saved: true},
		{Division: "a", Fortress: 1, Kind: EventWarEnd, Guild: 7, Former: 5, Treasury: 700, Saved: true},
		{Division: "a", Fortress: 3, Kind: EventWarEnd, Saved: true},
	}
	if !slices.Equal(got, want) {
		t.Fatalf("events\n%+v\nwant\n%+v", got, want)
	}
}

/*
================
TestAnUnsavedChangeSaysSo

The capture and the war's end stand in memory when the store refuses
them; their events carry that.
================
*/
func TestAnUnsavedChangeSaysSo(t *testing.T) {
	store := &memoryFortressStore{records: map[uint32]domain.FortressRecord{}, requests: map[int64]domain.FortressRequestRecord{}}
	a := New([]Catalog{{ID: 1}})
	if err := a.Restore("a", store); err != nil {
		t.Fatal(err)
	}
	var saved []bool
	a.Observe(func(event Event) { saved = append(saved, event.Saved) })
	store.fail = true
	a.Capture("a", 1, 7, 0)
	a.FinishWar("a", 1)
	store.fail = false
	a.Capture("a", 1, 9, 0)
	if !slices.Equal(saved, []bool{false, false, true}) {
		t.Fatalf("saved = %v", saved)
	}
}
