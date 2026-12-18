/*
===========================================================================

run.go - one job war run: its phases, the walker, the ferry and the loads

A Run is one occurrence of the event, from the first announcement to the
Behemoth leaving the road. It is the POC controller's decisions
(caravan_event.go: tick, walk, crossFerry, unload, endOfRoad) without the
I/O: the simulation stands behind the Actor interface, and every
outcome a player hears of (a notice, goods on the ground) leaves as an
Event for the controller to publish. No frames, no logging, no goods
codenames here: a load is EventLoad{Heaps, At}, and the controller drops
the goods.

One Behemoth per shard is an invariant: the schedule refuses
overlapping runs (CheckOverlap) and a ferry crossing hands the same run
to a new gid, so the Actor's shard-wide switches (immunity, attackers)
belong to the one live run.

Time is the simulation clock in Unix milliseconds (nowMs); the caller
ticks the run about once a second and owns the goroutine.

Port-only, not native.

===========================================================================
*/
package jobwar

import (
	"fmt"
	"slices"
	"time"
)

const (
	// maxRunFactor bounds a run: past maxRunFactor x the route's
	// EstimateDuration after its start, a run still on the road (a far dock
	// that refuses every spawn, a waypoint blocked for good) is interrupted
	// and settles like a GM stop (builder's call, JOB_WAR.md).
	maxRunFactor = 2
	// minRunBudget keeps a degenerate route (every point on one spot, an
	// estimate of zero) from being interrupted on its first tick.
	minRunBudget = time.Minute
	// retryMs spaces the retries of a blocked leg and of a refused spawn
	// (the POC's caravanEventBlockedRetryMs).
	retryMs = 2000
	// skipAfter is how many blocked legs in a row skip a waypoint (the
	// POC's caravanEventSkipAfter).
	skipAfter = 3
	// loadHPFloor is the HP the debit never goes below
	// (simulation.JobWarHPFloor): standing on it means a load is due.
	loadHPFloor = 1
	// RecoverySeconds is the visible repair stop after a player robbery.
	RecoverySeconds = 10
	loadStunMs      = RecoverySeconds * msPerSecond
	// announceSlackMs is how late the first tick may see an announcement
	// and still give it: the controller ticks once a second, so an entry
	// due a moment before the run's first tick is not dropped.
	announceSlackMs = 5000
	msPerSecond     = 1000
	msPerMinute     = 60 * msPerSecond
	runIDClock      = "20060102-1504"
)

/*
================
Phase

Where a run stands. PhaseFerry is the wait on a departure dock;
PhaseDone is final (ended or interrupted).
================
*/
type Phase uint8

const (
	PhaseAnnounced Phase = iota
	PhaseRoad
	PhaseFerry
	PhaseArrived
	PhaseDone
)

/*
================
Actor

The simulation as the run drives it (the controller's adapter over the
MonsterState job war door). Spawn places a Behemoth walking at speed.
Move answers arrived when it already stands on to (no leg started),
blocked when no leg could start or the planner's leg is too short to
count (the simulation's jobWarMinLegUnits: a blocker, not progress),
neither while a leg runs (newly started or still in flight). SetHP is
clamped to the HP floor by the simulation. SetImmune and Attackers are
the shard's switches, not a gid's: the adapter resets the attackers on a
departure Spawn and keeps them on a ferry Spawn (the same run, the same
thieves; the POC's spawnAt rule).
================
*/
type Actor interface {
	Spawn(at Waypoint, speed float64) (uint32, bool)
	Move(gid uint32, to Waypoint) (arrived, blocked bool)
	HP(gid uint32) (cur, max uint32, ok bool)
	SetHP(gid uint32, hp uint32) bool
	Heal(gid uint32)
	SetImmune(on bool)
	Attackers() int
	Despawn(gid uint32)
	// Stun halts the caravan gid where it stands for ms, drawn as a
	// stun (a load's shedding).
	Stun(gid uint32, ms uint32)
}

/*
================
EventKind
================
*/
type EventKind uint8

