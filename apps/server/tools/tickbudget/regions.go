/*
===========================================================================

regions.go - the execution trace read by the server's zone regions (#4587)

While an execution trace runs, a server with zone labels
(simulation/zone_labels.go) opens a runtime/trace region for every
tick zone, named by its tick_zones key, and one for each monster-leg
plan worker. A goroutine is on the tick exactly while it is inside one
of those regions: nothing is inferred from its stacks, so a shard
worker that never blocks inside a division and a plan worker the leg
started are counted like the tick goroutine.

From the regions the trace also gives its own tick count and tick
wall: every phase:total region that closes in the trace is one tick,
timed begin to end. The trace no longer needs a metrics window of its
own, and the checks compare one span measured two ways.

Two waits inside the regions are the tick's own fan-out, not blocked
work: the coordinator inside phase:divisions waiting for the shards,
and the leg inside sub:monsterLeg waiting for its plan workers. The
work they wait on is counted on the workers' goroutines, so these
waits book as idle, as the wait between ticks always has (#3103).

A region the trace saw begin and never end (the trace stopped inside
it) is credited to the trace end; a zone opened before the trace
started has no region and its time before its first inner region is
not seen - at most one tick at each edge of the window.

===========================================================================
*/

package main

import (
	"os"
	"strings"

	"golang.org/x/exp/trace"
)

const (
	// regionTickTotal is the region of one whole tick.
	regionTickTotal = "phase:total"
	// regionDivisions is the phase in which the coordinator waits for
	// the shards; regionMonsterLeg the leg that waits for its workers.
	regionDivisions  = "phase:divisions"
	regionMonsterLeg = "sub:monsterLeg"
	// waitGroupWait is the leaf of the leg's join on its workers.
	waitGroupWait = "sync.(*WaitGroup).Wait"
	// regionStackDepth is how many frames a blocking stack prints with.
	regionStackDepth = 4
)

/*
================
openRegion
================
*/
type openRegion struct {
	name string
	at   trace.Time
}

/*
================
regionClock

One goroutine's scheduler state and the regions it has open.
================
*/
type regionClock struct {
	state  trace.GoState
	since  trace.Time
	open   []openRegion
	fanOut bool
}

/*
================
regionClock.innermost
================
*/
func (clock *regionClock) innermost() string {
	if len(clock.open) == 0 {
		return ""
	}
	return clock.open[len(clock.open)-1].name
}

/*
================
regionReduction

The second pass's state: every goroutine's clock, the stack counts,
the goroutines that ever entered a zone, and the stats being filled.
================
*/
type regionReduction struct {
	clocks   map[trace.GoID]*regionClock
	blocking map[string]int
	runnable map[string]int
	entered  map[trace.GoID]bool
	stats    *traceStats
}

/*
================
traceHasRegions

Whether the trace carries any user region: a server that names its
zones to the tracer.
================
*/
func traceHasRegions(path string) (bool, error) {
	f, err := os.Open(path)
	if err != nil {
		return false, err
	}
	defer f.Close()
	reader, err := trace.NewReader(f)
	if err != nil {
		return false, err
	}
	for {
		ev, err := reader.ReadEvent()
		if err != nil {
			return false, nil
		}
		if ev.Kind() == trace.EventRegionBegin {
			return true, nil
		}
	}
}

/*
================
reduceRegionTrace

Integrate every goroutine's states over the time it spends inside a
zone region; count and time the ticks.
================
*/
func reduceRegionTrace(path string, first, last trace.Time) (*traceStats, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	reader, err := trace.NewReader(f)
	if err != nil {
		return nil, err
	}
	r := &regionReduction{
		clocks:   make(map[trace.GoID]*regionClock),
		blocking: make(map[string]int),
		runnable: make(map[string]int),
		entered:  make(map[trace.GoID]bool),
		stats:    &traceStats{Regioned: true, DurationMs: float64(last-first) / 1e6},
	}
	for {
		ev, err := reader.ReadEvent()
		if err != nil {
			break
		}
		switch ev.Kind() {
		case trace.EventRegionBegin:
			r.regionBegin(ev)
		case trace.EventRegionEnd:
			r.regionEnd(ev)
		case trace.EventStateTransition:
			r.transition(ev, first)
		}
	}
	for _, clock := range r.clocks {
		r.credit(clock, last)
	}
	r.stats.topBlocking = topStackCounts(r.blocking, 5)
	r.stats.topRunnable = topStackCounts(r.runnable, 5)
	return r.stats, nil
}

