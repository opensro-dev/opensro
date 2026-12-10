/*
===========================================================================

wiring_event_runs_test.go - the event run row as operator history keeps it

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/game/action"
)

/*
================
TestEventRunEventCarriesThePlayerCount
================
*/
func TestEventRunEventCarriesThePlayerCount(t *testing.T) {
	event := eventRunEvent(action.EventRun{Event: action.EventRunCaptureTheFlag, Phase: action.EventRunEnd,
		Division: "d1", Ref: "29.3", Players: 12, Result: "side-a"})
	if event.Kind != eventRunKind || event.Code != action.EventRunCaptureTheFlag || event.Shard != "d1" {
		t.Fatalf("row %+v", event)
	}
	if event.Fields["phase"] != action.EventRunEnd || event.Fields["players"] != "12" ||
		event.Fields["result"] != "side-a" || event.Fields["ref"] != "29.3" {
		t.Fatalf("fields %v", event.Fields)
	}
	start := eventRunEvent(action.EventRun{Event: action.EventRunStyria, Phase: action.EventRunStart, Players: 2})
	if _, has := start.Fields["result"]; has {
		t.Fatalf("a start row carries a result: %v", start.Fields)
	}
}
