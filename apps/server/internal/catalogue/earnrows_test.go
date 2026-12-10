/*
===========================================================================

earnrows_test.go - droptables.json publishes the wave 1 drop rows

Port-only, custom (slice 7, action/earn_drops.go). Every row appears in
the published drop tables with SRO_EARN_DROP_ROWS on, and none with it
off; while the rows run, the unique's guaranteed ground cards are
withdrawn.

===========================================================================
*/
package catalogue

import (
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/progression"
)

/*
================
TestDropTablesPublishEarnRows
================
*/
func TestDropTablesPublishEarnRows(t *testing.T) {
	monsters := []Monster{{Level: 30, Country: 3, Table: equipmentTableKey(30, 3)}}
	itemID := func(codename string) uint32 { return uint32(len(codename)) }
	t.Setenv(progression.EnvUniquePopTicket, "on")

	t.Setenv(action.EnvEarnDropRows, "off")
	file := BuildDropTables(monsters, itemID, Header{})
	if len(file.EarnRows) != 0 {
		t.Fatalf("switch off published %+v", file.EarnRows)
	}
	if file.Unique == nil || !file.Unique.PopTicket {
		t.Fatalf("switch off: unique %+v, want the guaranteed cards", file.Unique)
	}

	t.Setenv(action.EnvEarnDropRows, "on")
	file = BuildDropTables(monsters, itemID, Header{})
	if len(file.EarnRows) != len(action.EarnDropRows) {
		t.Fatalf("switch on published %d rows, want %d", len(file.EarnRows), len(action.EarnDropRows))
	}
	for i, row := range file.EarnRows {
		source := action.EarnDropRows[i]
		if row.Source == "" || row.Chance != float64(source.ChanceBps)/earnDropBps || len(row.Items) == 0 {
			t.Fatalf("row %d published as %+v", i, row)
		}
		for _, ids := range row.Items {
			if len(ids) != len(action.EarnRowCodenames(source, source.MinDegree)) {
				t.Fatalf("row %d items %v, want both picks", i, row.Items)
			}
		}
	}
	if file.Unique != nil && file.Unique.PopTicket {
		t.Fatal("switch on still publishes the guaranteed ground cards")
	}
}