const (
	// EventAnnounce: Minutes before the departure, At the departure point.
	EventAnnounce EventKind = iota
	// EventDeparted: the Behemoth spawned on At, the first waypoint.
	EventDeparted
	// EventFerry: the Behemoth boarded the ferry on the dock At.
	EventFerry
	// EventLoad: Heaps heaps are due around the Behemoth GID; At is the
	// last waypoint it stood on (Run.Pose), the live position is GID's.
	EventLoad
	// EventArrived: the Behemoth stands on the last waypoint At.
	EventArrived
	// EventEnded: the Behemoth left the end of its road; the run settles.
	EventEnded
	// EventInterrupted: a GM stop, a lost Behemoth or a run past its
	// budget; the run settles with what was acquired.
	EventInterrupted
)

/*
================
EndReason

Why an EventInterrupted ended its run, for the controller's log.
EndNone is every other event's.
================
*/
type EndReason uint8

const (
	EndNone EndReason = iota
	// EndDeadline: the run outlived its budget (maxRunFactor).
	EndDeadline
	// EndLost: the simulation no longer answers the Behemoth's HP.
	EndLost
	// EndStop: a GM stopped the run.
	EndStop
	// EndShutdown: the server is shutting down.
	EndShutdown
)

/*
================
EndReason.String

The reason's log word.
================
*/
func (e EndReason) String() string {
	switch e {
	case EndNone:
		return "none"
	case EndDeadline:
		return "deadline"
	case EndLost:
		return "lost"
	case EndStop:
		return "stop"
	case EndShutdown:
		return "shutdown"
	}
	return "unknown"
}

/*
================
Event

One outcome of a Tick or an Interrupt, for the controller to publish.
GID is the Behemoth the event is about (0 for an announcement): the one
spawned (EventDeparted), boarding, shedding, arriving, or leaving
(EventEnded, EventInterrupted: already despawned). The controller reads
an EventLoad's GID live position before it applies the Tick's despawns
(publishing their frames): the goods fall where the thieves struck it.
An EventInterrupted also carries its Reason and Next, the index of the
waypoint the Behemoth was walking to (0 before the departure).
================
*/
type Event struct {
	Kind           EventKind
	Minutes, Heaps int
	At             Waypoint
	GID            uint32
	Reason         EndReason
	Next           int
}

/*
================
Run

One run. ID is RunID's; Pose is the last waypoint the Behemoth stood on
(its spawn, a reached waypoint, the far dock), not its live position;
GID is the live Behemoth (0 before the departure and once done); Loads
counts the loads shed. The rest is the walker and load cycle state.
================
*/
type Run struct {
	ID, Route string
	Phase     Phase
	Pose      Waypoint
	Loads     int
	GID       uint32

	route []Waypoint
	rc    RouteConfig
	lc    LoadConfig
	// announce holds the minutes still to announce, largest first.
	announce []int
	ticked   bool
	startMs  int64
	// deadlineMs ends a run still on the road (maxRunFactor).
	deadlineMs int64
	// next is the waypoint walked to; blocked counts its blocked legs in
	// a row; retryAtMs holds the next leg or spawn back.
	next      int
	blocked   int
	retryAtMs int64
	// ferryAtMs is when the boarded Behemoth crosses.
	ferryAtMs int64
	// cooldownEndMs ends the immunity after a load (0: none running).
	cooldownEndMs int64
	// stunEndMs ends the stand a load's stun holds (loadStunMs): the walk
	// waits until then.
	stunEndMs   int64
	arrivedAtMs int64
}

/*
================
RunID

The run's id: the occurrence's local start and the route,
YYYYMMDD-HHMM-<route>.
================
*/
func RunID(occ Occurrence) string {
	return occ.Start.Format(runIDClock) + "-" + occ.Slot.Route
}

/*
================
NewRun

A run of route for occ, announced at each of announce (minutes before the
start). route is ParseRoute's: at least two waypoints. An entry already past at the first Tick (beyond announceSlackMs)
is dropped: the run was created after it (a boot, a GM start).
================
*/
func NewRun(occ Occurrence, route []Waypoint, rc RouteConfig, lc LoadConfig, announce []int) *Run {
	startMs := occ.Start.UnixMilli()
	budget := max(maxRunFactor*EstimateDuration(route, rc.Speed, rc.FerryWaitS), minRunBudget)
	minutes := slices.Clone(announce)
	slices.Sort(minutes)
	minutes = slices.Compact(minutes)
	slices.Reverse(minutes)
	return &Run{
		ID: RunID(occ), Route: occ.Slot.Route, Phase: PhaseAnnounced, Pose: route[0],
		route: route, rc: rc, lc: lc, announce: minutes,
		startMs: startMs, deadlineMs: startMs + budget.Milliseconds(),
	}
}

