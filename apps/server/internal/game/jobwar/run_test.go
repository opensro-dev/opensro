/*
===========================================================================

run_test.go - the run's phases, walker, ferry and load cycle on a fake actor

A fake Actor stands in for the simulation: it records every call, walks a
leg in one Move (the next Move to the same waypoint arrives), and can be
told to refuse spawns or block waypoints. The clock is the test's own.

===========================================================================
*/
package jobwar_test

import (
	"slices"
	"testing"
	"time"

	"opensro.online/server/internal/game/jobwar"
)

const (
	runRoute     = "test-route"
	runSpeed     = 35.0
	runFerryS    = 20
	runArrivalS  = 60
	runCooldownS = 45
	runMaxHP     = 1000
	tickMs       = 1000
	retryMs      = 2000
	minuteMs     = 60 * 1000
)

// runStart is the occurrence every run test departs at.
var runStart = time.Date(2026, time.November, 24, 20, 0, 0, 0, time.UTC)

/*
================
fakeActor

The simulation as the run sees it. pos is where each gid stands; a Move
to a new waypoint starts a leg (neither arrived nor blocked) that the
next Move to it completes. blockAt names waypoints whose legs never
start; answers scripts the next Moves to a waypoint ("block", or "leg":
a leg that runs without reaching it); refuseSpawns refuses that many
spawns.
================
*/
type fakeActor struct {
	nextGid      uint32
	hp           map[uint32]uint32
	pos          map[uint32]string
	hold         bool
	blockAt      map[string]bool
	answers      map[string][]string
	refuseSpawns int
	attackers    int
	immune       bool
	heals        int
	stuns        []uint32
	moves        []string
	log          []string
}

/*
================
newFakeActor
================
*/
func newFakeActor() *fakeActor {
	return &fakeActor{nextGid: 100, hp: map[uint32]uint32{}, pos: map[uint32]string{}, blockAt: map[string]bool{}, answers: map[string][]string{}}
}

/*
================
fakeActor.Spawn
================
*/
func (f *fakeActor) Spawn(at jobwar.Waypoint, speed float64) (uint32, bool) {
	if f.refuseSpawns > 0 {
		f.refuseSpawns--
		f.log = append(f.log, "refused "+at.Name)
		return 0, false
	}
	f.nextGid++
	f.hp[f.nextGid] = runMaxHP
	f.pos[f.nextGid] = at.Name
	f.log = append(f.log, "spawn "+at.Name)
	return f.nextGid, true
}

/*
================
fakeActor.Stun
================
*/
func (f *fakeActor) Stun(gid uint32, ms uint32) {
	f.stuns = append(f.stuns, ms)
	f.log = append(f.log, "stun")
}

/*
================
fakeActor.Move
================
*/
func (f *fakeActor) Move(gid uint32, to jobwar.Waypoint) (arrived, blocked bool) {
	f.moves = append(f.moves, to.Name)
	if script := f.answers[to.Name]; len(script) > 0 {
		f.answers[to.Name] = script[1:]
		return false, script[0] == "block"
	}
	switch {
	case f.pos[gid] == to.Name:
		return true, false
	case f.blockAt[to.Name]:
		return false, true
	case f.hold:
		return false, false
	}
	f.pos[gid] = to.Name
	return false, false
}

/*
================
fakeActor.HP
================
*/
func (f *fakeActor) HP(gid uint32) (cur, max uint32, ok bool) {
	hp, ok := f.hp[gid]
	return hp, runMaxHP, ok
}

/*
================
fakeActor.SetHP
================
*/
func (f *fakeActor) SetHP(gid uint32, hp uint32) bool {
	if _, ok := f.hp[gid]; !ok {
		return false
	}
	f.hp[gid] = max(hp, 1)
	return true
}

/*
================
fakeActor.Heal
================
*/
func (f *fakeActor) Heal(gid uint32) {
	f.heals++
	f.hp[gid] = runMaxHP
}

/*
================
fakeActor.SetImmune
================
*/
func (f *fakeActor) SetImmune(on bool) { f.immune = on }

/*
================
fakeActor.Attackers
================
*/
func (f *fakeActor) Attackers() int { return f.attackers }

/*
================
fakeActor.Despawn
================
*/
func (f *fakeActor) Despawn(gid uint32) {
	delete(f.hp, gid)
	delete(f.pos, gid)
	f.log = append(f.log, "despawn")
}

