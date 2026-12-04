/*
===========================================================================

regions_test.go - the zone regions and labels read the tick exactly

A real execution trace with the server's region shape: a coordinator
tick, a shard worker running a division, a monster-leg plan worker,
an idle shard and a busy goroutine that is not the tick. The reads
must count every on-tick goroutine and none of the others, with no
stack names involved.

===========================================================================
*/

package main

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"runtime/trace"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/pprof/profile"
)

const (
	// The fake tick's work, per tick, in each place it runs.
	fixtureCoordinatorBurn = 6 * time.Millisecond
	fixtureDivisionBurn    = 6 * time.Millisecond
	fixturePoolBurn        = 4 * time.Millisecond
	fixtureTickBurn        = fixtureCoordinatorBurn + fixtureDivisionBurn + fixturePoolBurn
	fixtureRegionTicks     = 8
)

/*
================
burnFor

Spin on the CPU for d of wall time.
================
*/
func burnFor(d time.Duration) float64 {
	start := time.Now()
	x := 1.0
	for time.Since(start) < d {
		for i := 0; i < 1000; i++ {
			x = x*1.0000001 + 0.5
		}
	}
	return x
}

/*
================
regionTick

One tick in the server's shape: the coordinator burns inside
phase:total, hands a division to a shard worker and waits inside
phase:divisions, then runs a hook whose monster leg waits on one plan
worker.
================
*/
func regionTick(shard chan<- chan struct{}) {
	ctx := context.Background()
	defer trace.StartRegion(ctx, regionTickTotal).End()
	burnFor(fixtureCoordinatorBurn)

	divisions := trace.StartRegion(ctx, regionDivisions)
	done := make(chan struct{})
	shard <- done
	<-done
	divisions.End()

	hook := trace.StartRegion(ctx, "hook:action")
	leg := trace.StartRegion(ctx, regionMonsterLeg)
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		defer trace.StartRegion(ctx, "pool:monsterLeg").End()
		burnFor(fixturePoolBurn)
	}()
	wg.Wait()
	leg.End()
	hook.End()
}

