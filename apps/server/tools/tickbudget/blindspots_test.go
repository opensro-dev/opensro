/*
===========================================================================

blindspots_test.go - the reads that used to mislead, and the new ones

Each test here is one blind spot of the 2026-12-02 live capture: a
check that failed on a healthy tick, a row printed under the wrong
parent, time no row claimed, a profile read that named the wrong
frames, and two numbers the budget did not print at all.

===========================================================================
*/

package main

import (
	"bytes"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/google/pprof/profile"
)

const (
	// A tick of blindTickWallMs on the wall clock that runs for
	// blindRunningMs and waits on a lock and a processor for the rest.
	blindTickWallMs = 100.0
	blindRunningMs  = 70.0
	blindBlockedMs  = 28.0
	blindRunnableMs = 2.0

	// The live shape of the hooks: a before-hook, a hook whose steps
	// claim all but a tenth of it, and one whose steps leave two fifths.
	blindBeforeHooksMs  = 2.1
	blindBeforeHookMs   = 2.0
	blindHooksMs        = 50.0
	blindActionMs       = 40.0
	blindActionStepAMs  = 30.0
	blindActionStepBMs  = 6.0
	blindSkillObjectsMs = 10.0
	blindSkillStepMs    = 6.0
	blindDivisionsMs    = 47.9

	blindSampleNs    = 1_000_000
	blindTickSamples = 30
	blindLoopSamples = 10
	blindProfileTop  = 10

	// Two snapshots of a wait histogram, and the window between them.
	waitFixtureWindowSamples = 100
	waitFixtureP50Ms         = 50.0
	waitFixtureP99Ms         = 125.0
	waitFixtureMaxMs         = 131.5
)

var waitFixtureBounds = []float64{1, 2, 5, 10, 16, 25, 50, 100, 125, 150, 200, 250, 1000}

/*
================
checkNamed
================
*/
func checkNamed(t *testing.T, checks []check, name string) check {
	t.Helper()
	for _, c := range checks {
		if c.Name == name {
			return c
		}
	}
	t.Fatalf("no check named %q", name)
	return check{}
}

/*
================
blindHookZones

The hooks of the live capture in small: phase:total is the sum of its
phases, the before-hook is a before_hook, and every step names its hook.
================
*/
func blindHookZones() map[string]float64 {
	return map[string]float64{
		zonePhaseTotal:                blindBeforeHooksMs + blindDivisionsMs + blindHooksMs,
		zonePhaseBeforeHooks:          blindBeforeHooksMs,
		zonePhaseDivisions:            blindDivisionsMs,
		zonePhaseHooks:                blindHooksMs,
		"division:global-official":    blindDivisionsMs,
		"sub:monsterLeg":              blindDivisionsMs,
		"before_hook:monster-actions": blindBeforeHookMs,
		"hook:action":                 blindActionMs,
		"hook:skill-objects":          blindSkillObjectsMs,
		"step:action/advancePets":     blindActionStepAMs,
		"step:action/advanceCasts":    blindActionStepBMs,
		"step:skill-objects/field":    blindSkillStepMs,
	}
}

/*
================
TestTraceCheckComparesWallWithWall

A tick that waits on a lock is on the tick for that wait, and its zones
time it. The trace check must add the tick goroutines' blocked and
runnable time to their running time; comparing running time alone with
the zones failed every capture whose tick contended a lock.
================
*/
func TestTraceCheckComparesWallWithWall(t *testing.T) {
	trace := &traceStats{RunningMs: blindRunningMs, BlockedMs: blindBlockedMs, RunnableMs: blindRunnableMs}
	onTheWall := &measurements{zones: map[string]float64{zonePhaseTotal: blindTickWallMs}, trace: trace, traceTick: 1}
	if c := checkNamed(t, reconcile(onTheWall), checkTraceWallName); c.Status != statusPass {
		t.Fatalf("a tick of %v ms that ran %v and waited the rest: %s (%s)", blindTickWallMs, blindRunningMs, c.Status, c.Detail)
	}
	// Zones that read only the running time are the hole the check is for.
	runningOnly := &measurements{zones: map[string]float64{zonePhaseTotal: blindRunningMs}, trace: trace, traceTick: 1}
	if c := checkNamed(t, reconcile(runningOnly), checkTraceWallName); c.Status != statusFail {
		t.Fatalf("zones %v ms short of the trace's wall: %s (%s)", blindBlockedMs+blindRunnableMs, c.Status, c.Detail)
	}
}

