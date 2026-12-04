/*
===========================================================================

checks.go - the reconciliation: where the three sources must agree

Six reads over the zone ledger, the CPU profile and the execution trace.
A read that fails prints a BLIND SPOT line naming both sides and both
numbers; the tool never picks a winner. A missing source is a SKIP,
never a silent pass.

Two of the reads were wrong until 2026-12-02 and failed on every live
capture, which teaches a reader to skip the BLIND SPOT lines:

  - the trace check compared the tick goroutines' running time, which is
    CPU, with the zones, which are wall time, and over two different
    windows. A tick that waits on a lock (26 ms a tick in that capture)
    failed it by construction. It now compares wall with wall, both over
    the trace's own window.
  - the children check put the before-hook under phase:hooks, because
    the server gave both hook lists one kind. The server now says which
    phase a hook runs in, and a capture from before it did is read
    against both hook phases together (zonetable.go).

One read is new: the time no zone claims. A hook whose steps leave a
tenth of it unclaimed is a hole in the ledger, and so is a phase.

===========================================================================
*/

package main

import (
	"fmt"
	"math"
	"strings"
)

const (
	// phaseTolerance: the phases must sum to phase:total this closely.
	phaseTolerance = 0.02
	// crossTolerance: two sources' reads of one quantity (#2824).
	crossTolerance = 0.15
	// childTolerance is float dust for the children-vs-parent check:
	// children are sub-spans of the parent measured on the same clock,
	// so any real excess is a ledger bug, not noise.
	childTolerance = 0.001
	// hooksChildTolerance is the one wider allowance: each hook is timed
	// by its own span inside its phase, so the hooks' sum legitimately
	// exceeds the phase by the per-hook timer overhead (a few percent
	// across dozens of hooks, #3103).
	hooksChildTolerance = 0.03
	// A container's unclaimed time is a blind spot above unclaimedShare
	// of the container, once it is more than unclaimedFloorMs a tick: a
	// tenth of a 0.2 ms hook is timer noise, a tenth of the action hook
	// is several milliseconds nobody can attribute.
	unclaimedShare   = 0.10
	unclaimedFloorMs = 1.0

	statusPass = "PASS"
	statusFail = "FAIL"
	statusSkip = "SKIP"

	blindSpotPrefix = "BLIND SPOT: "

	checkPhaseSumName  = "phases sum to phase:total (metrics zones)"
	checkTraceWallName = "trace on-tick wall vs metrics zones"
	checkProfileName   = "profile CPU vs trace running"
	checkWaitsName     = "runnable and blocked (trace report)"
	checkChildrenName  = "children within parents (metrics zones)"
	checkUnclaimedName = "time no zone claims (metrics zones)"
)

/*
================
check

One reconciliation verdict, printed and carried into budget.json.
================
*/
type check struct {
	Name   string `json:"name"`
	Status string `json:"status"` // PASS, FAIL or SKIP
	Detail string `json:"detail"`
}

/*
================
passCheck
================
*/
func passCheck(name, format string, args ...any) check {
	return check{Name: name, Status: statusPass, Detail: fmt.Sprintf(format, args...)}
}

/*
================
failCheck
================
*/
func failCheck(name, format string, args ...any) check {
	return check{Name: name, Status: statusFail, Detail: blindSpotPrefix + name + ": " + fmt.Sprintf(format, args...)}
}

/*
================
skipCheck
================
*/
func skipCheck(name, why string) check {
	return check{Name: name, Status: statusSkip, Detail: why}
}

/*
================
within

Relative agreement: |a-b| within tol of the larger read.
================
*/
func within(a, b, tol float64) bool {
	scale := math.Max(math.Abs(a), math.Abs(b))
	if scale == 0 {
		return true
	}
	return math.Abs(a-b)/scale <= tol
}

