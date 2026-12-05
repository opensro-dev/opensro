/*
===========================================================================

analyze.go - one capture directory read as a single tick budget

Three independent sources are read and then reconciled, never merged
silently: the exact zone ledger (metrics snapshot diffs), the CPU
profile (every sample, no node dropping), and the execution trace
(scheduler truth for the tick goroutines). Where two sources disagree
beyond tolerance the budget prints a BLIND SPOT line naming both -
the tool never picks a winner, because a disagreement is exactly the
blind spot the hand analysis kept walking into (#2824).

===========================================================================
*/

package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

// How much of each profile read the budget prints. The reconciliation's
// tolerances live with the checks (checks.go).
const (
	topFramesPerZone = 3
	topFuncsOverall  = 15
	// topOwners is how many goroutine owners the process CPU read names
	// before it folds the rest into one row.
	topOwners   = 8
	otherOwners = "(every other owner)"
)

// tickEntryPattern gathers a whole-tick phase's frames: everything under
// the tick's entries.
var tickEntryPattern = regexp.MustCompile(`Ticker\)\.(runScheduledTick|runDivision)`)

/*
================
measurements

Everything the reconciliation judges, gathered from the three
sources. A nil pointer means that source is absent from the capture.
================
*/
type measurements struct {
	overall   window
	cpuWindow window
	traceWin  window
	zones     map[string]float64
	cpu       *cpuProfile
	cpuTicks  int64
	trace     *traceStats
	traceTick int64
}

/*
================
budget

The budget.json document: windows, zone rows flattened, checks and
target gaps, so a later read (or #2150's table) needs no re-parse of
the printed table.
================
*/
type budget struct {
	Windows struct {
		Ticks          int64   `json:"ticks"`
		WallMs         float64 `json:"wall_ms"`
		MeanMsPerTick  float64 `json:"mean_ms_per_tick"`
		AllocBytesTick float64 `json:"alloc_bytes_per_tick"`
		SessionsFrom   int     `json:"sessions_from"`
		SessionsTo     int     `json:"sessions_to"`
		CPUTicks       int64   `json:"cpu_window_ticks"`
		TraceTicks     int64   `json:"trace_window_ticks"`
	} `json:"windows"`
	Zones []struct {
		Key       string  `json:"key"`
		MsPerTick float64 `json:"ms_per_tick"`
	} `json:"zones"`
	Checks     []check  `json:"checks"`
	BlindSpots []string `json:"blind_spots,omitempty"`
	Targets    []struct {
		Key    string  `json:"key"`
		Now    float64 `json:"now_ms_per_tick"`
		Target float64 `json:"target_ms_per_tick"`
		Gap    float64 `json:"gap_ms_per_tick"`
	} `json:"targets,omitempty"`
	ProfileTop []funcTime `json:"profile_top,omitempty"`
	// ProcessCPU is the whole process's CPU by goroutine owner, in
	// ms/tick, and WriteWaits the window's read of the wait histograms.
	ProcessCPU []funcTime            `json:"process_cpu_by_owner,omitempty"`
	WriteWaits map[string]waitWindow `json:"write_waits,omitempty"`
	Trace      *struct {
		Goroutines        int     `json:"goroutines"`
		RunningMsPerTick  float64 `json:"running_ms_per_tick"`
		RunnableMsPerTick float64 `json:"runnable_ms_per_tick"`
		BlockedMsPerTick  float64 `json:"blocked_ms_per_tick"`
		IdleMsPerTick     float64 `json:"idle_ms_per_tick"`
	} `json:"trace,omitempty"`
}

/*
================
splitZoneKey
================
*/
func splitZoneKey(key string) (kind, name string) {
	kind, name, _ = strings.Cut(key, ":")
	return kind, name
}

