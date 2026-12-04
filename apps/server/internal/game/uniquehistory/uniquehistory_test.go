package uniquehistory

import (
	"encoding/binary"
	"fmt"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestEnabled

Off unless the operator says on; unset and anything else are native.
================
*/
func TestEnabled(t *testing.T) {
	getenv := func(value string) func(string) string {
		return func(string) string { return value }
	}
	for value, want := range map[string]bool{
		"": false, "off": false, "0": false, "yes": false,
		"on": true, "ON": true, " 1 ": true, "true": true,
	} {
		if got := Enabled(getenv(value)); got != want {
			t.Fatalf("%s=%q: %v, want %v", EnvUniqueHistory, value, got, want)
		}
	}
}

// ledger is a fake kill ledger paging oldest first, as the store does.
type ledger struct {
	kills []domain.UniqueKill
}

func (l ledger) after(afterSeq int64) ([]domain.UniqueKill, error) {
	var page []domain.UniqueKill
	for _, kill := range l.kills {
		if kill.Seq > afterSeq {
			page = append(page, kill)
		}
	}
	if len(page) > 2 {
		page = page[:2]
	}
	return page, nil
}

func kill(seq int64, ref uint32, killer string) domain.UniqueKill {
	return domain.UniqueKill{Seq: seq, AtMs: seq * 1000, RefObjID: ref, KillerName: killer}
}

/*
================
TestRowsNewestFirst

The window reads newest first, across ledger pages, with the unique's
name resolved at answer time and the killer as the ledger recorded.
================
*/
func TestRowsNewestFirst(t *testing.T) {
	service := New(Sources{
		KillsAfter: ledger{kills: []domain.UniqueKill{
			kill(1, 2001, "First"), kill(2, 2002, "Second"), kill(3, 2001, "Third"),
		}}.after,
		KillPage: 2,
		UniqueName: func(refObjID uint32) string {
			return map[uint32]string{2001: "Tiger Girl", 2002: "Uruchi"}[refObjID]
		},
	})
	rows, err := service.Rows()
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 3 {
		t.Fatalf("rows = %d, want 3", len(rows))
	}
	want := []wire.UniqueHistoryRow{
		{RefObjID: 2001, Name: "Tiger Girl", Killer: "Third", AtMs: 3000},
		{RefObjID: 2002, Name: "Uruchi", Killer: "Second", AtMs: 2000},
		{RefObjID: 2001, Name: "Tiger Girl", Killer: "First", AtMs: 1000},
	}
	for i, row := range rows {
		if row != want[i] {
			t.Fatalf("row %d = %+v, want %+v", i, row, want[i])
		}
	}
}

/*
================
TestRowsCappedAtTheWindow

A long ledger shows only the window's latest hundred, newest first.
================
*/
func TestRowsCappedAtTheWindow(t *testing.T) {
	kills := make([]domain.UniqueKill, 0, wire.UniqueHistoryMaxRows+5)
	for seq := int64(1); seq <= int64(wire.UniqueHistoryMaxRows+5); seq++ {
		kills = append(kills, kill(seq, 2001, fmt.Sprintf("K%d", seq)))
	}
	service := New(Sources{
		KillsAfter: ledger{kills: kills}.after,
		KillPage:   2,
		UniqueName: func(uint32) string { return "Tiger Girl" },
	})
	rows, err := service.Rows()
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != wire.UniqueHistoryMaxRows {
		t.Fatalf("rows = %d, want the %d cap", len(rows), wire.UniqueHistoryMaxRows)
	}
	if rows[0].Killer != fmt.Sprintf("K%d", wire.UniqueHistoryMaxRows+5) || rows[len(rows)-1].AtMs != 6000 {
		t.Fatalf("window = %q .. %d ms, want the newest hundred", rows[0].Killer, rows[len(rows)-1].AtMs)
	}
}

/*
================
TestSnapshotShape

The composed body is the wire snapshot: server clock, then the rows
newest first. An empty ledger answers an empty window, not an error.
================
*/
func TestSnapshotShape(t *testing.T) {
	service := New(Sources{
		KillsAfter: ledger{}.after,
		KillPage:   2,
		UniqueName: func(uint32) string { return "" },
	})
	body, err := service.Snapshot(4242)
	if err != nil {
		t.Fatal(err)
	}
	if got := binary.LittleEndian.Uint64(body); got != 4242 {
		t.Fatalf("serverNowMs = %d, want 4242", got)
	}
	if got := binary.LittleEndian.Uint16(body[8:]); got != 0 {
		t.Fatalf("count = %d, want 0", got)
	}
}
