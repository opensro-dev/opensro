/*
===========================================================================

route_test.go - the shipped route, its duration, the schedule and its overlap

===========================================================================
*/
package jobwar_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/game/jobwar"
)

// shippedDir is the operator data the repository ships, seen from this package.
var shippedDir = filepath.Join("..", "..", "..", "config", "jobwar")

const (
	shippedWaypoints = 88
	routeName        = "donwhang-hotan"
	testSpeed        = 35.0
	testFerryWaitS   = 20
)

/*
================
loadShippedRoute
================
*/
func loadShippedRoute(t *testing.T) []jobwar.Waypoint {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(shippedDir, "routes", routeName+".json"))
	if err != nil {
		t.Fatal(err)
	}
	route, err := jobwar.ParseRoute(data)
	if err != nil {
		t.Fatal(err)
	}
	return route
}

/*
================
TestParseRouteDonwhangHotan
================
*/
func TestParseRouteDonwhangHotan(t *testing.T) {
	route := loadShippedRoute(t)
	if len(route) != shippedWaypoints {
		t.Fatalf("waypoints = %d, want %d", len(route), shippedWaypoints)
	}
	ferries := 0
	for _, w := range route {
		if w.Ferry {
			ferries++
		}
	}
	if ferries != 1 {
		t.Fatalf("ferries = %d, want 1", ferries)
	}
}