/*
================
sortedZoneKeys

Zone keys of one kind, heaviest per tick first.
================
*/
func sortedZoneKeys(zones map[string]float64, kind string) []string {
	var keys []string
	for key := range zones {
		if k, _ := splitZoneKey(key); k == kind {
			keys = append(keys, key)
		}
	}
	sort.Slice(keys, func(i, j int) bool {
		if zones[keys[i]] != zones[keys[j]] {
			return zones[keys[i]] > zones[keys[j]]
		}
		return keys[i] < keys[j]
	})
	return keys
}

/*
================
sumKeys
================
*/
func sumKeys(zones map[string]float64, keys []string) float64 {
	total := 0.0
	for _, key := range keys {
		total += zones[key]
	}
	return total
}

/*
================
flattenRows
================
*/
func flattenRows(rows []*zoneRow, out *[]*zoneRow) {
	for _, r := range rows {
		*out = append(*out, r)
		flattenRows(r.Children, out)
	}
}

/*
================
zonePattern

The function regex a zone's CPU frames are gathered under: the zone
name as it appears in server function names (a step's own name, without
the hook its key carries); the whole-tick phases gather under the tick
entries.
================
*/
func zonePattern(key string) *regexp.Regexp {
	kind, name := splitZoneKey(key)
	if kind == zoneKindPhase {
		return tickEntryPattern
	}
	// A step's key carries its hook; its functions carry the step's name.
	if _, step, owned := strings.Cut(name, zoneOwnerSeparator); kind == zoneKindStep && owned {
		name = step
	}
	if name == "" {
		return nil
	}
	return regexp.MustCompile(`(?i)` + regexp.QuoteMeta(name))
}

/*
================
loadTargets
================
*/
func loadTargets(path string) (map[string]float64, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	targets := make(map[string]float64)
	if err := json.Unmarshal(raw, &targets); err != nil {
		return nil, fmt.Errorf("%s: targets are a JSON object of zone key -> ms/tick: %w", path, err)
	}
	return targets, nil
}

/*
================
gatherMeasurements

Read every source a capture directory holds.
================
*/
func gatherMeasurements(dir string) (*measurements, []string, error) {
	snaps, err := loadSnapshots(dir)
	if err != nil {
		return nil, nil, err
	}
	overall, cpuWin, traceWin, err := pickWindows(snaps)
	if err != nil {
		return nil, nil, err
	}
	m := &measurements{overall: overall, cpuWindow: cpuWin, traceWin: traceWin, zones: overall.ZoneMsPerTick, cpuTicks: cpuWin.Ticks, traceTick: traceWin.Ticks}
	var notes []string
	if len(overall.ZoneMsPerTick) == 0 {
		notes = append(notes, "note: the metrics snapshots carry no tick_zones (a build from before the zone ledger) - zone rows and zone checks are skipped, profile and trace still reconcile")
	}
	if cpuPath, ok := findCPUProfile(dir); ok {
		if cpu, err := loadCPUProfile(cpuPath); err == nil {
			m.cpu = cpu
			if !cpu.labelled {
				notes = append(notes, "note: the CPU profile carries no zone labels (a server from before #4587) - tick samples are found by their stacks and zone frames by their names")
			}
		} else {
			notes = append(notes, "note: CPU profile not read: "+err.Error())
		}
	}
	tracePath := filepath.Join(dir, "trace.out")
	if _, err := os.Stat(tracePath); err == nil {
		if stats, err := reduceTrace(tracePath); err == nil {
			m.trace = stats
			if stats.Regioned && stats.Ticks > 0 {
				// The trace's own ticks: its closed phase:total regions.
				m.traceTick = stats.Ticks
			} else {
				notes = append(notes, "note: the trace carries no zone regions (a server from before #4587) - tick goroutines are found by their stacks, which misses a worker that never blocks on the tick")
			}
		} else {
			notes = append(notes, "note: execution trace not read: "+err.Error())
		}
	}
	return m, notes, nil
}