//============================================================================

/*
================
wp

A waypoint on region 1, x units east of the origin.
================
*/
func wp(name string, x float32, ferry bool) jobwar.Waypoint {
	return jobwar.Waypoint{Name: name, Region: 1, X: x, Ferry: ferry}
}

/*
================
testRouteConfig
================
*/
func testRouteConfig() jobwar.RouteConfig {
	return jobwar.RouteConfig{Speed: runSpeed, FerryWaitS: runFerryS, ArrivalS: runArrivalS}
}

/*
================
testLoadConfig
================
*/
func testLoadConfig() jobwar.LoadConfig {
	return jobwar.LoadConfig{Heaps: 3, HeapsMax: 8, CooldownS: runCooldownS}
}

/*
================
newTestRun

A run of route starting at runStart, with no announcement.
================
*/
func newTestRun(route []jobwar.Waypoint, lc jobwar.LoadConfig) *jobwar.Run {
	occ := jobwar.Occurrence{Slot: jobwar.Slot{Route: runRoute}, Start: runStart}
	return jobwar.NewRun(occ, route, testRouteConfig(), lc, nil)
}

/*
================
stampedEvent

An event and the clock it came at.
================
*/
type stampedEvent struct {
	ms    int64
	event jobwar.Event
}

/*
================
tickRange

Ticks the run every tickMs from fromMs to toMs inclusive, collecting
the events with their time.
================
*/
func tickRange(r *jobwar.Run, a *fakeActor, fromMs, toMs int64) []stampedEvent {
	var out []stampedEvent
	for now := fromMs; now <= toMs; now += tickMs {
		for _, e := range r.Tick(now, a) {
			out = append(out, stampedEvent{ms: now, event: e})
		}
	}
	return out
}

/*
================
tickUntil

Ticks every tickMs from fromMs until an event of kind comes, failing
after limitMs. Returns the clock it came at and the events seen.
================
*/
func tickUntil(t *testing.T, r *jobwar.Run, a *fakeActor, fromMs, limitMs int64, kind jobwar.EventKind) (int64, []jobwar.Event) {
	t.Helper()
	var seen []jobwar.Event
	for now := fromMs; now <= fromMs+limitMs; now += tickMs {
		events := r.Tick(now, a)
		seen = append(seen, events...)
		for _, e := range events {
			if e.Kind == kind {
				return now, seen
			}
		}
	}
	t.Fatalf("no event of kind %d within %d ms; seen %+v", kind, limitMs, seen)
	return 0, nil
}

/*
================
kinds
================
*/
func kinds(events []stampedEvent) []jobwar.EventKind {
	out := make([]jobwar.EventKind, 0, len(events))
	for _, e := range events {
		out = append(out, e.event.Kind)
	}
	return out
}

/*
================
countMoves

How many Moves went to the waypoint name.
================
*/
func countMoves(a *fakeActor, name string) int {
	n := 0
	for _, m := range a.moves {
		if m == name {
			n++
		}
	}
	return n
}

//============================================================================

/*
================
TestRunID
================
*/
func TestRunID(t *testing.T) {
	occ := jobwar.Occurrence{Slot: jobwar.Slot{Route: "donwhang-hotan"}, Start: time.Date(2026, time.November, 24, 20, 5, 0, 0, time.UTC)}
	if got, want := jobwar.RunID(occ), "20261124-2005-donwhang-hotan"; got != want {
		t.Fatalf("RunID = %q, want %q", got, want)
	}
	r := jobwar.NewRun(occ, []jobwar.Waypoint{wp("A", 0, false), wp("B", 100, false)}, testRouteConfig(), testLoadConfig(), nil)
	if r.ID != "20261124-2005-donwhang-hotan" || r.Route != "donwhang-hotan" || r.Phase != jobwar.PhaseAnnounced {
		t.Fatalf("run = %q %q phase %d", r.ID, r.Route, r.Phase)
	}
}