/*
================
Run.Tick

Advances the run to nowMs. The order is the POC's: the load cycle runs
before the walk, so a Behemoth at the floor sheds its load wherever it
stands, ferry dock included.
================
*/
func (r *Run) Tick(nowMs int64, a Actor) []Event {
	switch r.Phase {
	case PhaseDone:
		return nil
	case PhaseAnnounced:
		events := r.announcements(nowMs)
		if nowMs >= r.deadlineMs {
			return append(events, r.interrupt(a, EndDeadline)...)
		}
		if nowMs >= r.startMs {
			events = append(events, r.depart(nowMs, a)...)
		}
		return events
	case PhaseArrived:
		return r.endOfRoad(nowMs, a)
	}
	if nowMs >= r.deadlineMs {
		return r.interrupt(a, EndDeadline)
	}
	cur, maximum, ok := a.HP(r.GID)
	if !ok {
		// Only the run despawns its Behemoth: one the simulation lost
		// cannot finish the road, so the run settles what it has. The
		// despawn still goes out, so a read that failed only for a moment
		// cannot leave a second Behemoth behind the next run's.
		return r.interrupt(a, EndLost)
	}
	events := r.unload(cur, maximum, nowMs, a)
	if r.stunEndMs != 0 {
		return events
	}
	if r.Phase == PhaseFerry {
		// Do not board until the last dock repair has completed.
		if nowMs >= r.ferryAtMs && len(events) == 0 {
			events = append(events, r.crossFerry(nowMs, a)...)
		}
		return events
	}
	if nowMs < r.retryAtMs {
		return events
	}
	return append(events, r.walk(nowMs, a)...)
}

/*
================
Run.Interrupt

A GM stop or a shutdown (reason EndStop or EndShutdown): the Behemoth,
if any, leaves at once and the run is done. A done run answers nothing.
================
*/
func (r *Run) Interrupt(a Actor, reason EndReason) []Event {
	if r.Phase == PhaseDone {
		return nil
	}
	return r.interrupt(a, reason)
}

/*
================
Run.Waypoints

The road's waypoint count, for the controller's log.
================
*/
func (r *Run) Waypoints() int {
	return len(r.route)
}

/*
================
Run.SetLoad

A GM retune of the load cycle (heaps, cooldown, cap), live: the next
load uses it. A cooldown already running keeps its end.
================
*/
func (r *Run) SetLoad(lc LoadConfig) {
	r.lc = lc
}

//============================================================================

/*
================
Run.announcements

The announcements due at nowMs, largest minutes first. On the first
tick the entries already past are dropped (NewRun).
================
*/
func (r *Run) announcements(nowMs int64) []Event {
	if !r.ticked {
		r.ticked = true
		for len(r.announce) > 0 && r.announceAtMs(r.announce[0]) < nowMs-announceSlackMs {
			r.announce = r.announce[1:]
		}
	}
	var events []Event
	for len(r.announce) > 0 && nowMs >= r.announceAtMs(r.announce[0]) {
		events = append(events, Event{Kind: EventAnnounce, Minutes: r.announce[0], At: r.route[0]})
		r.announce = r.announce[1:]
	}
	return events
}

/*
================
Run.announceAtMs
================
*/
func (r *Run) announceAtMs(minutes int) int64 {
	return r.startMs - int64(minutes)*msPerMinute
}

/*
================
Run.depart

The Behemoth spawns on the first waypoint; a refused spawn is retried
every retryMs. The walk starts toward the first waypoint itself, so a
route that opens on a ferry dock boards at once. The shard's immunity
starts off.
================
*/
func (r *Run) depart(nowMs int64, a Actor) []Event {
	if nowMs < r.retryAtMs {
		return nil
	}
	gid, ok := a.Spawn(r.route[0], r.rc.Speed)
	if !ok {
		r.retryAtMs = nowMs + retryMs
		return nil
	}
	a.SetImmune(false)
	r.GID, r.Phase, r.Pose = gid, PhaseRoad, r.route[0]
	r.next, r.blocked, r.retryAtMs, r.announce = 0, 0, 0, nil
	return []Event{{Kind: EventDeparted, At: r.route[0], GID: gid}}
}