/*
================
analyzeDir

Print the budget for one capture directory and write its budget.json.
Returns the number of BLIND SPOT lines printed.
================
*/
func analyzeDir(dir, targetsPath string, w io.Writer) (int, error) {
	m, notes, err := gatherMeasurements(dir)
	if err != nil {
		return 0, err
	}
	var targets map[string]float64
	if targetsPath != "" {
		if targets, err = loadTargets(targetsPath); err != nil {
			return 0, err
		}
	}

	fmt.Fprintf(w, "tick budget: %s\n", dir)
	for _, note := range notes {
		fmt.Fprintln(w, note)
	}
	fmt.Fprintf(w, "window: %d ticks, %.1f ms of tick wall (%.3f ms/tick mean), allocation %.0f bytes/tick, live sessions %d -> %d\n",
		m.overall.Ticks, m.overall.WallMs, m.overall.MeanMsPerTick, m.overall.AllocBytesTick, m.overall.SessionsFrom, m.overall.SessionsTo)
	fmt.Fprintf(w, "windows for profile and trace: cpu %d ticks, trace %d ticks\n\n", m.cpuTicks, m.traceTick)
	printWaits(w, m.overall)

	rows := newZoneTree(m.zones).rows()
	var flat []*zoneRow
	flattenRows(rows, &flat)
	if len(flat) > 0 {
		fmt.Fprintln(w, "zones (ms/tick, exact from tick_zones):")
		for _, r := range flat {
			fmt.Fprintf(w, "%s%-28s %9.3f\n", strings.Repeat("  ", r.Depth+1), r.Key, r.MsPerTick)
		}
		fmt.Fprintln(w)
	}

	printLegCensus(w, m.overall)

	if m.cpu != nil {
		fmt.Fprintf(w, "cpu profile: %.1f ms over %d samples = %.3f ms/tick whole process, %.3f ms/tick on the tick goroutines (cpu window)\n",
			m.cpu.totalMs(), m.cpu.samples, m.cpu.totalMs()/float64(m.cpuTicks), m.cpu.tickMs()/float64(m.cpuTicks))
		fmt.Fprintln(w, "top cumulative functions (no node dropping):")
		for _, ft := range m.cpu.topFuncs(topFuncsOverall) {
			fmt.Fprintf(w, "  %9.3f ms/tick  %s\n", ft.Ms/float64(m.cpuTicks), ft.Func)
		}
		fmt.Fprintln(w)
		printOwners(w, m.cpu, m.cpuTicks)
		printZoneCPU(w, m.cpu, m.cpuTicks)
		printZoneFrames(w, m, flat)
	}

	if m.trace != nil {
		fmt.Fprintf(w, "trace: %d tick goroutines over %.1f ms: running %.3f ms/tick, runnable %.3f ms/tick, blocked %.3f ms/tick, waiting between ticks %.3f ms/tick\n",
			m.trace.Goroutines, m.trace.DurationMs, m.trace.runningMs()/float64(m.traceTick),
			m.trace.RunnableMs/float64(m.traceTick), m.trace.BlockedMs/float64(m.traceTick), m.trace.IdleMs/float64(m.traceTick))
		if len(m.trace.topBlocking) > 0 {
			fmt.Fprintln(w, "top blocking stacks (transitions into waiting):")
			for _, sc := range m.trace.topBlocking {
				fmt.Fprintf(w, "  %5d  %s\n", sc.Count, sc.Stack)
			}
		}
		if len(m.trace.topRunnable) > 0 {
			fmt.Fprintln(w, "top runnable stacks (transitions into runnable):")
			for _, sc := range m.trace.topRunnable {
				fmt.Fprintf(w, "  %5d  %s\n", sc.Count, sc.Stack)
			}
		}
		fmt.Fprintln(w)
	}

	checks := reconcile(m)
	blindSpots := 0
	fmt.Fprintln(w, "reconciliation:")
	for _, c := range checks {
		if c.Status == "FAIL" {
			blindSpots++
			fmt.Fprintf(w, "  FAIL  %s\n", c.Detail)
		} else {
			fmt.Fprintf(w, "  %-4s  %s: %s\n", c.Status, c.Name, c.Detail)
		}
	}
	fmt.Fprintln(w)

	doc := budget{}
	doc.Windows.Ticks = m.overall.Ticks
	doc.Windows.WallMs = m.overall.WallMs
	doc.Windows.MeanMsPerTick = m.overall.MeanMsPerTick
	doc.Windows.AllocBytesTick = m.overall.AllocBytesTick
	doc.Windows.SessionsFrom = m.overall.SessionsFrom
	doc.Windows.SessionsTo = m.overall.SessionsTo
	doc.Windows.CPUTicks = m.cpuTicks
	doc.Windows.TraceTicks = m.traceTick
	for _, r := range flat {
		doc.Zones = append(doc.Zones, struct {
			Key       string  `json:"key"`
			MsPerTick float64 `json:"ms_per_tick"`
		}{Key: r.Key, MsPerTick: r.MsPerTick})
	}
	doc.Checks = checks
	for _, c := range checks {
		if c.Status == "FAIL" {
			doc.BlindSpots = append(doc.BlindSpots, c.Detail)
		}
	}
	if m.cpu != nil {
		for _, ft := range m.cpu.topFuncs(topFuncsOverall) {
			doc.ProfileTop = append(doc.ProfileTop, funcTime{Func: ft.Func, Ms: ft.Ms / float64(m.cpuTicks)})
		}
		doc.ProcessCPU = ownersPerTick(m.cpu, m.cpuTicks)
	}
	if len(m.overall.Waits) > 0 {
		doc.WriteWaits = m.overall.Waits
	}
	if m.trace != nil {
		doc.Trace = &struct {
			Goroutines        int     `json:"goroutines"`
			RunningMsPerTick  float64 `json:"running_ms_per_tick"`
			RunnableMsPerTick float64 `json:"runnable_ms_per_tick"`
			BlockedMsPerTick  float64 `json:"blocked_ms_per_tick"`
			IdleMsPerTick     float64 `json:"idle_ms_per_tick"`
		}{Goroutines: m.trace.Goroutines, RunningMsPerTick: m.trace.runningMs() / float64(m.traceTick),
			RunnableMsPerTick: m.trace.RunnableMs / float64(m.traceTick), BlockedMsPerTick: m.trace.BlockedMs / float64(m.traceTick),
			IdleMsPerTick: m.trace.IdleMs / float64(m.traceTick)}
	}

	if len(targets) > 0 {
		keys := make([]string, 0, len(targets))
		for key := range targets {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		fmt.Fprintln(w, "targets (ms/tick):")
		fmt.Fprintf(w, "  %-28s %9s %9s %9s\n", "zone", "now", "target", "gap")
		for _, key := range keys {
			now := m.zones[key]
			gap := now - targets[key]
			fmt.Fprintf(w, "  %-28s %9.3f %9.3f %+9.3f\n", key, now, targets[key], gap)
			doc.Targets = append(doc.Targets, struct {
				Key    string  `json:"key"`
				Now    float64 `json:"now_ms_per_tick"`
				Target float64 `json:"target_ms_per_tick"`
				Gap    float64 `json:"gap_ms_per_tick"`
			}{Key: key, Now: now, Target: targets[key], Gap: gap})
		}
		fmt.Fprintln(w)
	}

	raw, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return blindSpots, err
	}
	if err := os.WriteFile(filepath.Join(dir, "budget.json"), append(raw, '\n'), 0o644); err != nil {
		return blindSpots, err
	}
	if blindSpots > 0 {
		fmt.Fprintf(w, "%d BLIND SPOT line(s) above: the sources disagree and the tool does not pick a winner.\n", blindSpots)
	}
	return blindSpots, nil
}