/*
================
TestRunAnnouncesThenDeparts

Each announcement comes at its minute before the start, then the
departure at the start. A run created late skips the announcements
already past.
================
*/
func TestRunAnnouncesThenDeparts(t *testing.T) {
	route := []jobwar.Waypoint{wp("A", 0, false), wp("B", 3500, false)}
	occ := jobwar.Occurrence{Slot: jobwar.Slot{Route: runRoute}, Start: runStart}
	startMs := runStart.UnixMilli()

	r := jobwar.NewRun(occ, route, testRouteConfig(), testLoadConfig(), []int{10, 5, 1})
	a := newFakeActor()
	events := tickRange(r, a, startMs-10*minuteMs, startMs)
	want := []stampedEvent{
		{startMs - 10*minuteMs, jobwar.Event{Kind: jobwar.EventAnnounce, Minutes: 10, At: route[0]}},
		{startMs - 5*minuteMs, jobwar.Event{Kind: jobwar.EventAnnounce, Minutes: 5, At: route[0]}},
		{startMs - 1*minuteMs, jobwar.Event{Kind: jobwar.EventAnnounce, Minutes: 1, At: route[0]}},
		{startMs, jobwar.Event{Kind: jobwar.EventDeparted, At: route[0], GID: r.GID}},
	}
	if !slices.Equal(events, want) {
		t.Fatalf("events = %+v, want %+v", events, want)
	}
	if r.Phase != jobwar.PhaseRoad || r.GID == 0 || r.Pose != route[0] || !slices.Equal(a.log, []string{"spawn A"}) {
		t.Fatalf("after departure: phase %d gid %d pose %+v actor %v", r.Phase, r.GID, r.Pose, a.log)
	}

	late := jobwar.NewRun(occ, route, testRouteConfig(), testLoadConfig(), []int{10, 5, 1})
	events = tickRange(late, newFakeActor(), startMs-3*minuteMs, startMs)
	if got, want := kinds(events), []jobwar.EventKind{jobwar.EventAnnounce, jobwar.EventDeparted}; !slices.Equal(got, want) || events[0].event.Minutes != 1 {
		t.Fatalf("late run events = %+v, want the 1 minute notice then the departure", events)
	}

	refused := jobwar.NewRun(occ, route, testRouteConfig(), testLoadConfig(), nil)
	b := newFakeActor()
	b.refuseSpawns = 1
	events = tickRange(refused, b, startMs, startMs+retryMs)
	if len(events) != 1 || events[0].ms != startMs+retryMs || events[0].event.Kind != jobwar.EventDeparted {
		t.Fatalf("refused spawn events = %+v, want the departure %d ms later", events, retryMs)
	}
}

/*
================
TestRunLoadAtFloor

At the HP floor the run sheds heaps + attackers - 1 heaps (capped),
heals the Behemoth and makes it immune for the cooldown; no load comes
during the cooldown, and the immunity ends with it.
================
*/
func TestRunLoadAtFloor(t *testing.T) {
	route := []jobwar.Waypoint{wp("A", 0, false), wp("B", 3500, false)}
	r := newTestRun(route, testLoadConfig())
	a := newFakeActor()
	a.hold = true
	startMs := runStart.UnixMilli()
	tickRange(r, a, startMs, startMs)

	a.hp[r.GID], a.attackers = 1, 5
	events := r.Tick(startMs+tickMs, a)
	if want := []jobwar.Event{{Kind: jobwar.EventLoad, Heaps: 7, At: route[0], GID: r.GID}}; !slices.Equal(events, want) {
		t.Fatalf("events = %+v, want %+v", events, want)
	}
	if r.Loads != 1 || a.heals != 0 || !a.immune || a.hp[r.GID] != 1 {
		t.Fatalf("after the load: loads %d heals %d immune %v hp %d", r.Loads, a.heals, a.immune, a.hp[r.GID])
	}

	a.hp[r.GID] = 1
	cooldownEnd := startMs + tickMs + runCooldownS*1000
	if events := tickRange(r, a, startMs+2*tickMs, cooldownEnd-tickMs); len(events) != 0 || !a.immune {
		t.Fatalf("during the cooldown: events %+v immune %v, want none and immune", events, a.immune)
	}
	a.hp[r.GID] = runMaxHP
	if events := r.Tick(cooldownEnd, a); len(events) != 0 || a.immune || r.Loads != 1 {
		t.Fatalf("cooldown end: events %+v immune %v loads %d", events, a.immune, r.Loads)
	}

	a.hp[r.GID], a.attackers = 1, 20
	if events := r.Tick(cooldownEnd+tickMs, a); len(events) != 1 || events[0].Heaps != 8 {
		t.Fatalf("20 attackers: events %+v, want one load of heapsMax 8", events)
	}
}