/*
================
reconcile

The six reads, in the order they print.
================
*/
func reconcile(m *measurements) []check {
	return []check{
		checkPhaseSum(m),
		checkTraceWall(m),
		checkProfile(m),
		checkWaits(m),
		checkChildren(m),
		checkUnclaimed(m),
	}
}

/*
================
checkPhaseSum

(a) the phases sum to phase:total.
================
*/
func checkPhaseSum(m *measurements) check {
	total, ok := m.zones[zonePhaseTotal]
	if !ok {
		return skipCheck(checkPhaseSumName, "no phase:total in tick_zones (server build predates the zone ledger, or no zones in the window)")
	}
	sum := sumKeys(m.zones, newZoneTree(m.zones).phases)
	if within(sum, total, phaseTolerance) {
		return passCheck(checkPhaseSumName, "sum of phases %.3f ms/tick vs phase:total %.3f ms/tick (within %.0f%%)", sum, total, phaseTolerance*100)
	}
	return failCheck(checkPhaseSumName, "metrics zones disagree with themselves: sum of phases %.3f ms/tick vs phase:total %.3f ms/tick (tolerance %.0f%%)", sum, total, phaseTolerance*100)
}

/*
================
onTickWall

The wall time a tick's goroutines spend on the tick, from the zones:
phase:total, with the divisions phase replaced by the divisions' own
sum. Divisions run on shard workers while the coordinator waits (the
trace books that wait as idle), and two divisions that run side by side
are two goroutines' time in the trace but one span of phase:divisions.
Without a phase:total the phases' sum stands in.
================
*/
func onTickWall(zones map[string]float64) (float64, bool) {
	tree := newZoneTree(zones)
	total, ok := zones[zonePhaseTotal]
	if !ok {
		return sumKeys(zones, tree.phases), len(tree.phases) > 0
	}
	divisions, hasDivisions := zones[zonePhaseDivisions]
	if !hasDivisions || len(tree.divisions) == 0 {
		return total, true
	}
	return total - divisions + sumKeys(zones, tree.divisions), true
}

/*
================
measurements.traceZones

The zones over the trace's own window when the capture brackets it, the
whole capture's otherwise (a hand capture of one pair).
================
*/
func (m *measurements) traceZones() map[string]float64 {
	if len(m.traceWin.ZoneMsPerTick) > 0 {
		return m.traceWin.ZoneMsPerTick
	}
	return m.zones
}

/*
================
checkTraceWall

(b) the trace's on-tick wall time agrees with the zones. On the tick is
running, runnable and blocked together: the zones time each span with
the wall clock, so a tick that waits for a lock or for a processor is
inside its zones for that wait.
================
*/
func checkTraceWall(m *measurements) check {
	if m.trace != nil && m.trace.Regioned {
		return checkRegionWall(m)
	}
	zoneWall, ok := onTickWall(m.traceZones())
	if m.trace == nil || m.traceTick <= 0 || !ok {
		return skipCheck(checkTraceWallName, "needs both an execution trace and tick_zones in the window")
	}
	ticks := float64(m.traceTick)
	running, runnable, blocked := m.trace.runningMs()/ticks, m.trace.RunnableMs/ticks, m.trace.BlockedMs/ticks
	traceWall := running + runnable + blocked
	if within(traceWall, zoneWall, crossTolerance) {
		return passCheck(checkTraceWallName, "trace has the tick goroutines on the tick %.3f ms/tick (running %.3f + runnable %.3f + blocked %.3f) vs zones %.3f ms/tick (within %.0f%%)",
			traceWall, running, runnable, blocked, zoneWall, crossTolerance*100)
	}
	return failCheck(checkTraceWallName, "execution trace has the tick goroutines on the tick %.3f ms/tick (running %.3f + runnable %.3f + blocked %.3f) but metrics zones give %.3f ms/tick (tolerance %.0f%%)",
		traceWall, running, runnable, blocked, zoneWall, crossTolerance*100)
}