/*
================
printWaits

The window's read of the two waits the tick's write window adds to a
session's output. pong_wait_ms is the server's share of the ping a
player reads; a capture that lacks it says so instead of printing
nothing, because its absence is the blind spot.
================
*/
func printWaits(w io.Writer, win window) {
	if len(win.Waits) == 0 {
		fmt.Fprintln(w, "write waits: not in this capture (the server did not serve pong_wait_ms and tick_write_hold_ms yet)")
		fmt.Fprintln(w)
		return
	}
	fmt.Fprintln(w, "write waits (window; a percentile reads as its bucket's upper bound, the maximum is since boot):")
	for _, name := range []string{waitPong, waitTickWriteHold} {
		if wait, ok := win.Waits[name]; ok {
			fmt.Fprintf(w, "  %-20s %d samples, p50 %.0f ms, p99 %.0f ms, max since boot %.3f ms\n", name, wait.Samples, wait.P50Ms, wait.P99Ms, wait.MaxSinceBootMs)
		}
	}
	fmt.Fprintln(w)
}

/*
================
ownersPerTick

The process CPU by goroutine owner, in ms/tick, the rest folded into one
last row.
================
*/
func ownersPerTick(cpu *cpuProfile, ticks int64) []funcTime {
	top, restMs := cpu.byOwner(topOwners)
	rows := make([]funcTime, 0, len(top)+1)
	for _, row := range top {
		rows = append(rows, funcTime{Func: row.Func, Ms: row.Ms / float64(ticks)})
	}
	if restMs > 0 {
		rows = append(rows, funcTime{Func: otherOwners, Ms: restMs / float64(ticks)})
	}
	return rows
}

