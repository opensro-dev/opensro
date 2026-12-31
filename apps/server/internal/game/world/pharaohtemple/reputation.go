/*
===========================================================================

reputation.go - the Egypt temple area-point standings (port-only, #5994)

Port-only, not native to v1.150: the standings ride SRO_PHARAOH_TEMPLE.
The v1.696 client's Temple area Point window shows two associations,
Anubis (which covers Selkis/Neith and Anubis/Isis) and Haroeris (which
covers Haroeris/Seth), each with the Trader/Hunter and Robber (Thief)
union totals and the union allowed to enter next. The v1.188 shard
server keeps the four totals in _AssociationReputation, written through
_UpdateAssociationReputation from the quest reward AP fields
(_RefQuestReward.AP / APType, device: the pinned ISRO-R shard backup
sha256 b4d85a04...).

The gate state is a per-window result, not a live comparison of the
totals: when an association's gates open (half an hour into the Anubis
& Isis or Haroeris & Seth window; the reference shard's gate-open job
runs the open event) the shard server computes the state byte from that
area's two totals, then zeroes and persists both totals. Equal totals open the
next window to everyone on Anubis (state 3, Show all) and to no one on
Haroeris (state 0, Not Possible); the shard's VIOLANCE_RESTRICT TEENAGE
setting forces state 3 on both. The state decides who passes the enter
gates (EntranceAdmits). The reference keeps the state bytes in memory only
and the 0x300C 0x0C19 close packet carries state 0 back to the client,
while the totals persist. Port-only: each area's opened period start and
the state it decided persist with them, because the port stands an open
window's gates again after a restart: the restart must neither reopen the
window nor forget who may enter.

The v1.696 client's state byte table is at client RVA 0x9a279c:
0 Not Possible, 1 Hunter Guild, 2 Thief Guild, 3 Show all. The window
fills one slot per association from the area entry at client RVA
0xa56680 and reads the state at client RVA 0xa55fe0 and 0xa56820
(UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION_* and UIIT_PAG_COMPANY_*).

===========================================================================
*/
package pharaohtemple

