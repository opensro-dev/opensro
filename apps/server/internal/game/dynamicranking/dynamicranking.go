/*
===========================================================================

dynamicranking.go - the Dynamic Ranking window's answer (port-only)

Owner-asked in the #3256 Main Menu epic, split out as #4960; neither
original ranks its players inside the game. With SRO_DYNAMIC_RANKING
on, a player's request is answered with one board - by level, or by
unique kills - composed at answer time from the same roster and
unique-kill ledger the public API's rankings read (agent/publicstats),
in the same order (the level board breaks a tie on the latest login,
then the name; the kills board on the level, then the name), so the
window and the site can never disagree. Characters hidden from the
public boards stay off this one too. With the flag off no service is
built, the request is ignored and nothing is sent
(action/dynamicranking.go).

The window asks when it opens, on picking a board, and again while
it stays open. One compose serves every ask until an input moves:
the kill ledger is append-only, so a probe past its last sequence
proves it unchanged, and the roster is fingerprinted as read - the
same watermark shape the public rankings cache by (agent/publicstats
rankedRows). An answer is never older than the first ask after a
kill lands or a ranked character changes.

===========================================================================
*/
package dynamicranking

import (
	"fmt"
	"sort"
	"strings"
	"sync"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
)

// EnvDynamicRanking turns the port-only Dynamic Ranking window on.
const EnvDynamicRanking = "SRO_DYNAMIC_RANKING"

/*
================
Enabled

The switch: only an explicit on value builds the answer. Everything
else - unset, "off", a typo - is the native silence.
================
*/
func Enabled(getenv func(string) string) bool {
	switch strings.ToLower(strings.TrimSpace(getenv(EnvDynamicRanking))) {
	case "on", "1", "true":
		return true
	}
	return false
}

// Sources are the board's reads, each owned elsewhere: every live
// character of the division (the store's read, as the public API
// takes it) and the store's kill ledger (its UniqueKillsAfter pages
// oldest first).
type Sources struct {
	Characters func() []*domain.Character
	KillsAfter func(afterSeq int64) ([]domain.UniqueKill, error)
	KillPage   int
}

// Service composes one shard's ranking answers.
type Service struct {
	src Sources
	mu  sync.Mutex
	// The last read of the ledger and its watermark: its length and
	// the sequence of its newest row (the ledger only appends).
	kills     []domain.UniqueKill
	killsMark [2]int64
	// One composed board per board byte, under its inputs' mark.
	boards [2]boardEntry
}

// boardEntry is one composed board and the mark of the inputs it was
// composed from: the ledger's watermark plus a fingerprint of the
// roster as read (its size, level and login sums and a name hash).
type boardEntry struct {
	mark [4]int64
	rows []wire.DynamicRankingRow
}

/*
================
New
================
*/
func New(src Sources) *Service {
	return &Service{src: src}
}

// characterLevel is the public boards' level: an unset level reads 1.
func characterLevel(c *domain.Character) int64 {
	if c.Level == nil {
		return 1
	}
	return *c.Level
}

/*
================
Rows

One board's top fifty in the public order. A character hidden from
the public boards is left out entirely, as on the site.
================
*/
func (s *Service) Rows(board uint8) ([]wire.DynamicRankingRow, error) {
	if board != wire.DynamicRankingBoardLevel && board != wire.DynamicRankingBoardUniques {
		return nil, fmt.Errorf("dynamic ranking: unknown board %d", board)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	kills, err := s.ledger()
	if err != nil {
		return nil, err
	}
	roster := s.src.Characters()
	mark := [4]int64{s.killsMark[0], s.killsMark[1], 0, 0}
	for _, c := range roster {
		if c == nil {
			continue
		}
		// The identity and the hidden bit belong in the mark: a
		// character who hides leaves the boards at once, not when an
		// unrelated kill or login happens to move the sums.
		mark[2] += characterLevel(c) + c.LastLoginAtMs + c.ID
		if c.PublicHidden {
			mark[2]++
		}
		for i := 0; i < len(c.Name); i++ {
			mark[3] = mark[3]*31 + int64(c.Name[i])
		}
	}
	mark[2] += int64(len(roster))
	if entry := s.boards[board]; entry.rows != nil && entry.mark == mark {
		return entry.rows, nil
	}
	killsBy := map[int64]uint32{}
	for _, kill := range kills {
		killsBy[kill.KillerCharID]++
	}
	type ranked struct {
		row       wire.DynamicRankingRow
		lastLogin int64
	}
	rankedRows := make([]ranked, 0)
	for _, c := range roster {
		if c == nil || c.PublicHidden {
			continue
		}
		level := characterLevel(c)
		rankedRows = append(rankedRows, ranked{
			row: wire.DynamicRankingRow{
				Name:        c.Name,
				Level:       uint16(min(max(level, 0), 65535)),
				UniqueKills: killsBy[c.ID],
			},
			lastLogin: c.LastLoginAtMs,
		})
	}
	sort.SliceStable(rankedRows, func(i, j int) bool {
		a, b := rankedRows[i], rankedRows[j]
		if board == wire.DynamicRankingBoardUniques && a.row.UniqueKills != b.row.UniqueKills {
			return a.row.UniqueKills > b.row.UniqueKills
		}
		if a.row.Level != b.row.Level {
			return a.row.Level > b.row.Level
		}
		if board == wire.DynamicRankingBoardLevel && a.lastLogin != b.lastLogin {
			return a.lastLogin > b.lastLogin
		}
		return a.row.Name < b.row.Name
	})
	if len(rankedRows) > wire.DynamicRankingMaxRows {
		rankedRows = rankedRows[:wire.DynamicRankingMaxRows]
	}
	rows := make([]wire.DynamicRankingRow, 0, len(rankedRows))
	for _, r := range rankedRows {
		rows = append(rows, r.row)
	}
	s.boards[board] = boardEntry{mark: mark, rows: rows}
	return rows, nil
}

/*
================
ledger

The kill ledger as last read, re-read whole only when a probe past
its newest sequence finds a newer row: the ledger only appends (the
Unique History feed's read of the same table), so an empty probe
proves the cached list current. A failed probe keeps the old list
out of the answer - the error returns, nothing is cached anew.
================
*/
func (s *Service) ledger() ([]domain.UniqueKill, error) {
	if s.kills != nil {
		probe, err := s.src.KillsAfter(s.killsMark[1])
		if err != nil {
			return nil, err
		}
		if len(probe) == 0 {
			return s.kills, nil
		}
	}
	kills, err := s.allKills()
	if err != nil {
		return nil, err
	}
	s.kills = kills
	s.killsMark = [2]int64{int64(len(kills)), 0}
	if len(kills) > 0 {
		s.killsMark[1] = kills[len(kills)-1].Seq
	}
	return kills, nil
}

/*
================
Snapshot

One 0x3FDC body: the composed board under the server's clock.
================
*/
func (s *Service) Snapshot(board uint8, nowMs int64) ([]byte, error) {
	rows, err := s.Rows(board)
	if err != nil {
		return nil, err
	}
	return wire.EncodeDynamicRankingSnapshot(board, rows, nowMs), nil
}

// allKills pages the ledger to its end (same page protocol as the
// Unique History feed's read of the same table).
func (s *Service) allKills() ([]domain.UniqueKill, error) {
	var kills []domain.UniqueKill
	after := int64(0)
	for {
		page, err := s.src.KillsAfter(after)
		if err != nil {
			return nil, err
		}
		kills = append(kills, page...)
		if len(page) == 0 || len(page) < s.src.KillPage {
			return kills, nil
		}
		after = page[len(page)-1].Seq
	}
}