/*
================
checkRegionWall

(b) on a trace with zone regions: one tick's wall measured two ways -
the trace's phase:total regions, begin to end, over the ticks the
trace closed, against the ledger's phase:total over the window that
brackets the trace. The same span on two clocks; nothing is summed
across goroutines, so the shard and plan workers running inside it
cannot count twice.
================
*/
func checkRegionWall(m *measurements) check {
	zoneWall, ok := m.traceZones()[zonePhaseTotal]
	if m.trace.Ticks <= 0 || !ok {
		return skipCheck(checkTraceWallName, "needs a phase:total region closed in the trace and phase:total in tick_zones")
	}
	traceWall := m.trace.TickWallMs / float64(m.trace.Ticks)
	if within(traceWall, zoneWall, crossTolerance) {
		return passCheck(checkTraceWallName, "trace phase:total regions %.3f ms/tick over %d ticks vs zones phase:total %.3f ms/tick (within %.0f%%)",
			traceWall, m.trace.Ticks, zoneWall, crossTolerance*100)
	}
	return failCheck(checkTraceWallName, "execution trace times phase:total at %.3f ms/tick over %d ticks but metrics zones give %.3f ms/tick (tolerance %.0f%%)",
		traceWall, m.trace.Ticks, zoneWall, crossTolerance*100)
}

/*
================
checkProfile

(c) profile CPU vs trace running: both sides are the tick. With the
server's zone labels and regions, that is every sample that carries a
zone label against every goroutine's running time inside a zone
region, over one window (the capture runs the two together); an older
capture falls back to the goroutines whose stacks pass a tick entry.
The rest of the process (session loops, store lanes, the collector) is
reported beside it and broken down by owner in the profile section,
never compared.
================
*/
func checkProfile(m *measurements) check {
	if m.cpu == nil || m.trace == nil || m.cpuTicks <= 0 || m.traceTick <= 0 {
		return skipCheck(checkProfileName, "needs both a CPU profile and an execution trace")
	}
	cpuPerTick := m.cpu.tickMs() / float64(m.cpuTicks)
	offTick := (m.cpu.totalMs() - m.cpu.tickMs()) / float64(m.cpuTicks)
	tracePerTick := m.trace.runningMs() / float64(m.traceTick)
	if within(cpuPerTick, tracePerTick, crossTolerance) {
		return passCheck(checkProfileName, "CPU profile on the tick goroutines %.3f ms/tick vs trace running %.3f ms/tick (within %.0f%%); the rest of the process used %.3f ms/tick",
			cpuPerTick, tracePerTick, crossTolerance*100, offTick)
	}
	return failCheck(checkProfileName, "CPU profile measured %.3f ms/tick of CPU on the tick goroutines but the execution trace ran them %.3f ms/tick (tolerance %.0f%%) - one of the two is being misread",
		cpuPerTick, tracePerTick, crossTolerance*100)
}

/*
================
checkWaits

(d) runnable and blocked, reported with their top stacks.
================
*/
func checkWaits(m *measurements) check {
	if m.trace == nil || m.traceTick <= 0 {
		return skipCheck(checkWaitsName, "no execution trace in the capture")
	}
	ticks := float64(m.traceTick)
	return passCheck(checkWaitsName, "tick goroutines: runnable %.3f ms/tick, blocked %.3f ms/tick over %d ticks (%d tick goroutines; the wait between ticks, %.3f ms/tick, is not counted as blocked)",
		m.trace.RunnableMs/ticks, m.trace.BlockedMs/ticks, m.traceTick, m.trace.Goroutines, m.trace.IdleMs/ticks)
}

/*
================
childBreach

The sentence for children that sum above their parent, or "".
================
*/
func childBreach(zones map[string]float64, parent string, parentMs float64, children []string, tolerance float64) string {
	sum := sumKeys(zones, children)
	if sum <= parentMs*(1+tolerance) {
		return ""
	}
	return fmt.Sprintf("children of %s sum to %.3f ms/tick, above the parent's %.3f ms/tick (tolerance %.0f%%)", parent, sum, parentMs, tolerance*100)
}

