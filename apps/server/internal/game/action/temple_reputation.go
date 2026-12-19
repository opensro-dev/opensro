/*
===========================================================================

temple_reputation.go - the Egypt temple area-point server half (#5994)

Port-only, not native to v1.150: the standings ride SRO_PHARAOH_TEMPLE.
The book (world/pharaohtemple/reputation.go) owns the two associations'
totals and their save seam. This file answers the v1.696 client's AP
window ask (0x74DF) with the native 0xB4DF snapshot, and exposes
AwardTempleReputation for the quest reward source (the AP/APType fields
of _RefQuestReward) to call once the temple quests are imported. Until
that source lands no live quest calls the seam, and the window shows
the zero standings (both unions allowed, as the native window does with
no AP earned).

===========================================================================
*/
package action

import (
	"errors"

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
	standing := rt.templeReputation.Standing(division)
	frame := wire.Frame{Opcode: pharaohtemple.OpTempleReputationSnapshot, Payload: pharaohtemple.EncodeTempleReputationSnapshot(standing)}
	return OpResult{Frames: []wire.Frame{frame}}
}

/*
================
AwardTempleReputation

Adds one AP reward to a union's total for an association and saves it.
The quest reward source calls this when a temple repeatable quest pays
AP; a failed save leaves the old standing.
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
