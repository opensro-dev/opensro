/*
===========================================================================
flagwar_admission.go - resolve the sign-up queue before moving any player
===========================================================================
*/
package action

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const flagWarTravelBlock = 0x40000

/*
================
flagWarReady

The same town, trade, job and quest checks apply on entry and registration, never
to withdrawal. Keep the Battle Arena and spectator paths independent.
With the event calls on (SRO_EVENT_CALLS, eventcall.go) a player joins
from anywhere, as the Battle Arena's fighters do: the entry records the
field spot as the return anchor (transferCharacterToInstance), and the
other checks still hold.
================
*/
func (rt *Runtime) flagWarReady(division string, c *enterworld.Character) bool {
	return rt.battleArenaCanEnter(division, c) && (rt.EventCalls || rt.inTown(division, c)) &&
		(rt.Exchanges == nil || !rt.Exchanges.Trading(division, c.Name)) &&
		enterworld.DressedJob(c) == 0 &&
		(rt.QuestTravelBlocks == nil || rt.QuestTravelBlocks(c)&flagWarTravelBlock == 0)
}

/*
================
flagWarEligible

A saved character can outlive its connection. Resolve the original
character ID and its live admission before counting a seat.
================
*/
func (rt *Runtime) flagWarEligible(division string, row FlagWarRegistrant) (*enterworld.Character, int64) {
	unlock := rt.lockDivision(division)
	defer unlock()
	if !rt.battleArenaPresent(division, row.Name) {
		return nil, 0
	}
	c := rt.findCharacter(division, row.Name)
	if c == nil {
		return nil, 0
	}
	var level int64
	rt.deps.Read(division, func() {
		if c.ID == row.CharacterID && rt.flagWarReady(division, c) {
			level = flagWarLevelOf(c.Level)
		}
	})
	if level == 0 {
		return nil, 0
	}
	return c, level
}

/*
================
flagWarCheckEntries

Reserve seats in queue order. A disconnected or ineligible player
cannot consume the last seat or skew the alternating team split.
================
*/
func (rt *Runtime) flagWarCheckEntries(division string, rows []FlagWarRegistrant) ([]FlagWarRegistrant, []simulation.DivisionFrames) {
	var accepted []FlagWarRegistrant
	var out []simulation.DivisionFrames
	for _, row := range rows {
		if len(accepted) >= flagWarPlayerCap {
			out = append(out, flagWarRefusal(row, wire.FlagWarStartNotEnter))
			continue
		}
		if c, _ := rt.flagWarEligible(division, row); c == nil {
			out = append(out, flagWarRefusal(row, wire.FlagWarEnteredError))
			continue
		}
		accepted = append(accepted, row)
	}
	return accepted, out
}

/*
================
flagWarRefusal
================
*/
func flagWarRefusal(row FlagWarRegistrant, subtype uint8) simulation.DivisionFrames {
	return simulation.DivisionFrames{DivisionID: row.Division, OnlyCharacterID: row.CharacterID,
		Frames: []simulation.Frame{{Opcode: wire.OpFlagWarEvent, Payload: wire.EncodeFlagWarEventSubtype(subtype)}}}
}

/*
================
flagWarUnavailable

A busy or missing arena is not a shortage of sign-ups.
================
*/
func flagWarUnavailable(rows []FlagWarRegistrant, minimum int) []simulation.DivisionFrames {
	logFlagWarStart("arena_unavailable", len(rows), 0, minimum)
	out := make([]simulation.DivisionFrames, 0, len(rows))
	for _, row := range rows {
		out = append(out, flagWarRefusal(row, wire.FlagWarEnteredError))
	}
	return out
}

/*
================
logFlagWarStart

One aggregate per start decision, without names or a per-tick log.
================
*/
func logFlagWarStart(result string, registered, ready, minimum int) {
	log.WithFields(log.Fields{"result": result, "registered": registered, "ready": ready, "minimum": minimum}).Info("flag war: start decision")
}