/*
================
printOwners

What the whole process spent its CPU on, by what each goroutine is for.
The tick goroutines are one row; the others are what the profile check
calls "the rest of the process".
================
*/
func printOwners(w io.Writer, cpu *cpuProfile, ticks int64) {
	fmt.Fprintln(w, "process CPU by goroutine owner (ms/tick; every sample is under exactly one owner):")
	for _, row := range ownersPerTick(cpu, ticks) {
		fmt.Fprintf(w, "  %9.3f ms/tick  %s\n", row.Ms, row.Func)
	}
	fmt.Fprintln(w)
}

/*
================
printZoneCPU

The tick's CPU by the innermost zone each sample ran in: every tick
millisecond of the profile under exactly one zone. Needs the zone
labels; an older profile prints nothing here.
================
*/
func printZoneCPU(w io.Writer, cpu *cpuProfile, ticks int64) {
	if !cpu.labelled {
		return
	}
	fmt.Fprintln(w, "tick CPU by innermost zone (ms/tick, from the zone labels; a zone's own time, its inner zones apart):")
	for _, row := range cpu.byZone(topZonesByCPU) {
		fmt.Fprintf(w, "  %9.3f ms/tick  %s\n", row.Ms/float64(ticks), row.Func)
	}
	fmt.Fprintln(w)
}

/*
================
printZoneFrames

Each zone row's top frames, under the row's key.
================
*/
func printZoneFrames(w io.Writer, m *measurements, flat []*zoneRow) {
	if len(flat) == 0 {
		return
	}
	heading := "top frames under each zone (cumulative, the zone's own function and what it calls):"
	if m.cpu.labelled {
		heading = "top frames of each zone's own samples (its entry first, then what it calls):"
	}
	fmt.Fprintln(w, heading)
	for _, r := range flat {
		top := m.cpu.framesOf(r.Key)
		if strings.HasPrefix(r.Key, unattributedLabel) || len(top) == 0 {
			continue
		}
		fmt.Fprintf(w, "  %s:\n", r.Key)
		for _, ft := range top {
			fmt.Fprintf(w, "    %9.3f ms/tick  %s\n", ft.Ms/float64(m.cpuTicks), ft.Func)
		}
	}
	fmt.Fprintln(w)
}