/*
================
regionReduction.clockOf

A goroutine's clock, made on first sight in the state it is in then.
================
*/
func (r *regionReduction) clockOf(id trace.GoID, state trace.GoState, since trace.Time) *regionClock {
	clock := r.clocks[id]
	if clock == nil {
		clock = &regionClock{state: state, since: since}
		r.clocks[id] = clock
	}
	return clock
}

/*
================
regionReduction.credit

Book the clock's current state up to until, when it is inside a zone.
================
*/
func (r *regionReduction) credit(clock *regionClock, until trace.Time) {
	if len(clock.open) == 0 || until <= clock.since {
		clock.since = max(clock.since, until)
		return
	}
	ms := float64(until-clock.since) / 1e6
	clock.since = until
	switch clock.state {
	case trace.GoRunning:
		r.stats.RunningMs += ms
	case trace.GoSyscall:
		r.stats.SyscallMs += ms
	case trace.GoRunnable:
		r.stats.RunnableMs += ms
	case trace.GoWaiting:
		if clock.fanOut {
			r.stats.IdleMs += ms
		} else {
			r.stats.BlockedMs += ms
		}
	}
}

/*
================
regionReduction.regionBegin

A region opens on the running goroutine. The first region a goroutine
opens makes it one of the tick's.
================
*/
func (r *regionReduction) regionBegin(ev trace.Event) {
	clock := r.clockOf(ev.Goroutine(), trace.GoRunning, ev.Time())
	r.credit(clock, ev.Time())
	if !r.entered[ev.Goroutine()] {
		r.entered[ev.Goroutine()] = true
		r.stats.Goroutines++
	}
	clock.open = append(clock.open, openRegion{name: ev.Region().Type, at: ev.Time()})
}

/*
================
regionReduction.regionEnd

A region closes. A phase:total that the trace saw open is one tick.
An end with no begin in the trace (a region opened before it) closes
nothing.
================
*/
func (r *regionReduction) regionEnd(ev trace.Event) {
	clock := r.clockOf(ev.Goroutine(), trace.GoRunning, ev.Time())
	r.credit(clock, ev.Time())
	name := ev.Region().Type
	for i := len(clock.open) - 1; i >= 0; i-- {
		if clock.open[i].name != name {
			continue
		}
		if name == regionTickTotal {
			r.stats.Ticks++
			r.stats.TickWallMs += float64(ev.Time()-clock.open[i].at) / 1e6
		}
		clock.open = clock.open[:i]
		return
	}
}

/*
================
regionReduction.transition

A goroutine changes state: book what it was, then note why it waits.
================
*/
func (r *regionReduction) transition(ev trace.Event, first trace.Time) {
	st := ev.StateTransition()
	if st.Resource.Kind != trace.ResourceGoroutine {
		return
	}
	from, to := st.Goroutine()
	clock := r.clockOf(st.Resource.Goroutine(), from, first)
	r.credit(clock, ev.Time())
	clock.state = to
	clock.since = ev.Time()
	if len(clock.open) == 0 {
		return
	}
	text := stackText(st.Stack, regionStackDepth)
	switch to {
	case trace.GoWaiting:
		clock.fanOut = isFanOutWait(clock.innermost(), traceStackFuncs(st.Stack))
		if !clock.fanOut && text != "" {
			r.blocking[text]++
		}
	case trace.GoRunnable:
		if from != trace.GoNotExist && text != "" {
			r.runnable[text]++
		}
	}
}

/*
================
isFanOutWait

Whether a wait inside the tick is the tick's own join on work it
handed to other goroutines: the coordinator anywhere inside
phase:divisions (only shards run there), or the leg's WaitGroup join
inside sub:monsterLeg.
================
*/
func isFanOutWait(innermost string, funcs []string) bool {
	if innermost == regionDivisions {
		return true
	}
	if innermost != regionMonsterLeg || len(funcs) == 0 {
		return false
	}
	for _, name := range funcs {
		if strings.HasSuffix(name, waitGroupWait) {
			return true
		}
	}
	return false
}