/*
================
TestRunLoadCapsPerRun

After two breaks an empty caravan remains protected until arrival.
================
*/
func TestRunLoadCapsPerRun(t *testing.T) {
	lc := testLoadConfig()
	lc.MaxLoadsPerRun = 2
	r := newTestRun([]jobwar.Waypoint{wp("A", 0, false), wp("B", 3500, false)}, lc)
	a := newFakeActor()
	a.hold, a.attackers = true, 1
	now := runStart.UnixMilli()
	tickRange(r, a, now, now)
	var loads []jobwar.Event
	for i := 0; i < 3; i++ {
		now += runCooldownS*1000 + tickMs
		a.hp[r.GID] = 1
		loads = append(loads, r.Tick(now, a)...)
		r.Tick(now+jobwar.RecoverySeconds*1000, a)
		if !a.immune {
			t.Fatal("lost protection during repair")
		}
	}
	if len(loads) != 2 || r.Loads != 2 || a.heals != 2 || !r.Empty() {
		t.Fatalf("loads %+v, heals %d", loads, a.heals)
	}
}

/*
================
TestRunFerryRespawnsKeepingHP

On a ferry dock the run waits FerryWaitS, then spawns the Behemoth on
the arrival dock with the HP it boarded with, before despawning the old
one; a refused spawn leaves the old one on the dock and retries.
================
*/
func TestRunFerryRespawnsKeepingHP(t *testing.T) {
	route := []jobwar.Waypoint{wp("A", 0, false), wp("Dock", 100, true), wp("Far", 900, false), wp("End", 1000, false)}
	r := newTestRun(route, testLoadConfig())
	a := newFakeActor()
	startMs := runStart.UnixMilli()
	boardMs, _ := tickUntil(t, r, a, startMs, minuteMs, jobwar.EventFerry)
	if r.Phase != jobwar.PhaseFerry || r.Pose != route[1] {
		t.Fatalf("boarding: phase %d pose %+v", r.Phase, r.Pose)
	}
	old := r.GID
	a.hp[old] = 500
	a.log = nil

	tickRange(r, a, boardMs+tickMs, boardMs+runFerryS*1000-tickMs)
	if len(a.log) != 0 || r.Phase != jobwar.PhaseFerry {
		t.Fatalf("before the crossing: actor %v phase %d", a.log, r.Phase)
	}
	a.refuseSpawns = 1
	r.Tick(boardMs+runFerryS*1000, a)
	if r.GID != old || r.Phase != jobwar.PhaseFerry || !slices.Equal(a.log, []string{"refused Far"}) {
		t.Fatalf("refused crossing: gid %d (old %d) phase %d actor %v", r.GID, old, r.Phase, a.log)
	}
	r.Tick(boardMs+runFerryS*1000+tickMs, a)
	if r.GID != old {
		t.Fatalf("crossing retried before %d ms", retryMs)
	}
	r.Tick(boardMs+runFerryS*1000+retryMs, a)
	if r.GID == old || r.Phase != jobwar.PhaseRoad || r.Pose != route[2] {
		t.Fatalf("crossed: gid %d (old %d) phase %d pose %+v", r.GID, old, r.Phase, r.Pose)
	}
	if !slices.Equal(a.log, []string{"refused Far", "spawn Far", "despawn"}) || a.hp[r.GID] != 500 {
		t.Fatalf("crossed: actor %v hp %d, want the new one spawned first with hp 500", a.log, a.hp[r.GID])
	}
	if _, events := tickUntil(t, r, a, boardMs+runFerryS*1000+retryMs+tickMs, minuteMs, jobwar.EventArrived); slices.Contains(a.moves, "Far") {
		t.Fatalf("walked to the arrival dock after the crossing: moves %v events %+v", a.moves, events)
	}

	// A load shed on the crossing tick is the departure Behemoth's: the
	// crossing waits through recovery, so the controller still finds it on the
	// dock, and the new one crosses healed, not at the floor.
	floor := newTestRun(route, testLoadConfig())
	b := newFakeActor()
	boardMs, _ = tickUntil(t, floor, b, startMs, minuteMs, jobwar.EventFerry)
	shedder := floor.GID
	b.hp[shedder] = 1
	events := floor.Tick(boardMs+runFerryS*1000, b)
	if want := []jobwar.Event{{Kind: jobwar.EventLoad, Heaps: 3, At: route[1], GID: shedder}}; !slices.Equal(events, want) {
		t.Fatalf("load on the crossing tick: events %+v, want %+v", events, want)
	}
	if _, live := b.hp[shedder]; !live || floor.GID != shedder || floor.Phase != jobwar.PhaseFerry {
		t.Fatalf("crossed on the load's tick: shedder live %v gid %d phase %d", live, floor.GID, floor.Phase)
	}
	floor.Tick(boardMs+runFerryS*1000+tickMs, b)
	if floor.GID != shedder {
		t.Fatal("crossed during recovery")
	}
	floor.Tick(boardMs+(runFerryS+jobwar.RecoverySeconds)*1000, b)
	if _, live := b.hp[shedder]; live || floor.GID == shedder || floor.Phase != jobwar.PhaseRoad || b.hp[floor.GID] != runMaxHP {
		t.Fatalf("next tick: shedder live %v gid %d phase %d hp %d, want crossed healed", live, floor.GID, floor.Phase, b.hp[floor.GID])
	}
}