/*
================
printLegCensus

The monster leg's window read (#3119): actors dispatched, steps and
settled re-checks per tick, the rest guards as shares of the window's
steps, and the steps split by the mode each step read. A capture from
before the monster_leg block existed prints nothing here - the census
was not recorded, and silence says so.
================
*/
func printLegCensus(w io.Writer, win window) {
	if len(win.LegDeltas) == 0 || win.Ticks <= 0 {
		return
	}
	ticks := float64(win.Ticks)
	steps := win.LegDeltas["steps"]
	fmt.Fprintln(w, "monster leg (window deltas per tick):")
	fmt.Fprintf(w, "  actors dispatched %.2f/tick, steps %.2f/tick, re-checks settled %.2f/tick\n",
		float64(win.LegDeltas["actors"])/ticks, float64(steps)/ticks, float64(win.LegDeltas["rechecked"])/ticks)
	if steps == 0 {
		fmt.Fprintln(w)
		return
	}
	var guards []string
	for key := range win.LegDeltas {
		if name, ok := strings.CutPrefix(key, "rest."); ok {
			guards = append(guards, name)
		}
	}
	sort.Slice(guards, func(i, j int) bool {
		left, right := win.LegDeltas["rest."+guards[i]], win.LegDeltas["rest."+guards[j]]
		if left != right {
			return left > right
		}
		return guards[i] < guards[j]
	})
	if len(guards) > 0 {
		parts := make([]string, 0, len(guards))
		for _, guard := range guards {
			parts = append(parts, fmt.Sprintf("%s %.1f%%", guard, 100*float64(win.LegDeltas["rest."+guard])/float64(steps)))
		}
		fmt.Fprintf(w, "  rest guards (share of steps): %s\n", strings.Join(parts, ", "))
	}
	printKeyedCensus(w, win, ticks, "sleep.", "dormancy verdicts")
	printKeyedCensus(w, win, ticks, "scan.", "sight scans")
	modes := []string{"idle", "wandering", "chasing", "attacking", "returning", "pending", "other"}
	seen := make(map[string]bool, len(modes))
	parts := make([]string, 0, len(modes)+2)
	for _, mode := range modes {
		seen[mode] = true
		parts = append(parts, fmt.Sprintf("%s %.2f", mode, float64(win.LegDeltas["mode."+mode])/ticks))
	}
	var extra []string
	for key := range win.LegDeltas {
		if name, ok := strings.CutPrefix(key, "mode."); ok && !seen[name] {
			extra = append(extra, name)
		}
	}
	sort.Strings(extra)
	for _, mode := range extra {
		parts = append(parts, fmt.Sprintf("%s %.2f", mode, float64(win.LegDeltas["mode."+mode])/ticks))
	}
	fmt.Fprintf(w, "  steps by mode (per tick): %s\n", strings.Join(parts, ", "))
	fmt.Fprintln(w)
}

/*
================
printKeyedCensus

One leg census of the window per tick, largest first: the keys under
prefix (sleep.* - why each due actor stayed in the behaviour queue,
monster_dormancy_census.go; scan.* - where the nearest player stood
when a sight scan ran, monsteracquisition_census.go). Absent from a
server that predates them.
================
*/
func printKeyedCensus(w io.Writer, win window, ticks float64, prefix, title string) {
	var verdicts []string
	for key := range win.LegDeltas {
		if name, ok := strings.CutPrefix(key, prefix); ok {
			verdicts = append(verdicts, name)
		}
	}
	if len(verdicts) == 0 {
		return
	}
	sort.Slice(verdicts, func(i, j int) bool {
		left, right := win.LegDeltas[prefix+verdicts[i]], win.LegDeltas[prefix+verdicts[j]]
		if left != right {
			return left > right
		}
		return verdicts[i] < verdicts[j]
	})
	parts := make([]string, 0, len(verdicts))
	for _, verdict := range verdicts {
		parts = append(parts, fmt.Sprintf("%s %.2f", verdict, float64(win.LegDeltas[prefix+verdict])/ticks))
	}
	fmt.Fprintf(w, "  %s (per tick): %s\n", title, strings.Join(parts, ", "))
}
