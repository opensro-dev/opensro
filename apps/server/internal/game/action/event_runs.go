/*
===========================================================================

event_runs.go - one journal row per start and end of an event run

Port-only, custom (wave 1 "Earn, Don't Buy", slice 10): how often
Styria Clash, Capture the Flag, the Battle Arena and the Forgotten
World run, and how many play, was recorded nowhere. Each run now
writes a start row and an end row through RecordEventRun, which the
GameWorld points at its operator history (history.sqlite). The native
server keeps no such count; the rows change nothing a player sees.

A Forgotten World run is a temple layer's life: its start row is the
first entry into the layer, and its end row, when the layer closes,
counts everyone who entered it. The match events count the seated
players at the start and those still standing at the end.

===========================================================================
*/
package action

import (
	"strconv"
	"sync"

	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
)

// The events and phases a run row names.
const (
	EventRunStyria         = "styria"
	EventRunCaptureTheFlag = "capture-the-flag"
	EventRunBattleArena    = "battle-arena"
	EventRunForgottenWorld = "forgotten-world"
	EventRunStart          = "start"
	EventRunEnd            = "end"
)

// The results an end row names.
const (
	eventRunResultHunters = "hunters"
	eventRunResultThieves = "thieves"
	eventRunResultSideA   = "side-a"
	eventRunResultSideB   = "side-b"
	eventRunResultDraw    = "draw"
	eventRunResultClosed  = "closed"
)

/*
================
EventRun

One start or end of an event run. Ref pairs a run's two rows (the
layer the run holds); Result is set on end rows only; Detail names the
Battle Arena's mode, rule and size.
================
*/
type EventRun struct {
	Event    string
	Phase    string
	Division string
	Ref      string
	Players  int
	Result   string
	Detail   string
}

/*
================
recordEventRun
================
*/
func (rt *Runtime) recordEventRun(run EventRun) {
	if rt.RecordEventRun != nil {
		rt.RecordEventRun(run)
	}
}

/*
================
eventRunRef

The layer's id and generation: a packed id is reused, the pair is not.
================
*/
func eventRunRef(lease instance.Lease) string {
	return strconv.FormatUint(uint64(lease.ID), 10) + "." + strconv.FormatUint(lease.Generation, 10)
}

/*
================
styriaRunResult
================
*/
func styriaRunResult(outcome int) string {
	switch outcome {
	case styriaOutcomeHunters:
		return eventRunResultHunters
	case styriaOutcomeThieves:
		return eventRunResultThieves
	}
	return eventRunResultDraw
}

/*
================
sideRunResult

A two-sided verdict: the Battle Arena's outcome, or Capture the Flag's
winning team (-1 for a draw).
================
*/
func sideRunResult(winner int) string {
	switch winner {
	case battlearena.OutcomeSideA:
		return eventRunResultSideA
	case battlearena.OutcomeSideB:
		return eventRunResultSideB
	}
	return eventRunResultDraw
}

/*
================
battleArenaRunDetail
================
*/
func battleArenaRunDetail(plan battlearena.Plan) string {
	return "mode " + strconv.Itoa(plan.Mode) + ", rule " + strconv.Itoa(plan.Rule) + ", size " + strconv.Itoa(plan.Size)
}

/*
================
battleArenaRunEnd

The match's close notice: its end row, with the fighters still seated
and the clock's verdict.
================
*/
func (rt *Runtime) battleArenaRunEnd(match *battleArenaMatch) {
	match.mu.Lock()
	standing := 0
	for _, p := range match.participants {
		if p.entered {
			standing++
		}
	}
	outcome := match.outcome
	match.mu.Unlock()
	rt.recordEventRun(EventRun{Event: EventRunBattleArena, Phase: EventRunEnd, Division: match.division,
		Ref: eventRunRef(match.lease), Players: standing, Result: sideRunResult(outcome), Detail: battleArenaRunDetail(match.plan)})
}

/*
================
enteredCount

The Capture the Flag players still in the match. The caller holds the
match as flagWarEndMatch does.
================
*/
func (match *flagWarMatch) enteredCount() int {
	count := 0
	for _, id := range match.order {
		if p := match.participants[id]; p != nil && p.bot == nil && p.entered {
			count++
		}
	}
	return count
}

//============================================================================

/*
================
templeRunBook

The Forgotten World layers with a run under way and who entered each.
================
*/
type templeRunBook struct {
	mu   sync.Mutex
	runs map[templeRunKey]map[int64]bool
}

/*
================
templeRunKey
================
*/
type templeRunKey struct {
	division string
	lease    instance.Lease
}

/*
================
noteTempleEntrant

One entry into a temple layer. The layer's first entry starts its run;
a re-entry counts once.
================
*/
func (rt *Runtime) noteTempleEntrant(division string, lease instance.Lease, characterID int64) {
	key := templeRunKey{division: division, lease: lease}
	book := &rt.templeRuns
	book.mu.Lock()
	if book.runs == nil {
		book.runs = make(map[templeRunKey]map[int64]bool)
	}
	entrants, running := book.runs[key]
	if !running {
		entrants = make(map[int64]bool)
		book.runs[key] = entrants
	}
	entrants[characterID] = true
	book.mu.Unlock()
	if !running {
		rt.recordEventRun(EventRun{Event: EventRunForgottenWorld, Phase: EventRunStart, Division: division,
			Ref: eventRunRef(lease), Players: 1})
	}
}

/*
================
endTempleRun

The layer closes: its run ends with everyone who entered. Any other
layer, or a second close of the same one, has no run and writes nothing.
================
*/
func (rt *Runtime) endTempleRun(division string, lease instance.Lease) {
	key := templeRunKey{division: division, lease: lease}
	book := &rt.templeRuns
	book.mu.Lock()
	entrants, running := book.runs[key]
	delete(book.runs, key)
	book.mu.Unlock()
	if !running {
		return
	}
	rt.recordEventRun(EventRun{Event: EventRunForgottenWorld, Phase: EventRunEnd, Division: division,
		Ref: eventRunRef(lease), Players: len(entrants), Result: eventRunResultClosed})
}