/*
================
TestRunSkipsAfterThreeBlocks

A waypoint whose leg is blocked three times in a row, retried every
2 s, is skipped. A ferry dock and the last waypoint are never skipped.
================
*/
func TestRunSkipsAfterThreeBlocks(t *testing.T) {
	// Far enough apart that two minutes stay inside the run's budget.
	route := []jobwar.Waypoint{wp("A", 0, false), wp("B", 1000, false), wp("Dock", 2000, true), wp("Far", 9000, false), wp("End", 10000, false)}
	r := newTestRun(route, testLoadConfig())
	a := newFakeActor()
	a.blockAt["B"], a.blockAt["Dock"] = true, true
	startMs := runStart.UnixMilli()
	tickRange(r, a, startMs, startMs+2*minuteMs)
	if countMoves(a, "B") != 3 {
		t.Fatalf("moves to B = %d, want 3 then skipped (moves %v)", countMoves(a, "B"), a.moves)
	}
	// 2 minutes at one try every 2 s, the three B tries aside.
	beyond := countMoves(a, "Far") + countMoves(a, "End")
	if countMoves(a, "Dock") < 50 || beyond != 0 || r.Phase != jobwar.PhaseRoad {
		t.Fatalf("dock tries %d, beyond %d, phase %d: want the dock retried, never skipped",
			countMoves(a, "Dock"), beyond, r.Phase)
	}

	// A leg that runs between blocks starts the count over: two, a leg,
	// two more never reach three, and the walk goes on through C.
	reset := newTestRun([]jobwar.Waypoint{wp("A", 0, false), wp("C", 1000, false), wp("End", 3500, false)}, testLoadConfig())
	d := newFakeActor()
	d.answers["C"] = []string{"block", "block", "leg", "block", "block"}
	tickRange(reset, d, startMs, startMs+minuteMs)
	// The five scripted answers, the leg that reaches C, then arrived.
	if countMoves(d, "C") != 7 {
		t.Fatalf("moves to C = %d, want 7 (moves %v): the count did not reset after a leg", countMoves(d, "C"), d.moves)
	}

	last := newTestRun([]jobwar.Waypoint{wp("A", 0, false), wp("End", 3500, false)}, testLoadConfig())
	b := newFakeActor()
	b.blockAt["End"] = true
	tickRange(last, b, startMs, startMs+minuteMs)
	if last.Phase != jobwar.PhaseRoad || len(b.moves) < 10 {
		t.Fatalf("last waypoint: phase %d moves %v, want retried, never skipped", last.Phase, b.moves)
	}
}