/*
================
TestTraceCheckReadsTheTracesOwnWindow

The trace covers five seconds of a ninety-five second capture. Its
check reads the zones of the snapshots that bracket it, not the whole
capture's, so a tick that changed during the capture is not a
disagreement.
================
*/
func TestTraceCheckReadsTheTracesOwnWindow(t *testing.T) {
	trace := &traceStats{RunningMs: blindTickWallMs}
	m := &measurements{
		zones:     map[string]float64{zonePhaseTotal: blindRunningMs},
		traceWin:  window{ZoneMsPerTick: map[string]float64{zonePhaseTotal: blindTickWallMs}},
		trace:     trace,
		traceTick: 1,
	}
	if c := checkNamed(t, reconcile(m), checkTraceWallName); c.Status != statusPass {
		t.Fatalf("the trace agrees with its own window's zones: %s (%s)", c.Status, c.Detail)
	}
}

/*
================
TestBeforeHookNestsUnderItsPhase

A before_hook is a child of phase:before_hooks in the table and in the
children check. The same hook as a plain "hook:" (a server that did not
say which phase ran it) is read against both hook phases together:
counted under phase:hooks alone it failed the check, the false alarm of
every older capture, and printed a negative unattributed row.
================
*/
func TestBeforeHookNestsUnderItsPhase(t *testing.T) {
	zones := blindHookZones()
	if c := checkNamed(t, reconcile(&measurements{zones: zones}), checkChildrenName); c.Status != statusPass {
		t.Fatalf("named parents: %s (%s)", c.Status, c.Detail)
	}
	if parent := parentOf(newZoneTree(zones).rows(), "before_hook:monster-actions"); parent != zonePhaseBeforeHooks {
		t.Fatalf("the before-hook prints under %q, want %q", parent, zonePhaseBeforeHooks)
	}

	older := blindHookZones()
	delete(older, "before_hook:monster-actions")
	older["hook:monster-actions"] = blindBeforeHookMs
	if c := checkNamed(t, reconcile(&measurements{zones: older}), checkChildrenName); c.Status != statusPass {
		t.Fatalf("a before-hook keyed as a hook: %s (%s)", c.Status, c.Detail)
	}
	unattributed := rowNamed(newZoneTree(older).rows(), unattributedLabel+" (hooks)")
	if unattributed == nil || unattributed.MsPerTick < 0 {
		t.Fatalf("an older capture's unattributed hooks row = %+v, want it not below zero", unattributed)
	}
	// Children over both phases together are still a breach.
	older["hook:action"] += blindBeforeHooksMs + blindHooksMs
	if c := checkNamed(t, reconcile(&measurements{zones: older}), checkChildrenName); c.Status != statusFail {
		t.Fatalf("hooks above both hook phases: %s (%s)", c.Status, c.Detail)
	}
}

/*
================
parentOf

The key of the row whose children hold key, or "".
================
*/
func parentOf(rows []*zoneRow, key string) string {
	for _, row := range rows {
		if hasChild(row, key) {
			return row.Key
		}
		if parent := parentOf(row.Children, key); parent != "" {
			return parent
		}
	}
	return ""
}

/*
================
hasChild
================
*/
func hasChild(row *zoneRow, key string) bool {
	for _, child := range row.Children {
		if child.Key == key {
			return true
		}
	}
	return false
}

/*
================
rowNamed
================
*/
func rowNamed(rows []*zoneRow, key string) *zoneRow {
	var flat []*zoneRow
	flattenRows(rows, &flat)
	for _, row := range flat {
		if row.Key == key {
			return row
		}
	}
	return nil
}

/*
================
TestEachHookPrintsTheTimeItsStepsLeaveUnclaimed

A step names its hook, so it prints under that hook and the hook prints
what its steps leave. The hook whose steps leave two fifths of it is a
BLIND SPOT; the one that leaves a tenth is not.
================
*/
func TestEachHookPrintsTheTimeItsStepsLeaveUnclaimed(t *testing.T) {
	zones := blindHookZones()
	rows := newZoneTree(zones).rows()
	if parent := parentOf(rows, "step:skill-objects/field"); parent != "hook:skill-objects" {
		t.Fatalf("the step prints under %q, want its hook", parent)
	}
	unattributed := rowNamed(rows, unattributedLabel+" (skill-objects)")
	if unattributed == nil || unattributed.MsPerTick != blindSkillObjectsMs-blindSkillStepMs {
		t.Fatalf("the hook's unclaimed row = %+v, want %v ms/tick", unattributed, blindSkillObjectsMs-blindSkillStepMs)
	}

	c := checkNamed(t, reconcile(&measurements{zones: zones}), checkUnclaimedName)
	if c.Status != statusFail || !strings.Contains(c.Detail, "hook:skill-objects") {
		t.Fatalf("a hook two fifths unclaimed: %s (%s)", c.Status, c.Detail)
	}
	if strings.Contains(c.Detail, "hook:action") {
		t.Fatalf("a hook a tenth unclaimed was reported: %s", c.Detail)
	}
}

