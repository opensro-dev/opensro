/*
===========================================================================

pvp.go - the PvP Kings board answer (SRO_PVP_QUEUE)

GET /public/v1/leaderboards/pvp?mode=1v1|2v2&page=N. The Elo ledger
(platform/pvprating) knows only character ids; this answer joins them to
the roster at read time. A deleted or public-hidden character has no row
and takes no rank: the board is pvprating.Visible over the ledger, the
same composition the in-game board ranks (action/pvpduel.go), so the two
never disagree. Pages count from 0 and hold pvpPageSize rows.

Port-only, custom. Unserved (404) while SRO_PVP_QUEUE is off.

===========================================================================
*/
package publicstats

import (
	"fmt"
	"net/http"
	"strconv"

	"opensro.online/server/internal/platform/pvprating"
)

// The board's mode values and page size.
const (
	pvpMode1v1  = "1v1"
	pvpMode2v2  = "2v2"
	pvpPageSize = 25
)

// pvpModes maps the query's mode to the ledger's.
var pvpModes = map[string]int{pvpMode1v1: pvprating.Mode1v1, pvpMode2v2: pvprating.Mode2v2}

/*
================
pvpBoard
================
*/
func (s *Service) pvpBoard(r *http.Request) (any, error) {
	if s.src.PvpBoard == nil {
		return nil, errNotFound
	}
	query := r.URL.Query()
	name := query.Get("mode")
	if name == "" {
		name = pvpMode1v1
	}
	mode, ok := pvpModes[name]
	if !ok {
		return nil, fmt.Errorf("%w: mode must be 1v1 or 2v2", errBadRequest)
	}
	page := 0
	if raw := query.Get("page"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 {
			return nil, fmt.Errorf("%w: page must be a whole number from 0", errBadRequest)
		}
		page = n
	}
	roster := s.loadRoster()
	board := s.visibleRatings(roster, mode)
	rows, total := pvprating.Page(board, page, pvpPageSize)
	out := PvpBoardResponse{Mode: name, Page: page, PageSize: pvpPageSize, Total: total,
		Pages: (total + pvpPageSize - 1) / pvpPageSize, GeneratedAt: rfc3339(s.now().UnixMilli()), Rows: []PvpBoardRow{}}
	for i, row := range rows {
		c := roster.byID[row.CharacterID]
		out.Rows = append(out.Rows, PvpBoardRow{Rank: page*pvpPageSize + i + 1, Name: c.Name, Level: level(c),
			Rating: row.Rating, Wins: row.Wins, Losses: row.Losses})
	}
	return out, nil
}

// --- Keep the same ordered visible ratings for podium and web. ---
func (s *Service) visibleRatings(roster roster, mode int) []pvprating.Rating {
	return pvprating.Visible(s.src.PvpBoard(mode), func(id int64) bool {
		c := roster.byID[id]
		return c != nil && !c.PublicHidden
	})
}
