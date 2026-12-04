/*
===========================================================================

uniquehistory.go - the Unique History window's answer (port-only)

Owner-asked in the #3256 Main Menu epic, split out as #4961; neither
original has a unique kill history, and the original announces a kill
and keeps no record a player can ask for. With SRO_UNIQUE_HISTORY on, a
player's request is answered from the same unique-kill ledger the
public API's uniques page reads (the store's RecordUniqueKill table),
newest kill first, so the window and the site can never disagree. The
ledger names the killer as its caller recorded at kill time; the
window shows that name as recorded. With the flag off no service is
built, the request is ignored and nothing is sent (action/uniquehistory.go).

No respawn delay is composed anywhere here: when a dead unique returns
stays secret (owner, 2026-10-11).

===========================================================================
*/
package uniquehistory

import (
	"sort"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
)

// EnvUniqueHistory turns the port-only Unique History window on.
const EnvUniqueHistory = "SRO_UNIQUE_HISTORY"

/*
================
Enabled

The switch: only an explicit on value builds the answer. Everything
else - unset, "off", a typo - is the native silence.
================
*/
func Enabled(getenv func(string) string) bool {
	switch strings.ToLower(strings.TrimSpace(getenv(EnvUniqueHistory))) {
	case "on", "1", "true":
		return true
	}
	return false
}

// Sources are the history's reads, each owned elsewhere: the store's
// kill ledger (its UniqueKillsAfter pages oldest first) and the monster
// state's name resolution (the public API reads the same two owners).
type Sources struct {
	KillsAfter func(afterSeq int64) ([]domain.UniqueKill, error)
	KillPage   int
	UniqueName func(refObjID uint32) string
}

// Service composes one shard's history answers.
type Service struct {
	src Sources
}

/*
================
New
================
*/
func New(src Sources) *Service {
	return &Service{src: src}
}

/*
================
Rows

The latest kills, newest first, capped at the window's hundred. The
name is resolved at answer time (a kill keeps the unique it names even
if the template's text changed since); a ref the template no longer
knows keeps an empty name - the kill, its killer and its time still
stand. The ledger's recorded killer is shown as recorded.
================
*/
func (s *Service) Rows() ([]wire.UniqueHistoryRow, error) {
	kills, err := s.allKills()
	if err != nil {
		return nil, err
	}
	sort.Slice(kills, func(i, j int) bool { return kills[i].Seq > kills[j].Seq })
	if len(kills) > wire.UniqueHistoryMaxRows {
		kills = kills[:wire.UniqueHistoryMaxRows]
	}
	rows := make([]wire.UniqueHistoryRow, 0, len(kills))
	for _, kill := range kills {
		name := ""
		if s.src.UniqueName != nil {
			name = s.src.UniqueName(kill.RefObjID)
		}
		rows = append(rows, wire.UniqueHistoryRow{
			RefObjID: kill.RefObjID,
			Name:     name,
			Killer:   kill.KillerName,
			AtMs:     kill.AtMs,
		})
	}
	return rows, nil
}

/*
================
Snapshot

One 0x3FDA body: the composed rows under the server's clock.
================
*/
func (s *Service) Snapshot(nowMs int64) ([]byte, error) {
	rows, err := s.Rows()
	if err != nil {
		return nil, err
	}
	return wire.EncodeUniqueHistorySnapshot(rows, nowMs), nil
}

// allKills pages the ledger to its end (same page protocol as the
// Unique Status feed's read of the same table).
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