/*
================
Run.Empty

The empty caravan still reaches the destination for escort settlement.
================
*/
func (r *Run) Empty() bool {
	return r.lc.MaxLoadsPerRun > 0 && r.Loads >= r.lc.MaxLoadsPerRun
}

/*
================
Run.CargoLabel

Keep the map and target informed even for arrivals after the last notice.
================
*/
func (r *Run) CargoLabel(nowMs int64) string {
	switch {
	case r.Empty():
		return "Empty - immune"
	case r.Phase == PhaseArrived:
		return "Arrived - safe"
	case r.stunEndMs > nowMs:
		return "Repairing - safe"
	case r.cooldownEndMs > nowMs:
		return fmt.Sprintf("Immune %ds", (r.cooldownEndMs-nowMs+msPerSecond-1)/msPerSecond)
	case r.lc.MaxLoadsPerRun > 0:
		return fmt.Sprintf("Cargo %d/%d", r.lc.MaxLoadsPerRun-r.Loads, r.lc.MaxLoadsPerRun)
	default:
		return "Caravan"
	}
}

/*
================
Run.repair

Use elapsed time, including missed steps. Keep the same actor on the
departure side of a ferry until its visible repair finishes.
================
*/
func (r *Run) repair(cur, maximum uint32, nowMs int64, a Actor) {
	if nowMs >= r.stunEndMs {
		a.Heal(r.GID)
		r.stunEndMs = 0
		return
	}
	elapsed := max(int64(0), loadStunMs-(r.stunEndMs-nowMs))
	next := uint32(uint64(maximum) * uint64(elapsed) / loadStunMs)
	if next > cur {
		a.SetHP(r.GID, next)
	}
}

/*
================
Run.unload

One player break spends a load. Protection starts at the break, covers
the repair, and lasts through arrival once the cargo is gone.
================
*/
func (r *Run) unload(cur, maximum uint32, nowMs int64, a Actor) []Event {
	if r.stunEndMs != 0 {
		r.repair(cur, maximum, nowMs, a)
		cur = maximum
	}
	if r.Empty() {
		return nil
	}
	if r.cooldownEndMs != 0 {
		if nowMs < r.cooldownEndMs {
			return nil
		}
		r.cooldownEndMs = 0
		a.SetImmune(false)
	}
	if cur > loadHPFloor {
		return nil
	}
	r.stunEndMs = nowMs + loadStunMs
	r.cooldownEndMs = max(r.stunEndMs, nowMs+int64(r.lc.CooldownS)*msPerSecond)
	a.SetImmune(true)
	heaps := min(r.lc.Heaps+max(a.Attackers(), 1)-1, max(r.lc.Heaps, r.lc.HeapsMax))
	r.Loads++
	a.Stun(r.GID, loadStunMs)
	return []Event{{Kind: EventLoad, Heaps: heaps, At: r.Pose, GID: r.GID}}
}

/*
================
Run.Continue

Between the run's one-second steps (Tick): on the road, outside a
blocked leg's retry wait, a leg that just ended is followed at once
(walk), so the Behemoth never stands on a waypoint or on a planner's
short stop until the next step. A leg in flight costs one Move answer
and changes nothing. The load cycle, the ferry and the deadline stay
with Tick.
================
*/
func (r *Run) Continue(nowMs int64, a Actor) []Event {
	if r.Phase != PhaseRoad || nowMs < r.retryAtMs || r.stunEndMs != 0 || nowMs >= r.deadlineMs {
		return nil
	}
	return r.walk(nowMs, a)
}

