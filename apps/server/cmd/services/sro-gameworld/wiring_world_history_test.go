package main

import (
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/platform/history"
)

/*
================
TestFortressAndScheduleRowsReadBack

The rows come back through the operator query by kind, with the shard
and their own fields.
================
*/
func TestFortressAndScheduleRowsReadBack(t *testing.T) {
	path := filepath.Join(t.TempDir(), "history.sqlite")
	journal, err := history.Open(path, "gameworld", "d1", "test")
	if err != nil {
		t.Fatal(err)
	}
	journal.Record(fortressHistoryEvent(fortress.Event{Division: "d1", Fortress: 1, Kind: fortress.EventCollected,
		Guild: 7, Former: 7, Character: 42, Amount: 300, Treasury: 900, Saved: true}))
	journal.Record(fortressHistoryEvent(fortress.Event{Division: "d1", Fortress: 1, Kind: fortress.EventWarEnd, Guild: 9, Former: 7}))
	journal.Record(siegeFiringEvent(siege.Firing{Division: "d1", Schedule: "SiegeProgressing", Edge: siege.EdgeStart, Outcome: siege.FiringApplied}))
	journal.Record(missionFiringEvent(servermission.Firing{Division: "d1", Timer: servermission.FiringEvent, Name: "e1",
		Instance: 4, Outcome: "cancelled", Reason: "start-failed"}))
	if err := journal.Close(); err != nil {
		t.Fatal(err)
	}
	if journal, err = history.Open(path, "gameworld", "d1", "test"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = journal.Close() })
	rows := func(kind string) []history.EventRow {
		t.Helper()
		answer, err := journal.Query(history.Filter{Kind: kind, Limit: 10})
		if err != nil {
			t.Fatal(err)
		}
		found, ok := answer["events"].([]history.EventRow)
		if !ok {
			t.Fatalf("events %T", answer["events"])
		}
		return found
	}
	expect := func(kind, code string, fields map[string]string) {
		t.Helper()
		for _, row := range rows(kind) {
			if row.Code != code || row.Shard != "d1" {
				continue
			}
			for name, value := range fields {
				if row.Fields[name] != value {
					t.Fatalf("%s %s: %s = %q, want %q", kind, code, name, row.Fields[name], value)
				}
			}
			return
		}
		t.Fatalf("no %s row with code %s", kind, code)
	}
	expect("fortress", "tax-collected", map[string]string{"fortress": "1", "characterId": "42", "amount": "300", "treasury": "900", "notSaved": ""})
	expect("fortress", "war-end", map[string]string{"guild": "9", "former": "7", "notSaved": "true", "amount": ""})
	expect("schedule", "SiegeProgressing", map[string]string{"edge": "start", "outcome": "applied"})
	expect("schedule", "server-event", map[string]string{"name": "e1", "instance": "4", "outcome": "cancelled", "reason": "start-failed"})
}