/*
================
TestParseRouteRefusals
================
*/
func TestParseRouteRefusals(t *testing.T) {
	cases := map[string]string{
		"one point":        `[{"region":1,"x":0,"y":0,"z":0}]`,
		"ferry last":       `[{"region":1,"x":0,"y":0,"z":0},{"region":1,"x":1,"y":0,"z":0,"ferry":true}]`,
		"unknown key":      `[{"region":1,"x":0,"y":0,"z":0,"bogus":1},{"region":1,"x":1,"y":0,"z":0}]`,
		"not json":         `nope`,
		"trailing garbage": `[{"region":1,"x":0,"y":0,"z":0},{"region":1,"x":1,"y":0,"z":0}] x`,
	}
	for name, body := range cases {
		if _, err := jobwar.ParseRoute([]byte(body)); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

/*
================
TestEstimateDurationDonwhangHotan
================
*/
func TestEstimateDurationDonwhangHotan(t *testing.T) {
	got := jobwar.EstimateDuration(loadShippedRoute(t), testSpeed, testFerryWaitS)
	if got < 18*time.Minute || got > 21*time.Minute {
		t.Fatalf("duration = %v, want 18..21 min", got)
	}
}

/*
================
TestEstimateDurationFerryNotWalked
================
*/
func TestEstimateDurationFerryNotWalked(t *testing.T) {
	route := []jobwar.Waypoint{
		{Region: 26009, X: 0, Z: 0, Ferry: true},
		{Region: 26009, X: 1000, Z: 0},
		{Region: 26009, X: 1070, Z: 0},
	}
	// Only the 70 unit leg after the dock is walked: 2 s, plus the wait.
	want := 2*time.Second + 20*time.Second
	if got := jobwar.EstimateDuration(route, 35, 20); got != want {
		t.Fatalf("duration = %v, want %v", got, want)
	}
}

/*
================
at
================
*/
func at(h, m int) time.Duration { return time.Duration(h)*time.Hour + time.Duration(m)*time.Minute }

/*
================
TestNextOccurrenceDailyAndWeekday
================
*/
func TestNextOccurrenceDailyAndWeekday(t *testing.T) {
	loc := time.UTC
	daily := jobwar.Config{Schedule: []jobwar.Slot{{At: at(20, 0), Route: routeName}}}
	// 2026-11-26 is a Thursday.
	thu := func(h, m int) time.Time { return time.Date(2026, 11, 26, h, m, 0, 0, loc) }
	occ, ok := jobwar.NextOccurrence(daily, thu(19, 59), loc)
	if !ok || !occ.Start.Equal(thu(20, 0)) || occ.Slot.Route != routeName {
		t.Fatalf("19:59 = %v %v", occ, ok)
	}
	occ, ok = jobwar.NextOccurrence(daily, thu(20, 1), loc)
	if want := thu(20, 0).AddDate(0, 0, 1); !ok || !occ.Start.Equal(want) {
		t.Fatalf("20:01 = %v, want %v", occ.Start, want)
	}
	sat := jobwar.Config{Schedule: []jobwar.Slot{{At: at(21, 30), Days: []time.Weekday{time.Saturday}, Route: routeName}}}
	occ, ok = jobwar.NextOccurrence(sat, thu(12, 0), loc)
	if want := time.Date(2026, 11, 28, 21, 30, 0, 0, loc); !ok || !occ.Start.Equal(want) {
		t.Fatalf("saturday = %v, want %v", occ.Start, want)
	}
}

/*
================
TestNextOccurrenceEarliestAndEmpty
================
*/
func TestNextOccurrenceEarliestAndEmpty(t *testing.T) {
	loc := time.UTC
	now := time.Date(2026, 11, 26, 12, 0, 0, 0, loc)
	if _, ok := jobwar.NextOccurrence(jobwar.Config{}, now, loc); ok {
		t.Fatal("empty schedule has an occurrence")
	}
	cfg := jobwar.Config{Schedule: []jobwar.Slot{
		{At: at(22, 0), Route: "late"},
		{At: at(15, 0), Days: []time.Weekday{time.Thursday, time.Friday}, Route: "early"},
	}}
	occ, ok := jobwar.NextOccurrence(cfg, now, loc)
	if !ok || occ.Slot.Route != "early" || occ.Start.Hour() != 15 {
		t.Fatalf("got %v %v, want the 15:00 slot", occ, ok)
	}
}

/*
================
TestCheckOverlap
================
*/
func TestCheckOverlap(t *testing.T) {
	durations := map[string]time.Duration{routeName: 19 * time.Minute}
	slots := func(a, b time.Duration) jobwar.Config {
		return jobwar.Config{Schedule: []jobwar.Slot{{At: a, Route: routeName}, {At: b, Route: routeName}}}
	}
	if err := jobwar.CheckOverlap(slots(at(20, 0), at(20, 10)), durations); err == nil {
		t.Error("20:00 and 20:10 on a 19 min route passed")
	}
	if err := jobwar.CheckOverlap(slots(at(20, 0), at(20, 30)), durations); err != nil {
		t.Errorf("20:00 and 20:30 refused: %v", err)
	}
	if err := jobwar.CheckOverlap(slots(at(23, 50), at(0, 5)), durations); err == nil {
		t.Error("23:50 and next-day 00:05 passed")
	}
	if err := jobwar.CheckOverlap(slots(at(20, 0), at(20, 30)), map[string]time.Duration{}); err == nil {
		t.Error("a route without a duration passed")
	}
}

/*
================
TestShippedConfigParses
================
*/
func TestShippedConfigParses(t *testing.T) {
	data, err := os.ReadFile(filepath.Join(shippedDir, "jobwar.json"))
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := jobwar.ParseConfig(data, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(cfg.Schedule) != 0 {
		t.Errorf("schedule = %d slots, want empty", len(cfg.Schedule))
	}
	rc, ok := cfg.Routes[routeName]
	if !ok || rc.File != "routes/"+routeName+".json" {
		t.Fatalf("route = %+v %v", rc, ok)
	}
	if _, err := os.Stat(filepath.Join(shippedDir, rc.File)); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestNextOccurrenceDST

A 20:00 daily slot starts at 20:00 local wall clock on the days the
clocks change.
================
*/
func TestNextOccurrenceDST(t *testing.T) {
	loc, err := time.LoadLocation("Europe/Paris")
	if err != nil {
		t.Skipf("no tzdata: %v", err)
	}
	cfg := jobwar.Config{Schedule: []jobwar.Slot{{At: at(20, 0), Route: routeName}}}
	for _, day := range []time.Time{
		time.Date(2026, 3, 29, 0, 0, 0, 0, loc),  // spring forward
		time.Date(2026, 10, 25, 0, 0, 0, 0, loc), // fall back
	} {
		now := day.Add(-time.Hour) // the evening before
		occ, ok := jobwar.NextOccurrence(cfg, now, loc)
		want := time.Date(day.Year(), day.Month(), day.Day(), 20, 0, 0, 0, loc)
		if !ok || !occ.Start.Equal(want) || occ.Start.In(loc).Hour() != 20 {
			t.Errorf("%s: start = %v, want %v", day.Format("2006-01-02"), occ.Start, want)
		}
	}
}

/*
================
TestValidateRouteNamesTheRefusedLeg

A refused walked leg rejects the route and is named; the crossing out
of a ferry dock is never asked; a clean route passes.
================
*/
func TestValidateRouteNamesTheRefusedLeg(t *testing.T) {
	route := []jobwar.Waypoint{
		{Region: 1, X: 0}, {Region: 1, X: 100, Ferry: true}, {Region: 2, X: 0}, {Region: 2, X: 300},
	}
	var asked [][2]float32
	clean := func(from, to jobwar.Waypoint) bool {
		asked = append(asked, [2]float32{from.X, to.X})
		return true
	}
	if err := jobwar.ValidateRoute(route, clean); err != nil {
		t.Fatalf("clean route refused: %v", err)
	}
	if len(asked) != 2 {
		t.Fatalf("legs asked = %v, want the two walked legs (not the crossing)", asked)
	}
	refuseLast := func(from, to jobwar.Waypoint) bool { return to.X != 300 }
	err := jobwar.ValidateRoute(route, refuseLast)
	if err == nil || !strings.Contains(err.Error(), "leg 2 -> 3") {
		t.Fatalf("refused route error = %v, want leg 2 -> 3 named", err)
	}
}
