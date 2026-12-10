/*
===========================================================================

wiring_event_runs.go - the event run counter's wiring (wave 1 slice 10)

Port-only, custom: each start and end of a Styria, Capture the Flag,
Battle Arena or Forgotten World run (action/event_runs.go) becomes one
operator history row in history.sqlite. Kept beside wiring.go rather
than in it: that file sits past the source-size limit.

===========================================================================
*/
package main

import (
	"strconv"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/platform/history"
)

// eventRunKind is the history kind of every run row.
const eventRunKind = "event_run"

/*
================
wireEventRunHistory
================
*/
func wireEventRunHistory(gameplay *gameplayPlane, journal *history.Journal) {
	gameplay.items.RecordEventRun = func(run action.EventRun) { journal.Record(eventRunEvent(run)) }
}

/*
================
eventRunEvent

One run row: the event as the code, the phase, the player count and,
on an end row, the result.
================
*/
func eventRunEvent(run action.EventRun) history.Event {
	fields := map[string]string{"phase": run.Phase, "players": strconv.Itoa(run.Players), "ref": run.Ref}
	if run.Result != "" {
		fields["result"] = run.Result
	}
	if run.Detail != "" {
		fields["detail"] = run.Detail
	}
	return history.Event{Kind: eventRunKind, Category: "expected", Code: run.Event, Shard: run.Division,
		Message: run.Event + " " + run.Phase + " with " + strconv.Itoa(run.Players) + " players",
		Fields:  fields}
}
