package servermission

import (
	"fmt"
	"slices"
	"testing"
)

/*
================
TestEachKeptChangeLeavesOneFiring

A mission's success and its event's schedule, start and end, then the
next mission's start, failure and rotation, one firing each; a step
that only counts progress leaves none.
================
*/
func TestEachKeptChangeLeavesOneFiring(t *testing.T) {
	h := newHarness(t, testConfig)
	var got []string
	h.engine.Observe(func(f Firing) { got = append(got, fmt.Sprintf("%s %s %d %s", f.Timer, f.Name, f.Instance, f.Outcome)) })
	h.tick(t0)
	for i := range int64(3) {
		h.contribute(1, fmt.Sprintf("item:%d", i), t0+1000*(i+1))
		h.tick(t0 + 1000*(i+1))
	}
	success := t0 + 3000
	h.tick(success + 10*msPerMinute)
	h.tick(success + 70*msPerMinute)
	h.tick(success + 4*msHour)
	h.tick(h.mission().ExpiresAtMs)
	want := []string{
		"server-mission m1 1 active", "server-mission m1 1 succeeded", "server-event e1 1 scheduled",
		"server-event e1 1 running", "server-event e1 1 finished",
		"server-mission m1 2 active", "server-mission m1 2 failed", "server-mission m1 3 active",
	}
	if !slices.Equal(got, want) {
		t.Fatalf("firings\n%q\nwant\n%q", got, want)
	}
}
