/*
===========================================================================
podium.go - port-only cosmetic titles from the shard's public leaderboards
===========================================================================
*/
package title

import (
	"fmt"
	"slices"
	"sync/atomic"

	"opensro.online/server/internal/domain"
)

const (
	PodiumSize            = 3
	podiumBase     uint32 = 0x70000000
	podiumCategory        = 0
)

// Stable board numbers. Retired codes must never be reassigned.
const (
	MonthChampion Board = iota
	Gear
	Bugs
	Duel
	Pairs
	Uniques
	Trader
	Hunter
	Thief
	Honor
	Online
	Guild
	PK
	boardCount
)

type Board uint32
type Awards map[int64][]uint32

var labels = [boardCount]string{
	MonthChampion: "Unique Hunter of the Month", Gear: "Gear Master", Bugs: "Bug Hunter", Duel: "1v1 King", Pairs: "2v2 King",
	Uniques: "Unique Hunter", Trader: "Trader", Hunter: "Hunter", Thief: "Thief", Honor: "Job Honor", Online: "Veteran", Guild: "Guild Leader", PK: "Outlaw",
}

// One GameWorld process owns one shard. Only immutable snapshots cross threads.
type Snapshot struct {
	Places      Awards
	MissingBugs bool
	MissingAll  bool
}

var standings atomic.Pointer[Snapshot]

// --- Publish the completed snapshot in one operation. ---
func Publish(a *Snapshot) { standings.Store(a) }

// --- Read the same eligibility for joins, live peers and title choices. ---
func Current() *Snapshot { return standings.Load() }

// --- Restrict the reserved block to the server's own published labels. ---
func IsPodium(id uint32) bool {
	return id >= podiumBase && id < podiumBase+uint32(boardCount)*PodiumSize
}

// --- Assign an existing podium place once. Tied monthly winners share first. ---
func (a Awards) Add(character int64, board Board, rank int) {
	if character <= 0 || board >= boardCount || rank < 1 || rank > PodiumSize || board == MonthChampion && rank != 1 {
		return
	}
	if board == Honor {
		rank = 1
	} // Do not leak the alias-specific rank on the wire.
	id := podiumBase + uint32(board)*PodiumSize + uint32(rank-1)
	if !slices.Contains(a[character], id) {
		a[character] = append(a[character], id)
	}
}

// --- Keep the existing yellow name-line format and Title window wire. ---
func podiumRow(id uint32) (Title, bool) {
	if !IsPodium(id) {
		return Title{}, false
	}
	board, place := (id-podiumBase)/PodiumSize, (id-podiumBase)%PodiumSize+1
	label := labels[board]
	// Exact Job Honor places would link a real character to a public job alias.
	if Board(board) == Honor {
		label += " Elite"
	} else if Board(board) != MonthChampion {
		label += fmt.Sprintf(" #%d", place)
	} else if place != 1 {
		return Title{}, false
	}
	return Title{ID: id, Category: podiumCategory, Codename: fmt.Sprintf("PODIUM_%d", id), Format: label + " " + formatName}, true
}

// --- Never display or accept an expired podium title, even before first refresh. ---
func VisibleID(character int64, id uint32) uint32 {
	if !IsPodium(id) {
		return id
	}
	a := Current()
	if a != nil && slices.Contains(a.Places[character], id) {
		return id
	}
	return 0
}

// --- Compare without allocating on the ordinary login and refresh paths. ---
func NeedsSync(state domain.TitleState, earned []uint32) bool {
	if IsPodium(state.TitleID) && !slices.Contains(earned, state.TitleID) {
		return true
	}
	have := 0
	for _, row := range state.OwnedRows() {
		if !IsPodium(row.ID) {
			continue
		}
		if !slices.Contains(earned, row.ID) {
			return true
		}
		have++
	}
	return have != len(earned)
}

// --- Remove only lost places. A deliberate untitle survives a refresh. ---
func Sync(state *domain.TitleState, earned []uint32, nowMs int64, auto bool) bool {
	if !NeedsSync(*state, earned) {
		return false
	}
	lost := IsPodium(state.TitleID) && !slices.Contains(earned, state.TitleID)
	if lost {
		state.TitleID = 0
	}
	rows := slices.DeleteFunc(slices.Clone(state.OwnedRows()), func(row domain.OwnedTitle) bool {
		return IsPodium(row.ID) && !slices.Contains(earned, row.ID)
	})
	state.OwnedTitles = &rows
	for _, id := range earned {
		if state.GrantTitle(id, nowMs) && auto && state.TitleID == 0 {
			state.TitleID = id
		}
	}
	if lost && auto && state.TitleID == 0 && len(earned) > 0 {
		state.TitleID = earned[0]
	}
	return true
}

// --- Never pair a distinctive podium place with a protected job alias. ---
func PeerID(character int64, id uint32, suited bool) uint32 {
	if suited && IsPodium(id) {
		return 0
	}
	return VisibleID(character, id)
}

// --- An unavailable board hides expired evidence without erasing a saved choice. ---
func (s *Snapshot) ForSync(character int64, state domain.TitleState) []uint32 {
	earned := s.Places[character]
	if !s.MissingBugs {
		return earned
	}
	for _, row := range state.OwnedRows() {
		if IsPodium(row.ID) && Board((row.ID-podiumBase)/PodiumSize) == Bugs {
			return append(slices.Clone(earned), row.ID)
		}
	}
	return earned
}
