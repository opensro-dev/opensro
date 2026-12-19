/*
===========================================================================

reputation.go - the Egypt temple area-point standings (port-only, #5994)

Port-only, not native to v1.150: the standings ride SRO_PHARAOH_TEMPLE.
The v1.696 client's Temple area Point window shows two associations,
Anubis (which covers Selkis/Neith and Anubis/Isis) and Haroeris (which
covers Haroeris/Seth), each with the Trader/Hunter and Robber (Thief)
union totals and the union allowed to enter next. The v1.188 server
kept the four totals in _AssociationReputation, written through
_UpdateAssociationReputation from the quest reward AP fields
(_RefQuestReward.AP / APType, device: the pinned ISRO-R shard backup
sha256 b4d85a04...).

The standing rules come from the v1.696 client: the window fills one
slot per association, its two values from the area entry at the client
RVA 0xa56680, and the available-union label from the state byte at the
client RVA 0xa55fe0 and 0xa56820 (state 0 Not Possible, 1 Hunter Guild,
2 Thief Guild, 3 Show all; UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION_* and
UIIT_PAG_COMPANY_*). No AP on either side opens the hall to both
unions; equal positive totals lock both out (the v1.696 client message
UIIT_MSG_EGYPT_SHRINE_ENTRANCE_UNION_ALARM_04: "Reputation is equal
therefore ... can not enter"); a higher total opens it to that union.

===========================================================================
*/
package pharaohtemple

import (
	"errors"
	"sync"
)

// The two association areas and the two job unions the window tracks.
type (
	// Area is one association: the Anubis or Haroeris temple standing.
	Area uint8
	// Side is one job union's standing: Trader/Hunter or Robber.
	Side uint8
)

const (
	AreaAnubis Area = iota
	AreaHaroeris
	areaCount
)

const (
	SideTraderHunter Side = iota
	SideRobber
	sideCount
)

// The v1.696 client's state byte for one area (jump table at client RVA
// 0x9a279c): 0 Not Possible, 1 Hunter Guild, 2 Thief Guild, 3 Show all.
const (
	EntranceNone   uint8 = 0
	EntranceHunter uint8 = 1
	EntranceThief  uint8 = 2
	EntranceAll    uint8 = 3
)

// maxReputation is the signed 32-bit column ceiling (_AssociationReputation
// Reputation is int(4)).
const maxReputation = int32(1<<31 - 1)

// ErrInvalidAward refuses a non-positive, oversized or unknown award.
var ErrInvalidAward = errors.New("pharaohtemple: invalid reputation award")

/*
================
Standing

One division's four area-point totals, in the column order
_UpdateAssociationReputation takes.
================
*/
type Standing struct {
	AnubisTraderHunter   int32
	AnubisRobber         int32
	HaroerisTraderHunter int32
	HaroerisRobber       int32
}

/*
================
Value

One area and union's total; zero for an unknown pair.
================
*/
func (s Standing) Value(area Area, side Side) int32 {
	if area == AreaAnubis && side == SideTraderHunter {
		return s.AnubisTraderHunter
	}
	if area == AreaAnubis && side == SideRobber {
		return s.AnubisRobber
	}
	if area == AreaHaroeris && side == SideTraderHunter {
		return s.HaroerisTraderHunter
	}
	if area == AreaHaroeris && side == SideRobber {
		return s.HaroerisRobber
	}
	return 0
}

/*
================
add

Adds points to one total, refusing non-positive awards, overflow and
unknown pairs; false leaves the standing unchanged.
================
*/
func (s *Standing) add(area Area, side Side, points int32) bool {
	if points <= 0 || area >= areaCount || side >= sideCount {
		return false
	}
	current := s.Value(area, side)
	if current > maxReputation-points {
		return false
	}
	next := current + points
	switch {
	case area == AreaAnubis && side == SideTraderHunter:
		s.AnubisTraderHunter = next
	case area == AreaAnubis && side == SideRobber:
		s.AnubisRobber = next
	case area == AreaHaroeris && side == SideTraderHunter:
		s.HaroerisTraderHunter = next
	case area == AreaHaroeris && side == SideRobber:
		s.HaroerisRobber = next
	}
	return true
}

/*
================
EntranceState

The v1.696 client's state byte for one area from its two totals.
================
*/
func EntranceState(hunter, robber int32) uint8 {
	if hunter == 0 && robber == 0 {
		return EntranceAll
	}
	if hunter == robber {
		return EntranceNone
	}
	if hunter > robber {
		return EntranceHunter
	}
	return EntranceThief
}

/*
================
Entry

One association as the client window reads it: the entrance state, the
two schedule stamps (zero until the schedule source is wired; see
PHARAOH_TEMPLE.md) and the two totals.
================
*/
type Entry struct {
	State  uint8
	Start  [4]byte
	End    [4]byte
	Hunter int32
	Robber int32
}

/*
================
Entry

The window's row for one area.
================
*/
func (s Standing) Entry(area Area) Entry {
	hunter := s.Value(area, SideTraderHunter)
	robber := s.Value(area, SideRobber)
	return Entry{State: EntranceState(hunter, robber), Hunter: hunter, Robber: robber}
}

/*
================
Book

One division's standing, loaded on first use and saved after every
award. The callbacks are the store seam; nil load is zero and nil save
keeps the standing in memory only (tests).
================
*/
type Book struct {
	mu        sync.Mutex
	load      func(division string) Standing
	save      func(division string, standing Standing) error
	divisions map[string]Standing
}

/*
================
NewBook

A book over the store's load and save callbacks.
================
*/
func NewBook(load func(division string) Standing, save func(division string, standing Standing) error) *Book {
	return &Book{load: load, save: save, divisions: map[string]Standing{}}
}

/*
================
Standing

The division's kept standing; the first call loads it once.
================
*/
func (b *Book) Standing(division string) Standing {
	if b == nil {
		return Standing{}
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	kept, ok := b.divisions[division]
	if ok {
		return kept
	}
	if b.load != nil {
		kept = b.load(division)
	}
	if b.divisions == nil {
		b.divisions = map[string]Standing{}
	}
	b.divisions[division] = kept
	return kept
}

/*
================
Award

Adds one quest reward's AP to one union's total for an area, saves the
division's standing and returns the new standing. A failed save puts
the previous standing back and returns the error.
================
*/
func (b *Book) Award(division string, area Area, side Side, points int32) (Standing, error) {
	if b == nil {
		return Standing{}, ErrInvalidAward
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	kept, ok := b.divisions[division]
	if !ok {
		if b.load != nil {
			kept = b.load(division)
		}
		if b.divisions == nil {
			b.divisions = map[string]Standing{}
		}
		b.divisions[division] = kept
	}
	next := kept
	if !next.add(area, side, points) {
		return kept, ErrInvalidAward
	}
	if b.save != nil {
		if err := b.save(division, next); err != nil {
			return kept, err
		}
	}
	b.divisions[division] = next
	return next, nil
}