/*
================
Run.walk

One leg toward waypoint next (the POC's walk and reached). Standing on
it, the Behemoth boards a ferry, ends the road, or heads on in the same
tick. A blocked leg is retried every retryMs; skipAfter in a row skip
its waypoint, unless it is a dock or the last: the road cannot go on
without those, so they are retried until the run's budget runs out.
================
*/
func (r *Run) walk(nowMs int64, a Actor) []Event {
	for {
		target := r.route[r.next]
		arrived, blocked := a.Move(r.GID, target)
		switch {
		case blocked:
			r.blocked++
			r.retryAtMs = nowMs + retryMs
			keep := target.Ferry || r.next == len(r.route)-1
			if !keep && r.blocked >= skipAfter {
				r.next++
				r.blocked = 0
			}
			return nil
		case !arrived:
			r.blocked = 0
			return nil
		}
		r.blocked, r.Pose = 0, target
		switch {
		case target.Ferry:
			r.Phase, r.ferryAtMs = PhaseFerry, nowMs+int64(r.rc.FerryWaitS)*msPerSecond
			return []Event{{Kind: EventFerry, At: target, GID: r.GID}}
		case r.next == len(r.route)-1:
			// A between-step arrival must not swallow a final player hit.
			// Tick owns the load and repair before awarding the destination.
			if hp, _, ok := a.HP(r.GID); !ok || hp <= loadHPFloor {
				return nil
			}
			return r.arrive(nowMs, a)
		}
		r.next++
	}
}

/*
================
Run.crossFerry

The crossing (the POC's crossFerry): a new Behemoth spawns on the
arrival dock and takes the HP the old one had, then the old one leaves.
A refused spawn keeps the old one waiting on the dock and retries every
retryMs. The leg into the arrival dock is the crossing, so the walk
resumes at the waypoint after it. The HP is read here, after this tick's
load cycle, so a load shed on the dock crosses healed.
================
*/
func (r *Run) crossFerry(nowMs int64, a Actor) []Event {
	to := r.next + 1
	hp, _, held := a.HP(r.GID)
	if !held || hp == 0 {
		return r.interrupt(a, EndLost)
	}
	gid, ok := a.Spawn(r.route[to], r.rc.Speed)
	if !ok {
		r.ferryAtMs = nowMs + retryMs
		return nil
	}
	// Never publish a replacement with spawn HP after a failed handoff.
	if !a.SetHP(gid, hp) {
		a.Despawn(gid)
		return r.interrupt(a, EndLost)
	}
	a.Despawn(r.GID)
	r.GID, r.Phase, r.Pose = gid, PhaseRoad, r.route[to]
	r.ferryAtMs, r.blocked, r.retryAtMs = 0, 0, 0
	if to == len(r.route)-1 {
		return r.arrive(nowMs, a)
	}
	r.next = to + 1
	return nil
}

/*
================
Run.arrive

The Behemoth stands on its last waypoint: it turns immune and sheds no
more loads (a running cooldown is dropped) until it leaves.
================
*/
func (r *Run) arrive(nowMs int64, a Actor) []Event {
	r.Phase, r.arrivedAtMs, r.cooldownEndMs = PhaseArrived, nowMs, 0
	a.SetImmune(true)
	return []Event{{Kind: EventArrived, At: r.Pose, GID: r.GID}}
}

/*
================
Run.endOfRoad

The Behemoth lingers ArrivalS on the last waypoint, then leaves and the
run ends (the POC's endOfRoad).
================
*/
func (r *Run) endOfRoad(nowMs int64, a Actor) []Event {
	if nowMs-r.arrivedAtMs < int64(r.rc.ArrivalS)*msPerSecond {
		return nil
	}
	return r.finish(a, EventEnded)
}

/*
================
Run.finish

The run is done: the Behemoth, if any, leaves, and the shard's immunity
is released for whatever comes next.
================
*/
func (r *Run) finish(a Actor, kind EventKind) []Event {
	gid := r.GID
	if gid != 0 {
		a.Despawn(gid)
		r.GID = 0
	}
	a.SetImmune(false)
	r.Phase, r.cooldownEndMs = PhaseDone, 0
	return []Event{{Kind: kind, At: r.Pose, GID: gid}}
}

/*
================
Run.interrupt

finish as EventInterrupted, stamped with why and the waypoint walked to.
================
*/
func (r *Run) interrupt(a Actor, reason EndReason) []Event {
	next := r.next
	events := r.finish(a, EventInterrupted)
	events[0].Reason, events[0].Next = reason, next
	return events
}
