/*
===========================================================================

pvp_test.go - the PvP Kings board: privacy, pages, modes, the switch

===========================================================================
*/
package publicstats

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/platform/pvprating"
)

/*
================
pvpService

A board over a fixed roster: four visible characters, a hidden one
rated best, and a rating whose character was deleted.
================
*/
func pvpService(t *testing.T) *Service {
	t.Helper()
	lvl := int64(80)
	char := func(id int64, name string, hidden bool) *domain.Character {
		return &domain.Character{ID: id, Name: name, PublicHidden: hidden, Level: &lvl}
	}
	chars := []*domain.Character{char(1, "Alpha", false), char(2, "Bravo", false), char(3, "Ghost", true),
		char(4, "Delta", false), char(5, "Echo", false)}
	board := []pvprating.Rating{{CharacterID: 3, Rating: 1400}, {CharacterID: 1, Rating: 1200, Wins: 9, Losses: 1},
		{CharacterID: 99, Rating: 1150}, {CharacterID: 2, Rating: 1100}, {CharacterID: 4, Rating: 1000}, {CharacterID: 5, Rating: 900}}
	return New(Sources{
		Characters: func() []*domain.Character { return chars },
		Now:        func() time.Time { return honorNow },
		PvpBoard: func(mode int) []pvprating.Rating {
			if mode != pvprating.Mode1v1 {
				return nil
			}
			return board
		},
	})
}

/*
================
TestPvpBoardRanksOnlyVisibleCharacters
================
*/
func TestPvpBoardRanksOnlyVisibleCharacters(t *testing.T) {
	var body PvpBoardResponse
	if code := get(t, pvpService(t), "/public/v1/leaderboards/pvp", &body); code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	if body.Mode != "1v1" || body.Total != 4 || body.Pages != 1 || len(body.Rows) != 4 {
		t.Fatalf("board %+v", body)
	}
	first := body.Rows[0]
	if first.Rank != 1 || first.Name != "Alpha" || first.Rating != 1200 || first.Wins != 9 || first.Losses != 1 || first.Level != 80 {
		t.Fatalf("the King row %+v: the hidden and deleted ratings must take no rank", first)
	}
	if body.Rows[3].Rank != 4 || body.Rows[3].Name != "Echo" {
		t.Fatalf("last row %+v", body.Rows[3])
	}
}

/*
================
TestPvpBoardNeverNamesHiddenCharacters
================
*/
func TestPvpBoardNeverNamesHiddenCharacters(t *testing.T) {
	var body PvpBoardResponse
	get(t, pvpService(t), "/public/v1/leaderboards/pvp", &body)
	for _, row := range body.Rows {
		if strings.EqualFold(row.Name, "Ghost") || row.Name == "" {
			t.Fatalf("row %+v names a hidden or deleted character", row)
		}
	}
}

/*
================
TestPvpBoardPagesAndModes
================
*/
func TestPvpBoardPagesAndModes(t *testing.T) {
	var body PvpBoardResponse
	get(t, pvpService(t), "/public/v1/leaderboards/pvp?page=1", &body)
	if body.Page != 1 || len(body.Rows) != 0 || body.Total != 4 {
		t.Fatalf("page past the end %+v", body)
	}
	body = PvpBoardResponse{}
	get(t, pvpService(t), "/public/v1/leaderboards/pvp?mode=2v2", &body)
	if body.Mode != "2v2" || body.Total != 0 || body.Rows == nil {
		t.Fatalf("empty 2v2 board %+v: rows must be an empty list", body)
	}
	for _, query := range []string{"?mode=3v3", "?page=-1", "?page=x"} {
		if code := get(t, pvpService(t), "/public/v1/leaderboards/pvp"+query, nil); code != http.StatusBadRequest {
			t.Fatalf("%s answered %d", query, code)
		}
	}
}

/*
================
TestPvpBoardIsUnservedWithTheFlagOff
================
*/
func TestPvpBoardIsUnservedWithTheFlagOff(t *testing.T) {
	s := New(Sources{Characters: func() []*domain.Character { return nil }})
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/public/v1/leaderboards/pvp", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("off answered %d", rec.Code)
	}
}