/*
================
TestRunArrivalImmuneThenDespawn

On the last waypoint the Behemoth turns immune and sheds nothing; it
despawns ArrivalS later and the run ends.
================
*/
func TestRunArrivalImmuneThenDespawn(t *testing.T) {
	route := []jobwar.Waypoint{wp("A", 0, false), wp("End", 100, false)}
	r := newTestRun(route, testLoadConfig())
	a := newFakeActor()
	a.attackers = 3
	startMs := runStart.UnixMilli()
	arrivedMs, events := tickUntil(t, r, a, startMs, minuteMs, jobwar.EventArrived)
	if last := events[len(events)-1]; last != (jobwar.Event{Kind: jobwar.EventArrived, At: route[1], GID: r.GID}) {
		t.Fatalf("arrival event = %+v", last)
	}
	if r.Phase != jobwar.PhaseArrived || !a.immune || r.Pose != route[1] {
		t.Fatalf("arrived: phase %d immune %v pose %+v", r.Phase, a.immune, r.Pose)
	}
	gid := r.GID
	a.hp[gid] = 1
	if events := tickRange(r, a, arrivedMs+tickMs, arrivedMs+runArrivalS*1000-tickMs); len(events) != 0 || slices.Contains(a.log, "despawn") {
		t.Fatalf("lingering: events %+v actor %v, want none", events, a.log)
	}
	events = r.Tick(arrivedMs+runArrivalS*1000, a)
	if want := []jobwar.Event{{Kind: jobwar.EventEnded, At: route[1], GID: gid}}; !slices.Equal(events, want) {
		t.Fatalf("end events = %+v, want %+v", events, want)
	}
	if _, live := a.hp[gid]; live || r.Phase != jobwar.PhaseDone || r.GID != 0 || r.Loads != 0 || a.immune {
		t.Fatalf("ended: live %v phase %d gid %d loads %d immune %v", live, r.Phase, r.GID, r.Loads, a.immune)
	}
	if events := r.Tick(arrivedMs+2*runArrivalS*1000, a); events != nil {
		t.Fatalf("tick after the end = %+v, want nil", events)
	}
}

/*
================
TestRunInterruptsPastMaxDuration

A run stuck on a ferry (the far side refuses every spawn) is
interrupted maxRunFactor x the route's estimate after its start.
================
*/
func TestRunInterruptsPastMaxDuration(t *testing.T) {
	route := []jobwar.Waypoint{wp("A", 0, false), wp("Dock", 3500, true), wp("End", 4000, false)}
	r := newTestRun(route, testLoadConfig())
	a := newFakeActor()
	startMs := runStart.UnixMilli()
	tickUntil(t, r, a, startMs, minuteMs, jobwar.EventFerry)
	gid := r.GID
	a.refuseSpawns = 1 << 30
	deadline := startMs + 2*jobwar.EstimateDuration(route, runSpeed, runFerryS).Milliseconds()

	events := tickRange(r, a, startMs+minuteMs, deadline-tickMs)
	if len(events) != 0 || r.Phase != jobwar.PhaseFerry {
		t.Fatalf("before the deadline: events %+v phase %d", events, r.Phase)
	}
	events = tickRange(r, a, deadline, deadline+minuteMs)
	want := []stampedEvent{{deadline, jobwar.Event{Kind: jobwar.EventInterrupted, At: route[1], GID: gid, Reason: jobwar.EndDeadline, Next: 1}}}
	if !slices.Equal(events, want) {
		t.Fatalf("events = %+v, want %+v", events, want)
	}
	if _, live := a.hp[gid]; live || r.Phase != jobwar.PhaseDone {
		t.Fatalf("interrupted: Behemoth live %v phase %d", live, r.Phase)
	}
}