import (
	"errors"
	"sync"
	"time"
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

// The APType strings _RefQuestReward carries for the two associations.
const (
	AssociationAnubis   = "TEMPLE_ANUBIS"
	AssociationHaroeris = "TEMPLE_HAROERIS"
)

// The v1.696 client's state byte for one area (the jump table at
// client RVA 0x9a279c): 0 Not Possible, 1 Hunter Guild, 2 Thief Guild,
// 3 Show all.
const (
	EntranceNone   uint8 = 0
	EntranceHunter uint8 = 1
	EntranceThief  uint8 = 2
	EntranceAll    uint8 = 3
)

// The job byte's value classes counted by the shard server's temple entry
// condition: 1 Trader and 3 Hunter share the Trader/Hunter union, 2 is
// the Robber (Thief) union, 0 counts for no union.
const (
	jobTrader = 1
	jobThief  = 2
	jobHunter = 3
)

// maxReputation is the signed 32-bit column ceiling (_AssociationReputation
// Reputation is int(4)).
const maxReputation = int32(1<<31 - 1)

// legacyWindowStartOffsetMs is OpenAfter in Unix ms: the period key main
// saved before the gate-open timing (window start instead of open time).
const legacyWindowStartOffsetMs = int64(OpenAfter / time.Millisecond)

// ErrInvalidAward refuses a non-positive, oversized or unknown award.
var ErrInvalidAward = errors.New("pharaohtemple: invalid reputation award")

// ErrInvalidArea refuses a gate period for an unknown association.
var ErrInvalidArea = errors.New("pharaohtemple: invalid reputation area")

// ErrInvalidPeriod refuses a gate period without a window start: zero
// is the "never opened" mark and would match a fresh standing.
var ErrInvalidPeriod = errors.New("pharaohtemple: invalid reputation period start")

/*
================
AreaForAssociation

The association area an _RefQuestReward APType names; false for any
other string (the row loader keeps only the two temple names).
================
*/
func AreaForAssociation(name string) (Area, bool) {
	switch name {
	case AssociationAnubis:
		return AreaAnubis, true
	case AssociationHaroeris:
		return AreaHaroeris, true
	}
	return AreaAnubis, false
}

/*
================
SideForJob

The union an AP award counts for from the player's job byte: Trader
and Hunter share Trader/Hunter, Thief is Robber, and any other job
counts for no union.
================
*/
func SideForJob(job uint8) (Side, bool) {
	switch job {
	case jobTrader, jobHunter:
		return SideTraderHunter, true
	case jobThief:
		return SideRobber, true
	}
	return SideTraderHunter, false
}

/*
================
Standing

One division's four area-point totals, in the column order
_UpdateAssociationReputation takes, and each area's last opened gate
period (its gate-open instant in Unix ms, zero for never, and the state
it decided). Port-only: the reference shard has no such columns, but its
gate job runs once at the open, while the port opens the period on its
first tick after the open; keeping both beside the totals they reset
means a restart later in the window cannot reset them a second time and
still knows who may enter.
================
*/
type Standing struct {
	AnubisTraderHunter    int32
	AnubisRobber          int32
	HaroerisTraderHunter  int32
	HaroerisRobber        int32
	AnubisPeriodStartMs   int64
	HaroerisPeriodStartMs int64
	AnubisPeriodState     uint8
	HaroerisPeriodState   uint8
}

/*
================
PeriodStart

The gate-open instant of the area's last opened gate period; zero for
never or an unknown area.
================
*/
func (s Standing) PeriodStart(area Area) int64 {
	switch area {
	case AreaAnubis:
		return s.AnubisPeriodStartMs
	case AreaHaroeris:
		return s.HaroerisPeriodStartMs
	}
	return 0
}

/*
================
periodState

The state the area's last opened gate period decided; 0 for never, an
unknown area, or a period saved before the state was kept.
================
*/
func (s Standing) periodState(area Area) uint8 {
	switch area {
	case AreaAnubis:
		return s.AnubisPeriodState
	case AreaHaroeris:
		return s.HaroerisPeriodState
	}
	return EntranceNone
}

/*
================
setPeriod
================
*/
func (s *Standing) setPeriod(area Area, startMs int64, state uint8) {
	switch area {
	case AreaAnubis:
		s.AnubisPeriodStartMs, s.AnubisPeriodState = startMs, state
	case AreaHaroeris:
		s.HaroerisPeriodStartMs, s.HaroerisPeriodState = startMs, state
	}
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
reset

Zeroes one area's two totals when its next window opens.
================
*/
func (s *Standing) reset(area Area) {
	switch area {
	case AreaAnubis:
		s.AnubisTraderHunter = 0
		s.AnubisRobber = 0
	case AreaHaroeris:
		s.HaroerisTraderHunter = 0
		s.HaroerisRobber = 0
	}
}

/*
================
GateState

The state byte a gate period computes from one area's totals before
resetting them: the higher union enters, and equal totals show all on
Anubis but leave Haroeris not possible. showAll is the shard's
VIOLANCE_RESTRICT TEENAGE override.
================
*/
func GateState(area Area, hunter, robber int32, showAll bool) uint8 {
	if showAll {
		return EntranceAll
	}
	if hunter > robber {
		return EntranceHunter
	}
	if hunter < robber {
		return EntranceThief
	}
	if area == AreaAnubis {
		return EntranceAll
	}
	return EntranceNone
}

/*
================
EntranceAdmits

Whether a gate standing in this state admits a character who joined this
job: 1 the Trader and the Hunter, 2 the Thief, 3 anyone, and 0 or any
other byte no one.
================
*/
func EntranceAdmits(state, job uint8) bool {
	if state == EntranceAll {
		return true
	}
	side, joined := SideForJob(job)
	if !joined {
		return false
	}
	return state == EntranceHunter && side == SideTraderHunter || state == EntranceThief && side == SideRobber
}

/*
================
Entry

One association as the client window reads it: the entrance state, the
two schedule stamps and the two totals. Start is the next window's
opening and End the latest opening at or before now, both with the
world open time added (schedule_stamps.go); the v1.696 client shows
Start as the next entering time and End ~ Start as the AP period.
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
Snapshot

Both associations in the window's slot order.
================
*/
type Snapshot struct {
	Anubis   Entry
	Haroeris Entry
}

/*
================
Row

One association's entry from the snapshot.
================
*/
func (s Snapshot) Row(area Area) Entry {
	if area == AreaHaroeris {
		return s.Haroeris
	}
	return s.Anubis
}

// entry builds one association's row from its totals and stored state.
func (s Standing) entry(area Area, state uint8) Entry {
	return Entry{
		State:  state,
		Hunter: s.Value(area, SideTraderHunter),
		Robber: s.Value(area, SideRobber),
	}
}

/*
================
Book

One division's standing, loaded on first use and saved after every
award and gate period. The shown state bytes are memory only, like the
reference shard's: they start at zero, and OpenPeriod sets them while a
window is open. The callbacks are the store
seam; nil load is zero and nil save keeps the standing in memory only
(tests).
================
*/
type Book struct {
	mu        sync.Mutex
	load      func(division string) Standing
	save      func(division string, standing Standing) error
	divisions map[string]Standing
	states    map[string][areaCount]uint8
}

/*
================
NewBook

A book over the store's load and save callbacks.
================
*/
func NewBook(load func(division string) Standing, save func(division string, standing Standing) error) *Book {
	return &Book{
		load:      load,
		save:      save,
		divisions: map[string]Standing{},
		states:    map[string][areaCount]uint8{},
	}
}

/*
================
divisionLocked

The division's kept standing, loaded once; the caller holds b.mu.
================
*/
func (b *Book) divisionLocked(division string) Standing {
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
	if b.states == nil {
		b.states = map[string][areaCount]uint8{}
	}
	return kept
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
	return b.divisionLocked(division)
}

/*
================
Award

Adds one quest reward's AP to one union's total for an area, saves the
division's standing and returns the new standing. A failed save puts
the previous standing back and returns the error. The gate state does
not change until the area's next gate period.
================
*/
func (b *Book) Award(division string, area Area, side Side, points int32) (Standing, error) {
	if b == nil {
		return Standing{}, ErrInvalidAward
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	kept := b.divisionLocked(division)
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

/*
================
Snapshot

The division's two area rows with the state bytes its last gate
periods left. A fresh or restarted book answers state 0 for both.
================
*/
func (b *Book) Snapshot(division string) Snapshot {
	if b == nil {
		return Snapshot{}
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	kept := b.divisionLocked(division)
	states := b.states[division]
	return Snapshot{
		Anubis:   kept.entry(AreaAnubis, states[AreaAnubis]),
		Haroeris: kept.entry(AreaHaroeris, states[AreaHaroeris]),
	}
}

/*
================
OpenPeriod

Opens the area's gate period at startMs (Unix ms, the gate-open
instant): computes the gate state from its current totals, resets its
two totals, records startMs and that state as the area's period, saves
the division's standing and shows the state until the close notice or
the next period. The bool is true only for the call that opened the
period; a period already opened for startMs (a later tick, or a restart
later in the window) shows the state that opening decided again and
returns the kept standing untouched and false, so awards since the first
opening survive. A standing whose period start is startMs minus OpenAfter
is the pre-timing-change window-start key for this same window: it is
also treated as already opened, keeping its totals and reporting false. A
failed save leaves the totals, the period and the previous state alone
and reports false.
================
*/
func (b *Book) OpenPeriod(division string, area Area, showAll bool, startMs int64) (Standing, bool, error) {
	if b == nil || area >= areaCount {
		return Standing{}, false, ErrInvalidArea
	}
	if startMs <= 0 {
		return Standing{}, false, ErrInvalidPeriod
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	kept := b.divisionLocked(division)
	legacyStartMs := startMs - legacyWindowStartOffsetMs
	if opened := kept.PeriodStart(area); opened == startMs || legacyStartMs > 0 && opened == legacyStartMs {
		b.showStateLocked(division, area, kept.periodState(area))
		return kept, false, nil
	}
	state := GateState(area, kept.Value(area, SideTraderHunter), kept.Value(area, SideRobber), showAll)
	next := kept
	next.reset(area)
	next.setPeriod(area, startMs, state)
	if b.save != nil {
		if err := b.save(division, next); err != nil {
			return kept, false, err
		}
	}
	b.divisions[division] = next
	b.showStateLocked(division, area, state)
	return next, true, nil
}

/*
================
showStateLocked

Sets the state byte one area shows; the caller holds b.mu.
================
*/
func (b *Book) showStateLocked(division string, area Area, state uint8) {
	states := b.states[division]
	states[area] = state
	b.states[division] = states
}

/*
================
ClosePeriod

The pair's gates closed: the shown state byte goes back to 0
(Not Possible), matching the native 0x300C 0x0C19 close packet, while
the totals and the opened period start stay as they are.
================
*/
func (b *Book) ClosePeriod(division string, area Area) {
	if b == nil || area >= areaCount {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	b.divisionLocked(division)
	b.showStateLocked(division, area, EntranceNone)
}
