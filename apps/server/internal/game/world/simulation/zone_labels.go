/*
===========================================================================

zone_labels.go - every tick zone named to the profilers (#4587)

The zone ledger (zone_ledger.go) says exactly how many milliseconds
each zone takes; the CPU profile says which functions burned them and
the execution trace says how the scheduler ran them. The budget read
(tools/tickbudget) used to join the three by guessing: a zone's frames
were the functions whose name contained the zone's name, and a
goroutine belonged to the tick when one of its recorded stacks passed
through a tick entry. A zone whose code is named otherwise
("hook:caravan-ai" runs caravanAgentsTick) showed no frames; a shard
worker that never blocked inside a division, and the monster leg's
plan workers, were missing from the trace while the profile counted
them - the "profile CPU vs trace running" blind spot of every capture.

Here every zone span names itself to both profilers for as long as it
is open:

  - the pprof label "zone" on its goroutine, restored to the label it
    replaced when it closes, so every CPU sample carries the innermost
    zone it ran in (a goroutine a zone starts inherits it);
  - while an execution trace runs, a runtime/trace region of the same
    name, so the trace knows which goroutine is on the tick and when.

Nothing is inferred from function names. Zones nest per goroutine:
phases and hooks on the tick goroutine, a division and its sub-steps
on the goroutine that runs the division. A labelScope is that
goroutine's current label and its own cache of label sets, so opening
a zone costs one map read and one pointer write
(runtime/pprof.SetGoroutineLabels), no lock and no allocation once
warm; the region costs one atomic load while no trace runs.

===========================================================================
*/

package simulation

import (
	"context"
	"runtime/pprof"
	rtrace "runtime/trace"
	"strconv"
	"sync/atomic"
)

// ZoneLabel is the pprof label key every tick zone sets; its value is
// the zone's tick_zones key ("hook:caravan-ai", "step:action/advancePets").
const ZoneLabel = "zone"

// legPoolRegion names the trace region of one monster-leg plan worker
// (monsterlegpool.go): a goroutine the leg starts, on the tick while it
// runs. Its pprof label is the leg's own, inherited at its start.
const legPoolRegion = "pool:monsterLeg"

// tickTrack names the tick goroutine's lane on the slow-tick
// timeline; a shard worker's lane is shardTrackPrefix and its index.
const (
	tickTrack        = "tick"
	shardTrackPrefix = "shard "
)

// zoneLanes numbers every label scope's timeline lane, once.
var zoneLanes atomic.Uint64

// setGoroutineLabels is the label write; a variable so a test can read
// the sequence of labels a tick sets without a CPU profile.
var setGoroutineLabels = pprof.SetGoroutineLabels

/*
================
zoneMarks

One zone key's two names: the pprof label set and the region name.
================
*/
type zoneMarks struct {
	labels context.Context
	name   string
}

/*
================
labelScope

One goroutine's open-zone label, its cache of zone marks, and its lane
on the slow-tick timeline (ticktrace.go). Owned by that goroutine
alone. The zero value is "no zone": the goroutine carries no zone
label, and its lane is numbered on first use.
================
*/
type labelScope struct {
	cur   context.Context
	marks map[zoneKey]*zoneMarks
	lane  uint64
	track string
}

/*
================
labelScope.timelineLane

The scope's timeline lane and its name, numbered on first use. The
timeline used to find a zone's goroutine by walking and parsing the
goroutine's stack header on every zone it opened - most of the
armed tracer's cost (2.6 ms a tick in the action hook alone, a
quarter of the hook) - when the scope that opens the zone already is
that goroutine.
================
*/
func (scope *labelScope) timelineLane() (uint64, string) {
	if scope.lane == 0 {
		scope.lane = zoneLanes.Add(1)
		if scope.track == "" {
			scope.track = "lane " + strconv.FormatUint(scope.lane, 10)
		}
	}
	return scope.lane, scope.track
}

/*
================
zoneKeyName

A zone key as tick_zones writes it: "<kind>:<name>", a step's name
carrying its hook ("step:<hook>/<step>").
================
*/
func zoneKeyName(key zoneKey) string {
	name := key.name
	if key.owner != "" {
		name = key.owner + zoneOwnerSeparator + key.name
	}
	return key.kind + ":" + name
}

/*
================
labelScope.marksOf

The marks of one zone key, built on this goroutine's first use.
================
*/
func (scope *labelScope) marksOf(key zoneKey) *zoneMarks {
	if marks := scope.marks[key]; marks != nil {
		return marks
	}
	if scope.marks == nil {
		scope.marks = make(map[zoneKey]*zoneMarks)
	}
	name := zoneKeyName(key)
	marks := &zoneMarks{labels: pprof.WithLabels(context.Background(), pprof.Labels(ZoneLabel, name)), name: name}
	scope.marks[key] = marks
	return marks
}

/*
================
labelScope.enter

Sets key's label on the calling goroutine and opens its trace region
when a trace runs. Returns the label it replaced, for leave, and the
region (the shared no-op one while no trace runs).
================
*/
func (scope *labelScope) enter(key zoneKey) (context.Context, *rtrace.Region) {
	marks := scope.marksOf(key)
	prev := scope.cur
	scope.cur = marks.labels
	setGoroutineLabels(scope.cur)
	if !rtrace.IsEnabled() {
		return prev, nil
	}
	return prev, rtrace.StartRegion(context.Background(), marks.name)
}

/*
================
labelScope.leave

Closes the region enter opened and restores the label it replaced; no
zone means no label.
================
*/
func (scope *labelScope) leave(prev context.Context, region *rtrace.Region) {
	if region != nil {
		region.End()
	}
	scope.cur = prev
	if prev == nil {
		prev = context.Background()
	}
	setGoroutineLabels(prev)
}
