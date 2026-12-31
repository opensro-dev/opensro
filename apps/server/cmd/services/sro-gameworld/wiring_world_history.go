/*
===========================================================================

wiring_world_history.go - fortress and schedule rows in operator history

Port-only, not native (#5792). Each fortress fact and each schedule
firing becomes one row in history.sqlite, read through the same operator
query as the rest. Recording only queues the row, so the owners may
report under their own locks.

===========================================================================
*/
package main

import (
	"strconv"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/platform/history"
)

const (
	fortressEventKind    = "fortress"
	scheduleFiringKind   = "schedule"
	fieldNotSaved        = "notSaved"
	scheduleFieldOutcome = "outcome"
)

/*
================
wireWorldHistory
================
*/
func wireWorldHistory(gameplay *gameplayPlane, journal *history.Journal) {
	gameplay.items.Fortresses.Observe(func(event fortress.Event) { journal.Record(fortressHistoryEvent(event)) })
	gameplay.siege.Observe(func(firing siege.Firing) { journal.Record(siegeFiringEvent(firing)) })
	if gameplay.serverMissions != nil {
		gameplay.serverMissions.engine.Observe(func(firing servermission.Firing) { journal.Record(missionFiringEvent(firing)) })
	}
}

/*
================
fortressHistoryEvent
================
*/
func fortressHistoryEvent(event fortress.Event) history.Event {
	id := strconv.FormatUint(uint64(event.Fortress), 10)
	fields := map[string]string{"fortress": id, "guild": strconv.FormatInt(event.Guild, 10),
		"former": strconv.FormatInt(event.Former, 10), "treasury": strconv.FormatInt(event.Treasury, 10)}
	if event.Kind == fortress.EventCollected {
		fields["characterId"] = strconv.FormatInt(event.Character, 10)
		fields["amount"] = strconv.FormatInt(event.Amount, 10)
	}
	if !event.Saved {
		fields[fieldNotSaved] = "true"
	}
	return history.Event{Kind: fortressEventKind, Category: "expected", Code: string(event.Kind), Shard: event.Division,
		Message: "fortress " + id + " " + string(event.Kind), Fields: fields}
}

/*
================
siegeFiringEvent
================
*/
func siegeFiringEvent(firing siege.Firing) history.Event {
	return history.Event{Kind: scheduleFiringKind, Category: "expected", Code: firing.Schedule, Shard: firing.Division,
		Message: firing.Schedule + " " + firing.Edge + " " + firing.Outcome,
		Fields:  map[string]string{"edge": firing.Edge, scheduleFieldOutcome: firing.Outcome}}
}

/*
================
missionFiringEvent
================
*/
func missionFiringEvent(firing servermission.Firing) history.Event {
	instance := strconv.FormatInt(firing.Instance, 10)
	fields := map[string]string{"name": firing.Name, "instance": instance, scheduleFieldOutcome: firing.Outcome}
	if firing.Reason != "" {
		fields["reason"] = firing.Reason
	}
	return history.Event{Kind: scheduleFiringKind, Category: "expected", Code: firing.Timer, Shard: firing.Division,
		Message: firing.Timer + " " + firing.Name + " " + instance + " " + firing.Outcome, Fields: fields}
}