/*
================
TestRunInterruptDespawns

A GM stop despawns the Behemoth and ends the run once; before the
departure there is nothing to despawn. A Behemoth the simulation lost
interrupts the run too. Each end carries its reason and the waypoint
the Behemoth was walking to, for the controller's log.
================
*/
func TestRunInterruptDespawns(t *testing.T) {
	route := []jobwar.Waypoint{wp("A", 0, false), wp("End", 3500, false)}
	startMs := runStart.UnixMilli()

	r := newTestRun(route, testLoadConfig())
	a := newFakeActor()
	a.hold = true
	tickRange(r, a, startMs, startMs+tickMs)
	gid := r.GID
	want := []jobwar.Event{{Kind: jobwar.EventInterrupted, At: route[0], GID: gid, Reason: jobwar.EndStop, Next: 1}}
	if got := r.Interrupt(a, jobwar.EndStop); !slices.Equal(got, want) {
		t.Fatalf("Interrupt = %+v, want %+v", got, want)
	}
	if _, live := a.hp[gid]; live || r.Phase != jobwar.PhaseDone || r.GID != 0 || a.immune {
		t.Fatalf("after Interrupt: live %v phase %d gid %d immune %v", live, r.Phase, r.GID, a.immune)
	}
	if r.Interrupt(a, jobwar.EndStop) != nil || r.Tick(startMs+2*tickMs, a) != nil {
		t.Fatal("a finished run still answers events")
	}

	early := newTestRun(route, testLoadConfig())
	b := newFakeActor()
	if events := early.Interrupt(b, jobwar.EndShutdown); len(events) != 1 || events[0].Kind != jobwar.EventInterrupted ||
		events[0].Reason != jobwar.EndShutdown || len(b.log) != 0 {
		t.Fatalf("interrupt before departure: events %+v actor %v", events, b.log)
	}

	lost := newTestRun(route, testLoadConfig())
	c := newFakeActor()
	c.hold = true
	tickRange(lost, c, startMs, startMs)
	delete(c.hp, lost.GID)
	if events := lost.Tick(startMs+tickMs, c); len(events) != 1 || events[0].Kind != jobwar.EventInterrupted ||
		events[0].Reason != jobwar.EndLost || events[0].Next != 0 || lost.Phase != jobwar.PhaseDone {
		t.Fatalf("lost Behemoth: events %+v phase %d", events, lost.Phase)
	}
	if !slices.Contains(c.log, "despawn") || lost.GID != 0 {
		t.Fatalf("lost Behemoth: actor %v gid %d, want the despawn still sent", c.log, lost.GID)
	}
}

/*
================
TestRunSetLoadRetunesTheNextLoad

A GM retune of the heaps applies to the next load of the live run.
================
*/
func TestRunSetLoadRetunesTheNextLoad(t *testing.T) {
	route := []jobwar.Waypoint{wp("A", 0, false), wp("B", 3500, false)}
	r := newTestRun(route, testLoadConfig())
	a := newFakeActor()
	a.hold = true
	startMs := runStart.UnixMilli()
	tickRange(r, a, startMs, startMs)
	lc := testLoadConfig()
	lc.Heaps, lc.HeapsMax = 5, 5
	r.SetLoad(lc)
	a.hp[r.GID] = 1
	if events := r.Tick(startMs+tickMs, a); len(events) != 1 || events[0].Heaps != 5 {
		t.Fatalf("events = %+v, want one load of the retuned 5 heaps", events)
	}
}

/*
================
TestRunContinueFollowsALegAtOnce

Between the one-second steps Continue walks on the moment a leg ends:
standing on A it starts the leg to B, and the next call finds B
reached and starts the leg to C in the same call, without waiting for a Tick. Before the departure,
and during a blocked leg's retry wait, it moves nothing.
================
*/
func TestRunContinueFollowsALegAtOnce(t *testing.T) {
	route := []jobwar.Waypoint{wp("A", 0, false), wp("B", 100, false), wp("C", 200, false)}
	r := newTestRun(route, testLoadConfig())
	a := newFakeActor()
	startMs := runStart.UnixMilli()
	if events := r.Continue(startMs-1000, a); events != nil || len(a.moves) != 0 {
		t.Fatalf("before the departure: events %+v, moves %v", events, a.moves)
	}
	r.Tick(startMs, a)
	a.moves = nil
	r.Continue(startMs+100, a)
	r.Continue(startMs+200, a)
	if want := []string{"A", "B", "B", "C"}; !slices.Equal(a.moves, want) {
		t.Fatalf("moves between steps = %v, want %v", a.moves, want)
	}

	blocked := newTestRun(route, testLoadConfig())
	b := newFakeActor()
	b.blockAt["B"] = true
	blocked.Tick(startMs, b)
	blocked.Continue(startMs+100, b)
	b.moves = nil
	blocked.Continue(startMs+200, b)
	if len(b.moves) != 0 {
		t.Fatalf("a blocked leg retried before its wait: %v", b.moves)
	}
}

