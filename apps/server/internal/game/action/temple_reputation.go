/*
===========================================================================

temple_reputation.go - the Egypt temple area-point server half (#5994)

Port-only, not native to v1.150: the standings ride SRO_PHARAOH_TEMPLE.
The book (world/pharaohtemple/reputation.go) owns the two associations'
totals, their gate-state bytes and their save seam. This file answers the
v1.696 client's AP window ask (0x74DF) with the native 0xB4DF snapshot,
exposes AwardTempleReputation and AwardTempleReputationForJob for the
quest reward source (the AP/APType fields of _RefQuestReward; the quest
runtime calls it through its AwardTempleAP door), and exposes
OpenTempleReputationPeriod and CloseTempleReputationPeriod for the gate
schedule. The window shows the kept totals with state 0 (Not Possible)
until each association's gates open, as the reference shard server does.
Each snapshot's two schedule stamps are read from the association's
schedule at request time (pharaohtemple.ReputationStamps).

===========================================================================
*/
package action

import (
	"errors"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/pharaohtemple"
)

// ErrTempleReputationOff refuses an award while SRO_PHARAOH_TEMPLE is off.
var ErrTempleReputationOff = errors.New("temple reputation: feature off")

/*
================
ConfigureTempleReputation

Turns the area-point book on with the temple (SRO_PHARAOH_TEMPLE); off
leaves rt.templeReputation nil and every request silent. The callbacks
are the store seam: nil load is the zero standing and nil save keeps it
in memory only.
================
*/
func (rt *Runtime) ConfigureTempleReputation(enabled bool, load func(division string) pharaohtemple.Standing, save func(division string, standing pharaohtemple.Standing) error) {
	if !enabled {
		rt.templeReputation = nil
		return
	}
	rt.templeReputation = pharaohtemple.NewBook(load, save)
}

/*
================
HandleTempleReputationRequest

Answers the AP window ask (0x74DF tag 1) with the division's two area
rows. Off is silent; a malformed payload is refused.
================
*/
func (rt *Runtime) HandleTempleReputationRequest(division string, c *enterworld.Character, payload []byte) OpResult {
	if rt.templeReputation == nil || c == nil {
		return OpResult{}
	}
	if !pharaohtemple.DecodeTempleReputationRequest(payload) {
		return OpResult{DiagnosticRefusal: "temple reputation request refused"}
	}
	snapshot := rt.TempleReputationSnapshot(division)
	frame := wire.Frame{Opcode: pharaohtemple.OpTempleReputationSnapshot, Payload: pharaohtemple.EncodeTempleReputationSnapshot(snapshot)}
	return OpResult{Frames: []wire.Frame{frame}}
}

/*
================
AwardTempleReputation

Adds one AP reward to a union's total for an association and saves it.
The quest reward source calls this when a temple repeatable quest pays
AP; a failed save leaves the old standing and the gate state alone.
================
*/
func (rt *Runtime) AwardTempleReputation(division string, area pharaohtemple.Area, side pharaohtemple.Side, points int32) error {
	if rt.templeReputation == nil {
		return ErrTempleReputationOff
	}
	_, err := rt.templeReputation.Award(division, area, side, points)
	return err
}

/*
================
AwardTempleReputationForJob

One quest reward row's AP award in the native 0x74DB form: the APType
string names the association and the job byte the union (Trader and
Hunter share Trader/Hunter, Thief is Robber). A character outside job
mode (any other byte) pays no union, as the ShardManager handler makes
no change for it. An unknown APType is refused before the book.
================
*/
func (rt *Runtime) AwardTempleReputationForJob(division, apType string, job uint8, points int32) error {
	if rt.templeReputation == nil {
		return ErrTempleReputationOff
	}
	area, ok := pharaohtemple.AreaForAssociation(apType)
	if !ok {
		return pharaohtemple.ErrInvalidAward
	}
	side, ok := pharaohtemple.SideForJob(job)
	if !ok {
		return nil
	}
	_, err := rt.templeReputation.Award(division, area, side, points)
	return err
}

/*
================
OpenTempleReputationPeriod

Opens one association's gate period at startMs (Unix ms, the gate-open
instant): computes the gate state, resets its two totals and saves the
division's standing with startMs as its period. The bool reports
whether this call opened the period; a period already opened for
startMs is left alone and reports false (the book keeps the start, so
a restart later in the window does not reopen it). showAll is the
shard's VIOLANCE_RESTRICT TEENAGE override. The gate schedule calls
this; off refuses like an award.
================
*/
func (rt *Runtime) OpenTempleReputationPeriod(division string, area pharaohtemple.Area, showAll bool, startMs int64) (bool, error) {
	if rt.templeReputation == nil {
		return false, ErrTempleReputationOff
	}
	_, opened, err := rt.templeReputation.OpenPeriod(division, area, showAll, startMs)
	return opened, err
}

/*
================
CloseTempleReputationPeriod

The pair's gates closed: its memory-only state byte goes back to 0 (Not
Possible), while its totals and opened period start stay. Off is silent.
================
*/
func (rt *Runtime) CloseTempleReputationPeriod(division string, area pharaohtemple.Area) {
	if rt.templeReputation == nil {
		return
	}
	rt.templeReputation.ClosePeriod(division, area)
}

/*
================
templeReputationState

One association's memory-only state byte, or 0 while off.
================
*/
func (rt *Runtime) templeReputationState(division string, area pharaohtemple.Area) uint8 {
	if rt.templeReputation == nil {
		return pharaohtemple.EntranceNone
	}
	return rt.templeReputation.Snapshot(division).Row(area).State
}

/*
================
TempleReputationStanding

The division's current standing (zero while off).
================
*/
func (rt *Runtime) TempleReputationStanding(division string) pharaohtemple.Standing {
	if rt.templeReputation == nil {
		return pharaohtemple.Standing{}
	}
	return rt.templeReputation.Standing(division)
}

/*
================
stampTempleSnapshot

Fills both areas' schedule stamps from the runtime clock on the shard's
local calendar (time.Local, as the sanctum gates read it).
================
*/
func (rt *Runtime) stampTempleSnapshot(snapshot *pharaohtemple.Snapshot) {
	now := time.Now()
	if rt.Now != nil {
		now = rt.Now()
	}
	snapshot.Anubis.Start, snapshot.Anubis.End = pharaohtemple.ReputationStamps(pharaohtemple.AreaAnubis, now, time.Local)
	snapshot.Haroeris.Start, snapshot.Haroeris.End = pharaohtemple.ReputationStamps(pharaohtemple.AreaHaroeris, now, time.Local)
}

/*
================
TempleReputationSnapshot

The division's two area rows, including the state bytes its last gate
periods left and the current schedule stamps (zero while off).
================
*/
func (rt *Runtime) TempleReputationSnapshot(division string) pharaohtemple.Snapshot {
	if rt.templeReputation == nil {
		return pharaohtemple.Snapshot{}
	}
	snapshot := rt.templeReputation.Snapshot(division)
	rt.stampTempleSnapshot(&snapshot)
	return snapshot
}
