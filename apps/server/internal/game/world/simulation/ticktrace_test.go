/*
===========================================================================

ticktrace_test.go - the zone timeline's contract (#2301)

A slow tick's zones must nest per goroutine and render as
Perfetto JSON a viewer accepts, a fast tick must keep nothing,
and the disarmed path (no tracer, or a StepTimer with no zone
seam) must stay a no-op. Overhead is benchmarked, not asserted:
BenchmarkTickTraceZonesOff and BenchmarkTickTraceZonesArmed are
the numbers the PR quotes against the 0.1 ms budget.

===========================================================================
*/

package simulation

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

/*
================
TestTickTraceSlowTickRendersNestedZones
================
*/
func TestTickTraceSlowTickRendersNestedZones(t *testing.T) {
	tracer := NewTickTracer()
	var scope labelScope
	start := time.Now()
	tracer.beginTick(start)
	endPhase := tracer.zone("phase:hooks", &scope)
	endHook := tracer.zone("hook:action", &scope)
	endHook()
	endPhase()

	_, events := tracer.finish(tickTraceSlowThreshold)
	if events == nil {
		t.Fatal("a slow tick kept no trace")
	}
	trace := renderTickTrace(start, events, tickTraceSlowThreshold)
	if trace.Events != 4 {
		t.Fatalf("trace events = %d, want 4 (two zones, two edges each)", trace.Events)
	}
	var rendered struct {
		TraceEvents []perfettoEvent `json:"traceEvents"`
	}
	if err := json.Unmarshal(trace.JSON, &rendered); err != nil {
		t.Fatalf("rendered trace is not the viewer's JSON: %v", err)
	}
	var phases []string
	var names []string
	for _, event := range rendered.TraceEvents {
		if event.Ph == "M" {
			continue
		}
		phases = append(phases, event.Ph)
		names = append(names, event.Name)
		if event.Tid == 0 {
			t.Fatal("a zone edge has no goroutine track")
		}
		if event.Tid != rendered.TraceEvents[1].Tid {
			t.Fatal("zones from one goroutine split across tracks")
		}
	}
	if strings.Join(phases, ",") != "B,B,E,E" || strings.Join(names, ",") != "phase:hooks,hook:action,hook:action,phase:hooks" {
		t.Fatalf("zone edges = %v %v, want the hook nested in the phase", phases, names)
	}
}

/*
================
TestTickTraceFastTickKeepsNothing
================
*/
func TestTickTraceFastTickKeepsNothing(t *testing.T) {
	tracer := NewTickTracer()
	var scope labelScope
	tracer.beginTick(time.Now())
	end := tracer.zone("phase:hooks", &scope)
	end()
	if _, events := tracer.finish(tickTraceSlowThreshold - time.Millisecond); events != nil {
		t.Fatalf("a fast tick kept %d events, want none", len(events))
	}
}

/*
================
TestTickTraceZonesLandOnTheirScopesLane

Each goroutine's label scope is its lane: a shard worker's zone lands
on the worker's named track, apart from the tick goroutine's.
================
*/
func TestTickTraceZonesLandOnTheirScopesLane(t *testing.T) {
	tracer := NewTickTracer()
	start := time.Now()
	tracer.beginTick(start)
	tick := labelScope{track: tickTrack}
	endPhase := tracer.zone("phase:divisions", &tick)
	done := make(chan struct{})
	go func() {
		defer close(done)
		worker := labelScope{track: shardTrackPrefix + "0"}
		tracer.zone("division:worker", &worker)()
	}()
	<-done
	endPhase()
	_, events := tracer.finish(tickTraceSlowThreshold)
	rendered := renderTickTrace(start, events, tickTraceSlowThreshold)
	var trace struct {
		TraceEvents []perfettoEvent `json:"traceEvents"`
	}
	if err := json.Unmarshal(rendered.JSON, &trace); err != nil {
		t.Fatal(err)
	}
	lanes := make(map[string]uint64)
	for _, event := range trace.TraceEvents {
		if event.Ph == "M" {
			lanes[event.Args.Name] = event.Tid
		}
	}
	if len(lanes) != 2 || lanes[tickTrack] == 0 || lanes[shardTrackPrefix+"0"] == 0 || lanes[tickTrack] == lanes[shardTrackPrefix+"0"] {
		t.Fatalf("tracks %v, want a tick lane and a shard 0 lane", lanes)
	}
}

/*
================
TestTickerTraceFinishSinksOnlySlowTicks
================
*/
func TestTickerTraceFinishSinksOnlySlowTicks(t *testing.T) {
	var sunk []TickTrace
	ticker := &Ticker{
		Trace: NewTickTracer(),
		TraceSink: func(trace TickTrace) {
			sunk = append(sunk, trace)
		},
	}
	ticker.Trace.beginTick(time.Now())
	ticker.zone(ZoneKindPhase, "hooks").End()
	ticker.traceFinish(TickTiming{Total: tickTraceSlowThreshold - time.Millisecond})
	if len(sunk) != 0 {
		t.Fatalf("a fast tick sank %d traces, want none", len(sunk))
	}
	ticker.Trace.beginTick(time.Now())
	ticker.zone(ZoneKindPhase, "hooks").End()
	ticker.traceFinish(TickTiming{Total: tickTraceSlowThreshold})
	if len(sunk) != 1 || sunk[0].Events != 2 {
		t.Fatalf("a slow tick sank %+v, want one trace of the zoned step", sunk)
	}
	// Disarmed: no tracer, no sink call, no panic.
	disarmed := &Ticker{TraceSink: func(trace TickTrace) { t.Fatal("disarmed ticker sank a trace") }}
	disarmed.zone(ZoneKindPhase, "hooks").End()
	disarmed.traceFinish(TickTiming{Total: tickTraceSlowThreshold})
}

/*
================
TestStepTimerZoneSeam
================
*/
func TestStepTimerZoneSeam(t *testing.T) {
	tracer := NewTickTracer()
	var scope labelScope
	tracer.beginTick(time.Now())
	steps := StepTimer{Zone: func(name string) func() { return tracer.zone(name, &scope) }}
	steps.Time("attackStep", func() {})
	_, events := tracer.finish(tickTraceSlowThreshold)
	if len(events) != 2 || events[0].name != "attackStep" || events[1].name != "attackStep" {
		t.Fatalf("step zones = %+v, want the step's begin/end pair", events)
	}
	// No seam installed: the step still runs, nothing records.
	plain := StepTimer{}
	ran := false
	plain.Time("attackStep", func() { ran = true })
	if !ran {
		t.Fatal("a seam-less StepTimer did not run its step")
	}
}

/*
================
BenchmarkTickTraceZonesOff

The disarmed budget's measuring stick: zone calls on a ticker
with no tracer must stay at the shared no-op.
================
*/
func BenchmarkTickTraceZonesOff(b *testing.B) {
	ticker := &Ticker{}
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		ticker.zone(ZoneKindPhase, "hooks").End()
	}
}

/*
================
BenchmarkTickTraceZonesArmed

What turning the capture on costs per zone, before anyone enables
it live.
================
*/
func BenchmarkTickTraceZonesArmed(b *testing.B) {
	tracer := NewTickTracer()
	var scope labelScope
	tracer.beginTick(time.Now())
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		end := tracer.zone("phase:hooks", &scope)
		end()
		if len(tracer.events) > 8*tickTraceEventPrealloc {
			tracer.events = tracer.events[:0]
		}
	}
}