/*
================
TestBareStepsStillReadAsOneGroup

A capture whose steps do not name their hook keeps the old table: the
steps as one group under phase:hooks. The unclaimed check then says it
could not read the hooks, instead of passing in silence.
================
*/
func TestBareStepsStillReadAsOneGroup(t *testing.T) {
	zones := map[string]float64{
		zonePhaseTotal: blindHooksMs, zonePhaseHooks: blindHooksMs,
		"hook:action": blindActionMs, "hook:skill-objects": blindSkillObjectsMs,
		"step:advancePets": blindActionStepAMs,
	}
	rows := newZoneTree(zones).rows()
	if parent := parentOf(rows, "step:advancePets"); parent != zonePhaseHooks {
		t.Fatalf("a bare step prints under %q, want %q", parent, zonePhaseHooks)
	}
	if rowNamed(rows, unattributedLabel+" (steps)") == nil {
		t.Fatal("the bare steps' group lost its unattributed row")
	}
	c := checkNamed(t, reconcile(&measurements{zones: zones}), checkUnclaimedName)
	if c.Status != statusPass || !strings.Contains(c.Detail, "do not name their hook") {
		t.Fatalf("bare steps: %s (%s)", c.Status, c.Detail)
	}
}

/*
================
blindProfile

A CPU profile of blindTickSamples samples on the tick (leaf, step, tick
entry, goroutine launcher) and blindLoopSamples on a session loop.
================
*/
func blindProfile() *cpuProfile {
	names := []string{
		"opensro.test/action.petStepWork", "opensro.test/action.(*Runtime).advancePets",
		"opensro.test/simulation.(*Ticker).runScheduledTick", "golang.org/x/sync/errgroup.(*Group).Go.func1",
		"opensro.test/transport.(*Session).readLoop",
	}
	var locations []*profile.Location
	for i, name := range names {
		function := &profile.Function{ID: uint64(i + 1), Name: name}
		locations = append(locations, &profile.Location{ID: uint64(i + 1), Line: []profile.Line{{Function: function}}})
	}
	prof := &profile.Profile{SampleType: []*profile.ValueType{{Type: "cpu", Unit: "nanoseconds"}}}
	for i := 0; i < blindTickSamples; i++ {
		prof.Sample = append(prof.Sample, &profile.Sample{Location: locations[:4], Value: []int64{blindSampleNs}})
	}
	for i := 0; i < blindLoopSamples; i++ {
		prof.Sample = append(prof.Sample, &profile.Sample{Location: locations[4:], Value: []int64{blindSampleNs}})
	}
	return &cpuProfile{prof: prof, cpuIndex: 0}
}

/*
================
funcsOf
================
*/
func funcsOf(rows []funcTime) []string {
	names := make([]string, 0, len(rows))
	for _, row := range rows {
		names = append(names, row.Func)
	}
	return names
}

/*
================
TestFramesUnderAZoneAreTheZonesOwn

The frames under a zone are the zone's function and what it calls. The
tick entry and the goroutine's launcher sit above every zone; they were
the three frames this read printed for each one. A zone named like a
package ("action") does not match that package's every function.
================
*/
func TestFramesUnderAZoneAreTheZonesOwn(t *testing.T) {
	cpu := blindProfile()
	got := strings.Join(funcsOf(cpu.topFuncsUnder(zonePattern("step:action/advancePets"), blindProfileTop)), " ")
	for _, want := range []string{"advancePets", "petStepWork"} {
		if !strings.Contains(got, want) {
			t.Fatalf("frames under the step = %q, missing %q", got, want)
		}
	}
	for _, above := range []string{"runScheduledTick", "errgroup"} {
		if strings.Contains(got, above) {
			t.Fatalf("frames under the step = %q, holding %q from above it", got, above)
		}
	}
	if under := cpu.topFuncsUnder(regexp.MustCompile("action"), blindProfileTop); len(under) != 0 {
		t.Fatalf("a zone named for a package matched %v", funcsOf(under))
	}
}