/*
================
TestRunLoadStunsTheCaravan

Shedding a load stuns the caravan for ten seconds: the actor is told,
and neither the step nor Continue moves it until the stun ends; then it
walks on.
================
*/
func TestRunLoadStunsTheCaravan(t *testing.T) {
	route := []jobwar.Waypoint{wp("A", 0, false), wp("B", 3500, false)}
	r := newTestRun(route, testLoadConfig())
	a := newFakeActor()
	startMs := runStart.UnixMilli()
	r.Tick(startMs, a)
	a.hp[r.GID] = 1
	loadMs := startMs + tickMs
	if events := r.Tick(loadMs, a); len(events) != 1 || events[0].Kind != jobwar.EventLoad {
		t.Fatalf("events = %+v, want one load", events)
	}
	if !slices.Equal(a.stuns, []uint32{10000}) {
		t.Fatalf("stuns = %v, want one of 10000 ms", a.stuns)
	}
	a.moves = nil
	r.Continue(loadMs+500, a)
	r.Tick(loadMs+1000, a)
	r.Tick(loadMs+5000, a)
	if a.hp[r.GID] != runMaxHP/2 || !a.immune {
		t.Fatalf("halfway through recovery: %d", a.hp[r.GID])
	}
	r.Continue(loadMs+9999, a)
	if len(a.moves) != 0 {
		t.Fatalf("the stunned caravan moved: %v", a.moves)
	}
	r.Tick(loadMs+10000, a)
	if a.hp[r.GID] != runMaxHP || !a.immune {
		t.Fatal("repair did not finish protected")
	}
	if len(a.moves) == 0 {
		t.Fatal("the caravan did not walk on after its stun")
	}
}

/*
================
TestRunLastHitBeforeArrival
================
*/
func TestRunLastHitBeforeArrival(t *testing.T) {
	r := newTestRun([]jobwar.Waypoint{wp("A", 0, false), wp("End", 3500, false)}, testLoadConfig())
	a := newFakeActor()
	now := runStart.UnixMilli()
	r.Tick(now, a)
	r.Continue(now+50, a)
	a.hp[r.GID] = 1
	a.pos[r.GID] = "End"
	if got := r.Continue(now+100, a); len(got) != 0 || r.Phase != jobwar.PhaseRoad {
		t.Fatal("skipped last hit")
	}
	got := r.Tick(now+tickMs, a)
	if len(got) != 1 || got[0].Kind != jobwar.EventLoad {
		t.Fatal("no final load")
	}
	got = r.Tick(now+tickMs+jobwar.RecoverySeconds*1000, a)
	if len(got) != 1 || got[0].Kind != jobwar.EventArrived || r.Loads != 1 {
		t.Fatal("missing arrival after repair")
	}
}

type failedHandoff struct{ *fakeActor }

func (f failedHandoff) SetHP(uint32, uint32) bool { return false }

func TestRunFerryRejectsFailedHealthTransfer(t *testing.T) {
	route := []jobwar.Waypoint{wp("A", 0, false), wp("Dock", 100, true), wp("Far", 900, false), wp("End", 1000, false)}
	r := newTestRun(route, testLoadConfig())
	a := newFakeActor()
	board, _ := tickUntil(t, r, a, runStart.UnixMilli(), minuteMs, jobwar.EventFerry)
	a.hp[r.GID] = 500
	events := r.Tick(board+runFerryS*1000, failedHandoff{a})
	if len(events) != 1 || events[0].Reason != jobwar.EndLost || len(a.hp) != 0 {
		t.Fatalf("bad crossing: %+v hp=%v", events, a.hp)
	}
}

func TestRunCargoLabelSurvivesFerryAndArrival(t *testing.T) {
	lc := testLoadConfig()
	lc.MaxLoadsPerRun = 1
	route := []jobwar.Waypoint{wp("A", 0, false), wp("Dock", 100, true), wp("Far", 900, false), wp("End", 1000, false)}
	r := newTestRun(route, lc)
	a := newFakeActor()
	now := runStart.UnixMilli()
	if r.CargoLabel(now) != "Cargo 1/1" {
		t.Fatal("missing initial cargo")
	}
	board, _ := tickUntil(t, r, a, now, minuteMs, jobwar.EventFerry)
	old := r.GID
	a.hp[old] = 1
	r.Tick(board+tickMs, a)
	if r.CargoLabel(board+tickMs) != "Empty - immune" {
		t.Fatal("missing empty status at dock")
	}
	end, _ := tickUntil(t, r, a, board+2*tickMs, minuteMs, jobwar.EventArrived)
	if old == r.GID || !a.immune || r.CargoLabel(end) != "Empty - immune" {
		t.Fatal("lost empty status after crossing")
	}
}
