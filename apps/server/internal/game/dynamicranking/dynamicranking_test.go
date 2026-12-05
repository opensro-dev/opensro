/*
===========================================================================

dynamicranking_test.go - the boards keep the public order

Port-only (#4960): the level board orders by level, latest login,
then name; the unique-kills board by kills, level, then name - the
public rankings' two orderings - and a hidden character is left out.

===========================================================================
*/
package dynamicranking

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
)

func levelPtr(v int64) *int64 { return &v }

func testService() *Service {
	characters := []*domain.Character{
		{ID: 1, Name: "Bo", Level: levelPtr(100), LastLoginAtMs: 500},
		{ID: 2, Name: "Ann", Level: levelPtr(100), LastLoginAtMs: 900},
		{ID: 3, Name: "Cy", Level: levelPtr(99), LastLoginAtMs: 900},
		{ID: 4, Name: "Dee", Level: levelPtr(120), PublicHidden: true},
		{ID: 5, Name: "Eli", LastLoginAtMs: 100},
	}
	kills := []domain.UniqueKill{
		{Seq: 1, KillerCharID: 3},
		{Seq: 2, KillerCharID: 3},
		{Seq: 3, KillerCharID: 1},
		{Seq: 4, KillerCharID: 4},
	}
	return New(Sources{
		Characters: func() []*domain.Character { return characters },
		KillsAfter: func(afterSeq int64) ([]domain.UniqueKill, error) {
			var out []domain.UniqueKill
			for _, kill := range kills {
				if kill.Seq > afterSeq {
					out = append(out, kill)
				}
			}
			return out, nil
		},
		KillPage: 100,
	})
}

func names(rows []wire.DynamicRankingRow) []string {
	out := make([]string, 0, len(rows))
	for _, row := range rows {
		out = append(out, row.Name)
	}
	return out
}

// TestLevelBoardKeepsThePublicOrder: Dee (120) is hidden and stays
// off; the 100 tie breaks on the latest login (Ann over Bo); Eli's
// unset level reads 1 and stands last.
func TestLevelBoardKeepsThePublicOrder(t *testing.T) {
	rows, err := testService().Rows(wire.DynamicRankingBoardLevel)
	if err != nil {
		t.Fatal(err)
	}
	if got := names(rows); len(got) != 4 || got[0] != "Ann" || got[1] != "Bo" || got[2] != "Cy" || got[3] != "Eli" {
		t.Fatalf("level board = %v", got)
	}
	if rows[0].Level != 100 || rows[3].Level != 1 {
		t.Fatalf("levels = %d, %d", rows[0].Level, rows[3].Level)
	}
}

// TestUniquesBoardKeepsThePublicOrder: kills first (Cy 2, Bo 1),
// then level among the kill-less (Ann over Eli); hidden Dee's kill
// counts for no one.
func TestUniquesBoardKeepsThePublicOrder(t *testing.T) {
	rows, err := testService().Rows(wire.DynamicRankingBoardUniques)
	if err != nil {
		t.Fatal(err)
	}
	if got := names(rows); len(got) != 4 || got[0] != "Cy" || got[1] != "Bo" || got[2] != "Ann" || got[3] != "Eli" {
		t.Fatalf("uniques board = %v", got)
	}
	if rows[0].UniqueKills != 2 || rows[1].UniqueKills != 1 {
		t.Fatalf("kills = %d, %d", rows[0].UniqueKills, rows[1].UniqueKills)
	}
}

// TestUnknownBoardIsRefused: a board byte the window never sends
// composes nothing.
func TestUnknownBoardIsRefused(t *testing.T) {
	if _, err := testService().Rows(9); err == nil {
		t.Fatal("unknown board composed rows")
	}
}

// TestRowsReuseTheComposeUntilAnInputMoves: a second ask with the
// ledger and roster unchanged serves the composed board without
// re-paging the ledger to its end, and a kill that lands recomposes.
func TestRowsReuseTheComposeUntilAnInputMoves(t *testing.T) {
	characters := []*domain.Character{
		{ID: 1, Name: "Bo", Level: levelPtr(100)},
		{ID: 2, Name: "Ann", Level: levelPtr(90)},
	}
	kills := []domain.UniqueKill{{Seq: 1, KillerCharID: 1}}
	reads := 0
	service := New(Sources{
		Characters: func() []*domain.Character { return characters },
		KillsAfter: func(afterSeq int64) ([]domain.UniqueKill, error) {
			reads++
			var out []domain.UniqueKill
			for _, kill := range kills {
				if kill.Seq > afterSeq {
					out = append(out, kill)
				}
			}
			return out, nil
		},
		KillPage: 100,
	})
	if _, err := service.Rows(wire.DynamicRankingBoardUniques); err != nil {
		t.Fatal(err)
	}
	reads = 0
	rows, err := service.Rows(wire.DynamicRankingBoardUniques)
	if err != nil {
		t.Fatal(err)
	}
	if reads != 1 {
		t.Fatalf("unchanged inputs re-read the ledger %d times, want the one probe", reads)
	}
	if len(rows) != 2 || rows[0].UniqueKills != 1 {
		t.Fatalf("cached board = %+v", rows)
	}
	kills = append(kills, domain.UniqueKill{Seq: 2, KillerCharID: 2})
	kills = append(kills, domain.UniqueKill{Seq: 3, KillerCharID: 2})
	rows, err = service.Rows(wire.DynamicRankingBoardUniques)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[0].Name != "Ann" || rows[0].UniqueKills != 2 {
		t.Fatalf("recomposed board = %+v", rows)
	}
	// Hiding is an input move too: the cached board drops the hidden
	// character on the next ask, without any kill or login moving.
	characters[0].PublicHidden = true
	rows, err = service.Rows(wire.DynamicRankingBoardUniques)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Name != "Ann" {
		t.Fatalf("board after hiding = %+v", rows)
	}
}