/*
================
childBreaches

Every container whose children exceed it. A hook phase is allowed
hooksChildTolerance; every other container float dust only.
================
*/
func childBreaches(zones map[string]float64) []string {
	tree := newZoneTree(zones)
	var found []string
	add := func(parent string, parentMs float64, children []string, tolerance float64) {
		if breach := childBreach(zones, parent, parentMs, children, tolerance); breach != "" {
			found = append(found, breach)
		}
	}
	if total, ok := zones[zonePhaseTotal]; ok {
		add(zonePhaseTotal, total, tree.phases, childTolerance)
	}
	if divisions, ok := zones[zonePhaseDivisions]; ok {
		add(zonePhaseDivisions, divisions, tree.divisions, childTolerance)
		add("the divisions (sub-steps)", sumKeys(zones, tree.divisions), tree.subs, childTolerance)
	}
	if before, ok := zones[zonePhaseBeforeHooks]; ok {
		add(zonePhaseBeforeHooks, before, tree.beforeHooks, hooksChildTolerance)
	}
	if _, ok := zones[zonePhaseHooks]; ok {
		add(zonePhaseHooks, tree.hooksPhaseMs(), tree.hooks, hooksChildTolerance)
		add("the hooks (steps)", sumKeys(zones, tree.hooks), tree.bareSteps, childTolerance)
	}
	for hook, steps := range tree.stepsByHook {
		add(hook, zones[hook], steps, childTolerance)
	}
	return found
}

/*
================
checkChildren

(e) children never exceed their parent.
================
*/
func checkChildren(m *measurements) check {
	if len(m.zones) == 0 {
		return skipCheck(checkChildrenName, "no tick_zones in the window")
	}
	breaches := childBreaches(m.zones)
	if len(breaches) == 0 {
		return passCheck(checkChildrenName, "every container's children fit inside it (a hook phase's hooks allowed %.0f%% over for per-hook timer overhead)", hooksChildTolerance*100)
	}
	return failCheck(checkChildrenName, "metrics zones disagree with themselves: %s", strings.Join(breaches, "; "))
}

/*
================
unclaimedBreaches

The containers that leave more of themselves unclaimed than the ledger
may: above unclaimedShare of the container and unclaimedFloorMs a tick.
================
*/
func unclaimedBreaches(rows []unclaimed) []string {
	var found []string
	for _, row := range rows {
		if row.Ms <= unclaimedFloorMs || row.Ms <= row.ParentMs*unclaimedShare {
			continue
		}
		found = append(found, fmt.Sprintf("%.3f ms/tick of %s (%.0f%% of its %.3f) is in none of its children", row.Ms, row.Container, 100*row.Ms/row.ParentMs, row.ParentMs))
	}
	return found
}

/*
================
checkUnclaimed

(f) the time no zone claims. A capture whose steps do not name their
hook cannot be read per hook, and says so.
================
*/
func checkUnclaimed(m *measurements) check {
	if len(m.zones) == 0 {
		return skipCheck(checkUnclaimedName, "no tick_zones in the window")
	}
	tree := newZoneTree(m.zones)
	breaches := unclaimedBreaches(tree.unclaimedTime())
	if len(breaches) > 0 {
		return failCheck(checkUnclaimedName, "the ledger has holes: %s", strings.Join(breaches, "; "))
	}
	if len(tree.bareSteps) > 0 && !tree.ownedSteps() {
		return passCheck(checkUnclaimedName, "no container leaves more than %.0f%% (and %.1f ms/tick) of itself unclaimed; the steps of this capture do not name their hook, so each hook's own unclaimed time is not read", unclaimedShare*100, unclaimedFloorMs)
	}
	return passCheck(checkUnclaimedName, "no container leaves more than %.0f%% (and %.1f ms/tick) of itself unclaimed", unclaimedShare*100, unclaimedFloorMs)
}
