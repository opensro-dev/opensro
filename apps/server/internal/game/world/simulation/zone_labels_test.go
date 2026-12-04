/*
===========================================================================

zone_labels_test.go - tick zones name themselves on the CPU profile

===========================================================================
*/

package simulation

import (
	"context"
	"runtime/pprof"
	"slices"
	"testing"
)

/*
================
recordZoneLabels

Replaces the goroutine label write with a recorder of the zone label
each write sets ("" for none) for the rest of the test.
================
*/
func recordZoneLabels(t *testing.T) *[]string {
	t.Helper()
	var seen []string
	original := setGoroutineLabels
	setGoroutineLabels = func(ctx context.Context) {
		zone, _ := pprof.Label(ctx, ZoneLabel)
		seen = append(seen, zone)
	}
	t.Cleanup(func() { setGoroutineLabels = original })
	return &seen
}

/*
================
TestZoneLabelsNestAndRestore

Every zone labels its goroutine with its tick_zones key while open, and
closing it puts back the zone it was opened in; the tick's last close
leaves the goroutine unlabelled.
================
*/
func TestZoneLabelsNestAndRestore(t *testing.T) {
	seen := recordZoneLabels(t)
	ticker := &Ticker{Zones: NewZoneLedger()}

	total := ticker.zone(ZoneKindPhase, "total")
	hook := ticker.zone(ZoneKindHook, "caravan-ai")
	endStep := ticker.TraceZone("advancePets")
	endStep()
	hook.End()
	total.End()

	want := []string{"phase:total", "hook:caravan-ai", "step:advancePets", "hook:caravan-ai", "phase:total", ""}
	if !slices.Equal(*seen, want) {
		t.Fatalf("labels set %q, want %q", *seen, want)
	}
}

/*
================
TestZoneLabelsDivisionScopeIsItsOwn

A division labels the scope of the goroutine running it: a shard
worker's division never overwrites the tick goroutine's open zone.
================
*/
func TestZoneLabelsDivisionScopeIsItsOwn(t *testing.T) {
	recordZoneLabels(t)
	ticker := &Ticker{}
	var worker labelScope

	phase := ticker.zone(ZoneKindPhase, "divisions")
	division := ticker.zoneIn(&worker, ZoneKindDivision, "d1")
	if zone, _ := pprof.Label(worker.cur, ZoneLabel); zone != "division:d1" {
		t.Fatalf("worker zone %q, want division:d1", zone)
	}
	if zone, _ := pprof.Label(ticker.labels.cur, ZoneLabel); zone != "phase:divisions" {
		t.Fatalf("tick zone %q, want phase:divisions", zone)
	}
	division.End()
	phase.End()
	if worker.cur != nil || ticker.labels.cur != nil {
		t.Fatal("a closed zone left its label behind")
	}
}

/*
================
TestZoneLabelsAllocateNothingWarm

Opening and closing a zone the goroutine has seen before allocates
nothing, with the ledger on and no trace running.
================
*/
func TestZoneLabelsAllocateNothingWarm(t *testing.T) {
	ticker := &Ticker{Zones: NewZoneLedger()}
	run := func() {
		span := ticker.zone(ZoneKindHook, "caravan-ai")
		ticker.TraceZone("advancePets")()
		span.End()
	}
	run()
	if allocs := testing.AllocsPerRun(100, run); allocs != 0 {
		t.Fatalf("a warm zone allocated %.1f times", allocs)
	}
}