/*
================
writeRegionTraceFixture

Trace fixtureRegionTicks ticks beside an idle shard and a busy
goroutine that is not the tick, and write trace.out.
================
*/
func writeRegionTraceFixture(t *testing.T, dir string) {
	t.Helper()
	var buf bytes.Buffer
	if err := trace.Start(&buf); err != nil {
		t.Fatalf("trace.Start: %v", err)
	}
	shard := make(chan chan struct{})
	idle := make(chan chan struct{})
	stop := make(chan struct{})
	go func() {
		for done := range shard {
			region := trace.StartRegion(context.Background(), "division:d1")
			burnFor(fixtureDivisionBurn)
			region.End()
			close(done)
		}
	}()
	go func() { <-idle }()
	go func() {
		// Off the tick: a session loop that burns as hard as the tick.
		for {
			select {
			case <-stop:
				return
			default:
				burnFor(time.Millisecond)
			}
		}
	}()
	for i := 0; i < fixtureRegionTicks; i++ {
		regionTick(shard)
		time.Sleep(5 * time.Millisecond)
	}
	close(stop)
	close(shard)
	close(idle)
	trace.Stop()
	if err := os.WriteFile(filepath.Join(dir, "trace.out"), buf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestRegionTraceCountsEveryOnTickGoroutineAndNoOther

The coordinator, the shard worker and every plan worker are on the
tick; the idle shard and the busy session loop are not. The trace
counts its own ticks, and the two fan-out joins are not blocked time.
================
*/
func TestRegionTraceCountsEveryOnTickGoroutineAndNoOther(t *testing.T) {
	dir := t.TempDir()
	writeRegionTraceFixture(t, dir)
	stats, err := reduceTrace(filepath.Join(dir, "trace.out"))
	if err != nil {
		t.Fatal(err)
	}
	if !stats.Regioned || stats.Ticks != fixtureRegionTicks {
		t.Fatalf("regioned %v, ticks %d; want true, %d", stats.Regioned, stats.Ticks, fixtureRegionTicks)
	}
	// Coordinator, shard worker, one plan worker per tick.
	if want := 2 + fixtureRegionTicks; stats.Goroutines != want {
		t.Fatalf("%d goroutines on the tick, want %d", stats.Goroutines, want)
	}
	work := float64(fixtureTickBurn) / 1e6
	onCPU := (stats.runningMs() + stats.RunnableMs) / fixtureRegionTicks
	// The burns are wall-timed: running plus runnable is each one's
	// length. The session loop burning beside the tick would double it.
	if onCPU < work*0.9 || onCPU > work*1.5 {
		t.Fatalf("on-tick running+runnable %.3f ms/tick, want about %.3f", onCPU, work)
	}
	if blocked := stats.BlockedMs / fixtureRegionTicks; blocked > work*0.25 {
		t.Fatalf("blocked %.3f ms/tick: the fan-out joins were booked as blocked", blocked)
	}
	if wall := stats.TickWallMs / fixtureRegionTicks; wall < work*0.9 {
		t.Fatalf("phase:total regions %.3f ms/tick, shorter than the tick's own work %.3f", wall, work)
	}
}

/*
================
labelledProfile

A CPU profile whose tick samples carry zone labels, one hook's samples
through its own entry, beside as much again on a session loop with no
label.
================
*/
func labelledProfile(tickNs int64) *profile.Profile {
	fnRun := &profile.Function{ID: 1, Name: "simulation.(*Ticker).runHookList"}
	fnEntry := &profile.Function{ID: 2, Name: "main.caravanAgentsTick"}
	fnLeaf := &profile.Function{ID: 3, Name: "main.caravanUseItem"}
	fnLoop := &profile.Function{ID: 4, Name: "transport.(*Session).readLoop"}
	loc := func(id uint64, fn *profile.Function) *profile.Location {
		return &profile.Location{ID: id, Line: []profile.Line{{Function: fn}}}
	}
	locRun, locEntry, locLeaf, locLoop := loc(1, fnRun), loc(2, fnEntry), loc(3, fnLeaf), loc(4, fnLoop)
	prof := &profile.Profile{
		SampleType: []*profile.ValueType{{Type: "samples", Unit: "count"}, {Type: "cpu", Unit: "nanoseconds"}},
		PeriodType: &profile.ValueType{Type: "cpu", Unit: "nanoseconds"},
		Period:     10000000,
		Function:   []*profile.Function{fnRun, fnEntry, fnLeaf, fnLoop},
		Location:   []*profile.Location{locRun, locEntry, locLeaf, locLoop},
	}
	const samples = 40
	per := tickNs / samples
	for i := 0; i < samples; i++ {
		stack := []*profile.Location{locEntry, locRun}
		if i%2 == 0 {
			stack = []*profile.Location{locLeaf, locEntry, locRun}
		}
		prof.Sample = append(prof.Sample,
			&profile.Sample{Location: stack, Value: []int64{1, per}, Label: map[string][]string{zoneLabelKey: {"hook:caravan-ai"}}},
			&profile.Sample{Location: []*profile.Location{locLoop}, Value: []int64{1, per}})
	}
	return prof
}

/*
================
TestLabelledProfileReadsTheZoneOffEachSample

Tick CPU is the labelled samples only; the zone's frames start at its
own entry - the hook's code, though its name shares nothing with the
zone's - and drop the runner above it.
================
*/
func TestLabelledProfileReadsTheZoneOffEachSample(t *testing.T) {
	prof := labelledProfile(400e6)
	cpu := &cpuProfile{prof: prof, cpuIndex: cpuValueIndex(prof), labelled: profileLabelled(prof)}
	for _, sample := range prof.Sample {
		cpu.totalNs += cpu.sampleCPU(sample)
	}
	if !cpu.labelled {
		t.Fatal("labelled profile read as unlabelled")
	}
	if got := cpu.tickMs(); got < 399 || got > 401 {
		t.Fatalf("tick CPU %.1f ms, want 400 (the session loop must not count)", got)
	}
	frames := cpu.framesOf("hook:caravan-ai")
	if len(frames) < 2 || frames[0].Func != "main.caravanAgentsTick" || frames[1].Func != "main.caravanUseItem" {
		t.Fatalf("zone frames %v, want the entry caravanAgentsTick then caravanUseItem", frames)
	}
	for _, frame := range frames {
		if strings.Contains(frame.Func, "runHookList") {
			t.Fatalf("zone frames hold the runner above the zone: %v", frames)
		}
	}
	if zones := cpu.byZone(topZonesByCPU); len(zones) != 1 || zones[0].Func != "hook:caravan-ai" {
		t.Fatalf("cpu by zone %v, want the one hook", zones)
	}
}

/*
================
TestConcurrentCaptureHasNoBlindSpot

A three-snapshot capture whose trace carries zone regions and whose
profile carries zone labels, both over one window: every check reads
one quantity two ways and none disagrees.
================
*/
func TestConcurrentCaptureHasNoBlindSpot(t *testing.T) {
	dir := t.TempDir()
	writeRegionTraceFixture(t, dir)
	stats, err := reduceTrace(filepath.Join(dir, "trace.out"))
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := labelledProfile(int64(stats.runningMs() * 1e6)).Write(&buf); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "cpu.pb.gz"), buf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	ticks := int64(fixtureRegionTicks)
	from, to := fixtureSnapshots(ticks, stats.TickWallMs/float64(ticks))
	later := to
	later.TickCount += 100
	snapshotJSON(t, dir, "metrics-1.json", from)
	snapshotJSON(t, dir, "metrics-2.json", to)
	snapshotJSON(t, dir, "metrics-3.json", later)

	var out bytes.Buffer
	blind, err := analyzeDir(dir, "", &out)
	if err != nil {
		t.Fatal(err)
	}
	text := out.String()
	if blind != 0 {
		t.Fatalf("%d BLIND SPOT lines on a consistent concurrent capture:\n%s", blind, text)
	}
	for _, want := range []string{"cpu 8 ticks, trace 8 ticks", "PASS  trace on-tick wall", "PASS  profile CPU vs trace running", "tick CPU by innermost zone"} {
		if !strings.Contains(text, want) {
			t.Fatalf("output missing %q:\n%s", want, text)
		}
	}
	if strings.Contains(text, "note: the") {
		t.Fatalf("a labelled, regioned capture printed a fallback note:\n%s", text)
	}
}

/*
================
TestBootSnapshotKeepsItsPlace

A capture started at the server's first tick has tick_count 0 in its
first snapshot. It is still the first snapshot: the profile and the
trace scale by metrics-1..2, never by the window that skips it.
================
*/
func TestBootSnapshotKeepsItsPlace(t *testing.T) {
	dir := t.TempDir()
	for i, count := range []uint64{0, 121, 722} {
		snapshotJSON(t, dir, "metrics-"+string(rune('1'+i))+".json", metricsSnapshot{TickCount: count, TickMeanMs: 50})
	}
	var out bytes.Buffer
	if _, err := analyzeDir(dir, "", &out); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"window: 722 ticks", "cpu 121 ticks, trace 121 ticks"} {
		if !strings.Contains(out.String(), want) {
			t.Fatalf("output missing %q:\n%s", want, out.String())
		}
	}
}