/*
================
TestProcessCPUIsFiledByOwner

Every sample is under exactly one owner: the tick goroutines as one
row, the session loop under its own function, past the launcher frames.
The rows sum to the profile.
================
*/
func TestProcessCPUIsFiledByOwner(t *testing.T) {
	cpu := blindProfile()
	rows, restMs := cpu.byOwner(blindProfileTop)
	if restMs != 0 || len(rows) != 2 {
		t.Fatalf("owners = %+v with %v ms folded, want two rows", rows, restMs)
	}
	wantTickMs := float64(blindTickSamples*blindSampleNs) / 1e6
	wantLoopMs := float64(blindLoopSamples*blindSampleNs) / 1e6
	if rows[0].Func != tickOwner || rows[0].Ms != wantTickMs {
		t.Fatalf("heaviest owner = %+v, want the tick goroutines at %v ms", rows[0], wantTickMs)
	}
	if !strings.HasSuffix(rows[1].Func, "readLoop") || rows[1].Ms != wantLoopMs {
		t.Fatalf("second owner = %+v, want the session loop at %v ms", rows[1], wantLoopMs)
	}
	// Folded past the limit, nothing is lost.
	top, restMs := cpu.byOwner(1)
	if len(top) != 1 || restMs != wantLoopMs {
		t.Fatalf("folding to one owner left %+v and %v ms", top, restMs)
	}
}

/*
================
waitFixture

A wait histogram with count samples in the bucket whose bound is
boundMs, on top of base.
================
*/
func waitFixture(base *waitHistogram, boundMs float64, count uint64) *waitHistogram {
	out := &waitHistogram{BoundsMs: waitFixtureBounds, Buckets: make([]uint64, len(waitFixtureBounds)+1), MaxMs: waitFixtureMaxMs}
	if base != nil {
		copy(out.Buckets, base.Buckets)
	}
	for i, bound := range waitFixtureBounds {
		if bound == boundMs {
			out.Buckets[i] += count
		}
	}
	return out
}

/*
================
TestWaitWindowReadsOnlyWhatTheWindowAdded

A wait histogram is cumulative since boot; the window's read is the
difference of two snapshots. Ninety-nine samples at one bound and one
at a higher bound read as that p50 and that p99, whatever the server
counted before the window.
================
*/
func TestWaitWindowReadsOnlyWhatTheWindowAdded(t *testing.T) {
	from := waitFixture(nil, waitFixtureBounds[0], waitFixtureWindowSamples*waitFixtureWindowSamples)
	to := waitFixture(waitFixture(from, waitFixtureP50Ms, waitFixtureWindowSamples-1), waitFixtureP99Ms, 1)
	wait, ok := diffWait(from, to)
	if !ok || wait.Samples != waitFixtureWindowSamples {
		t.Fatalf("window = %+v (ok %v), want %d samples", wait, ok, waitFixtureWindowSamples)
	}
	if wait.P50Ms != waitFixtureP50Ms || wait.P99Ms != waitFixtureP50Ms {
		t.Fatalf("p50 %v, p99 %v; want both %v (the 99th of 100 is still in the lower bucket)", wait.P50Ms, wait.P99Ms, waitFixtureP50Ms)
	}
	if _, ok := diffWait(nil, to); ok {
		t.Fatal("a window whose first snapshot lacks the histogram read as measured")
	}
}

/*
================
TestBudgetPrintsThePongWaitOrSaysItCannot

The server's share of a ping is a line of the budget when the capture
has it, and a line saying it is missing when it does not: its absence
was the blind spot.
================
*/
func TestBudgetPrintsThePongWaitOrSaysItCannot(t *testing.T) {
	dir := buildConsistentDir(t)
	var without bytes.Buffer
	if _, err := analyzeDir(dir, "", &without); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(without.String(), "write waits: not in this capture") {
		t.Fatalf("a capture without the histograms does not say so:\n%s", without.String())
	}

	snaps, err := loadSnapshots(dir)
	if err != nil {
		t.Fatal(err)
	}
	from, to := snaps[0], snaps[len(snaps)-1]
	from.PongWaitMs = waitFixture(nil, waitFixtureBounds[0], 1)
	to.PongWaitMs = waitFixture(from.PongWaitMs, waitFixtureP99Ms, waitFixtureWindowSamples)
	snapshotJSON(t, dir, filepath.Base("metrics-1.json"), from)
	snapshotJSON(t, dir, filepath.Base("metrics-2.json"), to)
	var with bytes.Buffer
	if _, err := analyzeDir(dir, "", &with); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{waitPong, "100 samples", "p99 125 ms"} {
		if !strings.Contains(with.String(), want) {
			t.Fatalf("the budget is missing %q:\n%s", want, with.String())
		}
	}
}
